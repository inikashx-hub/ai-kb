import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  resolveThinkingLevelForModel,
  collectGeminiApiKeys,
  shouldRotateGeminiKey,
  isModelWideOverloadError,
  isModelUnavailableError,
  formatGeminiError,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
} from './server-keys.mjs';
import {
  buildAudioRubricRequest,
  parseAudioRubricAnswers,
  validateBlitzPayload,
  validateSingleAudioPayload,
} from './lib/decisions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_REAL = fs.realpathSync(__dirname);

const ALLOWED_KB_DIRS = ['_ai_bundles', 'core', 'distilled'].map(d =>
  path.resolve(ROOT_REAL, d)
);
const MENTOR_PROFILE_PATH = path.resolve(ROOT_REAL, 'mentor-profile.md');

let preferredKeyIndex = 0;
const unavailableModels = new Map();
const overloadedFallbackModels = new Map();
const pairCooldowns = new Map();
const UNAVAILABLE_MODEL_TTL_MS = 10 * 60 * 1000;
const OVERLOAD_COOLDOWN_TTL_MS = 90 * 1000;
const KEY_QUOTA_COOLDOWN_TTL_MS = 2 * 60 * 1000;

function getSkippedModels() {
  const now = Date.now();
  const skipped = new Set();
  for (const [model, expiresAt] of unavailableModels.entries()) {
    if (expiresAt > now) {
      skipped.add(model);
    } else {
      unavailableModels.delete(model);
    }
  }
  for (const [model, expiresAt] of overloadedFallbackModels.entries()) {
    if (expiresAt > now) {
      skipped.add(model);
    } else {
      overloadedFallbackModels.delete(model);
    }
  }
  return skipped;
}

function getCooldownPairs() {
  const now = Date.now();
  const cooling = new Set();
  for (const [pairKey, expiresAt] of pairCooldowns.entries()) {
    if (expiresAt > now) {
      cooling.add(pairKey);
    } else {
      pairCooldowns.delete(pairKey);
    }
  }
  return cooling;
}

function markPairCooldown(model, idx) {
  if (!model || !Number.isInteger(idx)) return;
  pairCooldowns.set(`${model}:${idx}`, Date.now() + KEY_QUOTA_COOLDOWN_TTL_MS);
}

function markModelUnavailable(model) {
  if (!model || model === DEFAULT_PRIMARY_TEXT_MODEL) return;
  unavailableModels.set(model, Date.now() + UNAVAILABLE_MODEL_TTL_MS);
}

function markFallbackOverloaded(model) {
  if (!model || model === DEFAULT_PRIMARY_TEXT_MODEL || model === 'gemini-3.1-flash-lite') return;
  overloadedFallbackModels.set(model, Date.now() + OVERLOAD_COOLDOWN_TTL_MS);
}

const THINKING_LEVEL_MAP = {
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH,
};

function sleepWithAbort(ms, isAborted) {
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

function getGeminiApiKeys() {
  return collectGeminiApiKeys(process.env);
}

function getOrderedKeyEntries(keys, offset = 0) {
  const n = keys.length;
  if (!n) return [];
  const step = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const start = (((preferredKeyIndex + step) % n) + n) % n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    out.push({ idx, apiKey: keys[idx] });
  }
  return out;
}

function createAiClient(apiKey, apiVersion) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) return null;
  const opts = {
    apiKey: cleanKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  };
  if (apiVersion) opts.apiVersion = apiVersion;
  return new GoogleGenAI(opts);
}

function handleDecisionApiError(res, err) {
  const rawStatus = Number(err?.status || err?.statusCode || err?.code);
  const status =
    Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 502;
  const message = formatGeminiError(err, 'Decisions API request failed.');
  console.error(`[decisions-api] HTTP ${status}: ${message}`);
  res.status(status).json({ error: message });
}

function readAllowedKbFile(relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) return '';
  const cleaned = relPath.trim().replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_REAL, cleaned);
  if (!fs.existsSync(resolved)) return '';
  let realTarget;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch {
    return '';
  }
  const isMentor = realTarget === MENTOR_PROFILE_PATH;
  const isAllowedDir = ALLOWED_KB_DIRS.some(dir =>
    realTarget.startsWith(dir + path.sep)
  );
  if (!isMentor && !isAllowedDir) return '';
  try {
    const stat = fs.statSync(realTarget);
    if (!stat.isFile() || stat.size > 350_000) return '';
    return fs.readFileSync(realTarget, 'utf8');
  } catch {
    return '';
  }
}

function buildTutorSystemPrompt({ instructions, sources, preferArtifact, projectMemory, threadRole }) {
  const parts = [
    'You are the dedicated SBI PO 2027 Project Tutor working inside the user\'s curated study workspace.',
    'Follow the Project Instructions below strictly while grounding every factual claim in the numbered Project Knowledge Sources.',
    '',
    '### Grounding & Citation Rules',
    '- When referencing rules, numbers, traps, or examples from a loaded source, cite it inline with [S1], [S2], etc.',
    '- If the loaded sources do not cover part of the question, state clearly what is missing from loaded sources before giving general banking exam guidance.',
    '- Keep explanations concise, crisp, and exam-oriented (Mains depth first, then fastest Prelims shortcut).',
    '- Whenever you diagnose a conceptual gap or error in the student\'s attempt, append a single [TRACK | Subject: ... | Topic: ... | Platform: Tutor | Error: ... | Action: ...] line at the end.',
    '- If you uncover a reusable rule, recurring blind spot, or cross-topic pattern worth sharing with sibling worker threads, optionally append <kb-memory>- Concise 1-line takeaway</kb-memory> at the end.',
  ];

  if (threadRole === 'side') {
    parts.push(
      '',
      '### Side-Thread (/btw) Mode',
      '- Answer this quick side question crisply and directly in 3-6 lines so the student can stay focused on their main thread.'
    );
  } else if (threadRole === 'coordinator') {
    parts.push(
      '',
      '### Project Coordinator Mode',
      '- Act as the chief-of-staff coordinator across the student\'s parallel study threads, synthesizing takeaways from Shared Project Memory and guiding priorities.'
    );
  }

  parts.push(
    '',
    '### Interactive Artifacts Protocol',
    preferArtifact
      ? '- The user explicitly requested an interactive Artifact deliverable for this turn. Wrap the main structured deliverable (cheat-sheet, comparison table, drill quiz, or self-contained HTML+CSS explainer) inside <kb-artifact title="Concise Descriptive Title" type="markdown|table|html|quiz">...</kb-artifact>.'
      : '- When the user asks for a reusable cheat-sheet, comparison table, drill quiz, or visual explainer, wrap that standalone deliverable in <kb-artifact title="Concise Descriptive Title" type="markdown|table|html|quiz">...</kb-artifact> and keep conversational guidance outside the tag.',
    '- For type="html", output clean self-contained HTML + inline <style> (dark slate palette compatible, zero external CDNs or network calls).'
  );

  const cleanInst = String(instructions || '').trim().slice(0, 8000);
  if (cleanInst) {
    parts.push('', '### Project Instructions', cleanInst);
  }

  const cleanMem = String(projectMemory || '').trim().slice(0, 6000);
  if (cleanMem) {
    parts.push('', '### Shared Project Memory (Cross-Thread Insights)', cleanMem);
  }

  if (Array.isArray(sources) && sources.length) {
    parts.push('', '### Loaded Project Knowledge Sources');
    for (const s of sources.slice(0, 14)) {
      const key = String(s.citeKey || 'S?').slice(0, 8);
      const title = String(s.title || 'Source').slice(0, 140);
      const diskText = s.relPath ? readAllowedKbFile(s.relPath) : '';
      const body = String(diskText || s.text || '').trim().slice(0, 12000);
      if (!body) continue;
      parts.push(`\n[${key}] ${title}${s.category ? ` (${String(s.category).slice(0, 40)})` : ''}\n${body}`);
    }
  }

  return parts.join('\n');
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '28mb' }));

app.get('/api/project/health', (_req, res) => {
  const keys = getGeminiApiKeys();
  res.json({
    ok: true,
    serverAiAvailable: keys.length > 0,
    keyCount: keys.length,
    model: 'gemini-4-hydrogen',
  });
});

app.post('/api/project/chat', async (req, res) => {
  const keys = getGeminiApiKeys();
  if (!keys.length) {
    return res.status(503).json({
      error: 'Server GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY on the server or copy the grounded prompt to an external model.',
      code: 'MISSING_API_KEY',
    });
  }

  const body = req.body || {};
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  if (!rawMessages.length) {
    return res.status(400).json({ error: 'messages array is required' });
  }

  const contents = rawMessages
    .slice(-16)
    .map(m => ({
      role: m?.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(m?.text || '').slice(0, 16000) }],
    }))
    .filter(m => m.parts[0].text.trim().length > 0);

  while (contents.length && contents[0].role === 'model') contents.shift();
  while (contents.length && contents[contents.length - 1].role === 'model') contents.pop();

  if (!contents.length) {
    return res.status(400).json({ error: 'At least one non-empty user message is required' });
  }

  const requestedLevel = String(body.thinkingLevel || 'MEDIUM').trim().toUpperCase();

  const systemInstruction = buildTutorSystemPrompt({
    instructions: body.instructions,
    sources: Array.isArray(body.sources) ? body.sources : [],
    preferArtifact: Boolean(body.preferArtifact),
    projectMemory: body.projectMemory,
    threadRole: body.threadRole === 'side' ? 'side' : (body.threadRole === 'coordinator' ? 'coordinator' : 'worker'),
  });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(': connected\n\n');

  let aborted = false;
  let activeAttemptController = null;
  res.on('close', () => {
    if (!res.writableEnded) {
      aborted = true;
      activeAttemptController?.abort(new Error('Client disconnected'));
    }
  });

  const keepaliveTimer = setInterval(() => {
    if (!aborted && !res.writableEnded) {
      try { res.write(': keepalive\n\n'); } catch {}
    }
  }, 4000);

  const workerOffset = Number.isInteger(body.workerIndex) ? body.workerIndex : 0;
  const attempts = buildTextModelAttemptSequence({
    keys,
    workerOffset,
    preferredKeyIndex,
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    skippedModels: getSkippedModels(),
    cooldownPairs: getCooldownPairs(),
  });
  let lastErr = null;
  let completed = false;
  let usedModel = DEFAULT_PRIMARY_TEXT_MODEL;
  let usedThinkingLevel = resolveThinkingLevelForModel(requestedLevel, DEFAULT_PRIMARY_TEXT_MODEL);

  try {
    for (let pos = 0; pos < attempts.length; pos++) {
      if (aborted) break;
      const step = attempts[pos];
      if (step.delayMs > 0) {
        await sleepWithAbort(step.delayMs, () => aborted);
        if (aborted) break;
      }

      const ai = createAiClient(step.apiKey);
      if (!ai) continue;

      const hasMoreModels = attempts.slice(pos + 1).some(a => a.model !== step.model);
      const effectiveLevelKey = resolveThinkingLevelForModel(requestedLevel, step.model);
      const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevelKey] || ThinkingLevel.MEDIUM;
      const connectTimeoutMs = !hasMoreModels
        ? 22000
        : (!step.isFallbackModel ? 20000 : 10000);
      const idleChunkTimeoutMs = 15000;

      const attemptController = new AbortController();
      activeAttemptController = attemptController;
      let timedOut = false;
      let attemptTimer = setTimeout(() => {
        timedOut = true;
        attemptController.abort(new Error(`Gemini request timed out after ${Math.round(connectTimeoutMs / 1000)}s`));
      }, connectTimeoutMs);

      const bumpStreamTimer = () => {
        clearTimeout(attemptTimer);
        attemptTimer = setTimeout(() => {
          timedOut = true;
          attemptController.abort(new Error(`Gemini stream stalled after ${Math.round(idleChunkTimeoutMs / 1000)}s`));
        }, idleChunkTimeoutMs);
      };

      let sentAnyChunk = false;
      try {
        const stream = await ai.models.generateContentStream({
          model: step.model,
          contents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
            abortSignal: attemptController.signal,
          },
        });
        bumpStreamTimer();

        for await (const chunk of stream) {
          if (aborted) break;
          bumpStreamTimer();
          const text = chunk?.text;
          if (text) {
            sentAnyChunk = true;
            res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
          }
        }
        clearTimeout(attemptTimer);

        preferredKeyIndex = step.idx;
        usedModel = step.model;
        usedThinkingLevel = effectiveLevelKey;
        completed = true;
        break;
      } catch (err) {
        clearTimeout(attemptTimer);
        const finalErr = timedOut
          ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), { name: 'TimeoutError', status: 504 })
          : err;
        lastErr = finalErr;
        if (aborted || sentAnyChunk) break;

        if (isModelUnavailableError(finalErr)) {
          markModelUnavailable(step.model);
        } else if (step.isFallbackModel && isModelWideOverloadError(finalErr)) {
          markFallbackOverloaded(step.model);
        } else if (!isModelWideOverloadError(finalErr) && shouldRotateGeminiKey(finalErr)) {
          markPairCooldown(step.model, step.idx);
        }

        const nextPos = findNextCascadeIndex(attempts, pos, finalErr);
        if (nextPos === -1) break;

        preferredKeyIndex = attempts[nextPos].idx;
        pos = nextPos - 1;
        continue;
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
      res.write(
        `data: ${JSON.stringify({
          meta: {
            model: usedModel,
            fallbackFrom: usedModel !== DEFAULT_PRIMARY_TEXT_MODEL ? DEFAULT_PRIMARY_TEXT_MODEL : '',
            thinkingLevel: usedThinkingLevel,
            requestedThinkingLevel: requestedLevel,
          },
        })}\n\n`
      );
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    } else {
      const msg = formatGeminiError(lastErr, 'Gemini generation failed');
      console.error('[project-chat] all cascade attempts failed:', msg);
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
    }
    res.end();
  }
});

app.post('/api/project/dispatch', async (req, res) => {
  const keys = getGeminiApiKeys();
  if (!keys.length) {
    return res.status(503).json({
      error: 'Server GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Settings > Secrets, or use the manual Parallel Split launcher.',
      code: 'MISSING_API_KEY',
    });
  }

  const body = req.body || {};
  const goal = String(body.goal || '').trim().slice(0, 4000);
  if (!goal) {
    return res.status(400).json({ error: 'goal string is required' });
  }

  const availableTopics = (Array.isArray(body.availableTopics) ? body.availableTopics : [])
    .slice(0, 40)
    .map(t => ({
      topic_key: String(t?.topic_key || '').slice(0, 80),
      title: String(t?.title || '').slice(0, 80),
      subject: String(t?.subject || '').slice(0, 40),
    }))
    .filter(t => t.topic_key);
  const validTopicKeys = new Set(availableTopics.map(t => t.topic_key));

  const topicCatalogText = availableTopics.length
    ? availableTopics.map(t => `- ${t.topic_key} (${t.subject}: ${t.title})`).join('\n')
    : '(General study topics)';

  const cleanInst = String(body.instructions || '').trim().slice(0, 4000);
  const cleanMem = String(body.projectMemory || '').trim().slice(0, 3000);

  const systemInstruction = [
    'You are the Project Coordinator for an SBI PO 2027 study workspace.',
    'Decompose the user\'s study goal into 2 to 4 focused, non-overlapping parallel worker tasks that can execute independently at the same time.',
    'Match each task to the closest topic_key from Available Topics when clear, or leave topicScope empty string.',
    'Set preferArtifact true when a task should produce a cheat-sheet, trap table, quiz, or HTML reference.',
    cleanInst ? `\n### Project Instructions\n${cleanInst}` : '',
    cleanMem ? `\n### Shared Project Memory\n${cleanMem}` : '',
    `\n### Available Topics\n${topicCatalogText}`,
  ].filter(Boolean).join('\n');

  const attempts = buildTextModelAttemptSequence({
    keys,
    workerOffset: 0,
    preferredKeyIndex,
    primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
    skippedModels: getSkippedModels(),
    cooldownPairs: getCooldownPairs(),
  });
  let lastErr = null;
  let aborted = false;
  let activeAttemptController = null;
  res.on('close', () => {
    if (!res.writableEnded) {
      aborted = true;
      activeAttemptController?.abort(new Error('Client disconnected'));
    }
  });

  for (let pos = 0; pos < attempts.length; pos++) {
    if (aborted) break;
    const step = attempts[pos];
    if (step.delayMs > 0) {
      await sleepWithAbort(step.delayMs, () => aborted);
      if (aborted) break;
    }
    const ai = createAiClient(step.apiKey);
    if (!ai) continue;

    const hasMoreModels = attempts.slice(pos + 1).some(a => a.model !== step.model);
    const timeoutMs = !hasMoreModels ? 20000 : (!step.isFallbackModel ? 16000 : 10000);
    const attemptController = new AbortController();
    activeAttemptController = attemptController;
    let timedOut = false;
    const attemptTimer = setTimeout(() => {
      timedOut = true;
      attemptController.abort(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    try {
      const resp = await ai.models.generateContent({
        model: step.model,
        contents: `Decompose this study objective into parallel worker threads:\n\n${goal}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: attemptController.signal,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              coordinatorNote: {
                type: Type.STRING,
                description: 'Concise 1-2 sentence Coordinator summary explaining how work was split.',
              },
              tasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING, description: 'Short 3-6 word worker thread title.' },
                    prompt: { type: Type.STRING, description: 'Self-contained study prompt for this worker thread.' },
                    topicScope: { type: Type.STRING, description: 'Matching topic_key from Available Topics, or empty string.' },
                    preferArtifact: { type: Type.BOOLEAN, description: 'True if deliverable suits an interactive Artifact.' },
                  },
                  required: ['title', 'prompt', 'topicScope', 'preferArtifact'],
                },
              },
            },
            required: ['coordinatorNote', 'tasks'],
          },
        },
      });
      clearTimeout(attemptTimer);
      preferredKeyIndex = step.idx;
      const parsed = JSON.parse((resp.text || '{}').trim());
      const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
      const tasks = rawTasks
        .slice(0, 4)
        .map((t, i) => ({
          title: String(t?.title || `Study Worker ${i + 1}`).trim().slice(0, 60),
          prompt: String(t?.prompt || '').trim().slice(0, 1500),
          topicScope: validTopicKeys.has(String(t?.topicScope || '')) ? String(t.topicScope) : '',
          preferArtifact: Boolean(t?.preferArtifact),
        }))
        .filter(t => t.prompt.length > 0);
      return res.json({
        coordinatorNote: String(parsed.coordinatorNote || 'Split goal into parallel study workers.').slice(0, 500),
        modelUsed: step.model,
        tasks,
      });
    } catch (err) {
      clearTimeout(attemptTimer);
      const finalErr = timedOut
        ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), { name: 'TimeoutError', status: 504 })
        : err;
      lastErr = finalErr;
      if (aborted) break;

      if (isModelUnavailableError(finalErr)) {
        markModelUnavailable(step.model);
      } else if (step.isFallbackModel && isModelWideOverloadError(finalErr)) {
        markFallbackOverloaded(step.model);
      } else if (!isModelWideOverloadError(finalErr) && shouldRotateGeminiKey(finalErr)) {
        markPairCooldown(step.model, step.idx);
      }

      const nextPos = findNextCascadeIndex(attempts, pos, finalErr);
      if (nextPos === -1) break;

      preferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    } finally {
      clearTimeout(attemptTimer);
      if (activeAttemptController === attemptController) {
        activeAttemptController = null;
      }
    }
  }

  const dispatchErrMsg = formatGeminiError(lastErr, 'Coordinator dispatch failed');
  console.error('[project-dispatch] all cascade attempts failed:', dispatchErrMsg);
  return res.status(lastErr?.status || 502).json({
    error: dispatchErrMsg,
  });
});

app.post('/api/project/embed', async (req, res) => {
  const keys = getGeminiApiKeys();
  if (!keys.length) {
    return res.status(503).json({
      error: 'Server GEMINI_API_KEY is not configured for Deep Search.',
      code: 'MISSING_API_KEY',
    });
  }

  const { clauses, photo } = req.body || {};
  const isPhoto = Boolean(photo && typeof photo.b64 === 'string' && photo.b64.length > 0);
  const cleanClauses = !isPhoto
    ? (Array.isArray(clauses) ? clauses : [])
        .map(c => String(c || '').trim().slice(0, 600))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  if (!isPhoto && !cleanClauses.length) {
    return res.status(400).json({ error: 'clauses or photo is required' });
  }

  const mimeType =
    isPhoto && typeof photo.mime === 'string' && /^image\/[a-zA-Z0-9+.-]+$/.test(photo.mime)
      ? photo.mime
      : 'image/jpeg';

  const orderedKeys = getOrderedKeyEntries(keys);
  let lastErr = null;

  for (let pos = 0; pos < orderedKeys.length; pos++) {
    const { idx, apiKey } = orderedKeys[pos];
    const ai = createAiClient(apiKey);
    if (!ai) continue;

    try {
      if (isPhoto) {
        const resp = await ai.models.embedContent({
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
          config: { outputDimensionality: 256 },
        });
        preferredKeyIndex = idx;
        const vals = resp?.embeddings?.[0]?.values || resp?.embedding?.values || [];
        return res.json({ vectors: vals.length === 256 ? [vals] : [] });
      }

      const resp = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: cleanClauses.map(c => `task: search result | query: ${c}`),
        config: { outputDimensionality: 256 },
      });
      preferredKeyIndex = idx;
      const vectors = (resp?.embeddings || [])
        .map(e => e?.values || [])
        .filter(v => v.length === 256);

      return res.json({ vectors });
    } catch (err) {
      lastErr = err;
      if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
        preferredKeyIndex = orderedKeys[pos + 1].idx;
        continue;
      }
      break;
    }
  }

  return res.status(lastErr?.status || 502).json({
    error: formatGeminiError(lastErr, 'Embedding request failed'),
  });
});

app.post('/api/decisions/score-audio', async (req, res) => {
  const checked = validateSingleAudioPayload(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error });
  }

  const keys = getGeminiApiKeys();
  if (!keys.length) {
    return res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in server environment secrets to score audio with Gemini Decision 1.',
    });
  }

  const orderedKeys = getOrderedKeyEntries(keys);
  let lastErr = null;
  for (let pos = 0; pos < orderedKeys.length; pos++) {
    const { idx, apiKey } = orderedKeys[pos];
    const decisionsAi = createAiClient(apiKey, 'v1beta');
    if (!decisionsAi) continue;
    try {
      const payload = buildAudioRubricRequest(checked.value);
      const result = await decisionsAi.decisions.create(payload);
      const parsed = parseAudioRubricAnswers(result, {
        initiationFocus: checked.value.initiationFocus,
      });
      preferredKeyIndex = idx;
      return res.json({
        ...parsed,
        title: checked.value.title,
        onsetDelaySec: checked.value.onsetDelaySec,
        durationSec: checked.value.durationSec,
      });
    } catch (err) {
      lastErr = err;
      if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
        preferredKeyIndex = orderedKeys[pos + 1].idx;
        continue;
      }
      break;
    }
  }

  return handleDecisionApiError(res, lastErr);
});

app.post('/api/decisions/score-blitz', async (req, res) => {
  const checked = validateBlitzPayload(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error });
  }

  const keys = getGeminiApiKeys();
  if (!keys.length) {
    return res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in server environment secrets to score blitz clips with Gemini Decision 1.',
    });
  }

  const orderedKeys = getOrderedKeyEntries(keys);
  let lastErr = null;
  for (let pos = 0; pos < orderedKeys.length; pos++) {
    const { idx, apiKey } = orderedKeys[pos];
    const decisionsAi = createAiClient(apiKey, 'v1beta');
    if (!decisionsAi) continue;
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

      preferredKeyIndex = idx;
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
      lastErr = err;
      if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
        preferredKeyIndex = orderedKeys[pos + 1].idx;
        continue;
      }
      break;
    }
  }

  return handleDecisionApiError(res, lastErr);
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
