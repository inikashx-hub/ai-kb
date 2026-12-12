const DEFAULT_PRIMARY_TEXT_MODEL = "gemini-4-hydrogen";
const DEFAULT_FALLBACK_TEXT_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];
const XHIGH_CAPABLE_MODELS = new Set(["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon"]);
const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const VALID_SHARE_TOKEN_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const DEFAULT_PAGES_ORIGIN = "https://inikashx-hub.github.io/ai-kb";
const DEFAULT_ALLOWED_ORIGINS = [
  "https://ai-kb.inikashx.workers.dev",
  "https://inikashx-hub.github.io",
  "https://ais-dev-nbddc6zhmgy4wgpz4h64oj-459884315710.asia-northeast1.run.app",
  "https://ais-pre-nbddc6zhmgy4wgpz4h64oj-459884315710.asia-northeast1.run.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];
const MAX_JOB_TEXT_CHARS = 240_000;
const ARTIFACT_OFFLOAD_THRESHOLD_BYTES = 10 * 1024;

const enc = new TextEncoder();

function makeUid(prefix = "id") {
  const rand = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 10) : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

async function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || !sb) return false;
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(sa)),
    crypto.subtle.digest("SHA-256", enc.encode(sb)),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < ua.length; i++) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function splitKeyValues(raw) {
  return String(raw || "")
    .split(/[\r\n,;]+/)
    .map((p) => p.trim().replace(/^['"]+|['"]+$/g, "").trim())
    .filter(Boolean);
}

export function collectGeminiKeys(env = {}) {
  const ordered = [];
  for (const base of ["GEMINI_API_KEY", "GEMINI_API_KEYS"]) {
    if (env[base]) ordered.push(...splitKeyValues(env[base]));
  }
  const numbered = [];
  for (const [k, v] of Object.entries(env)) {
    const m = /^GEMINI_API_KEY_(\d+)$/.exec(k);
    if (m && v) numbered.push([Number(m[1]), v]);
  }
  numbered.sort((a, b) => a[0] - b[0]);
  for (const [, v] of numbered) ordered.push(...splitKeyValues(v));

  const seen = new Set();
  return ordered.filter((k) => {
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function isVertexExpressKey(apiKey) {
  return String(apiKey || "").trim().startsWith("AQ.");
}

export function resolveThinkingLevelForModel(requestedLevel, model) {
  const upper = String(requestedLevel || "HIGH").trim().toUpperCase();
  const norm = ["MINIMAL", "LOW", "MEDIUM", "HIGH", "XHIGH"].includes(upper) ? upper : "HIGH";
  const m = String(model || "").trim();
  if (norm === "XHIGH" && !XHIGH_CAPABLE_MODELS.has(m)) return "HIGH";
  if (norm === "MINIMAL" && XHIGH_CAPABLE_MODELS.has(m)) return "LOW";
  return norm;
}

function buildModelAttemptList(keys, primaryModel, fallbackModels, workerOffset = 0) {
  if (!keys.length) return [];
  const start = ((Number(workerOffset) || 0) % keys.length + keys.length) % keys.length;
  const orderedKeys = [];
  for (let i = 0; i < keys.length; i++) {
    orderedKeys.push(keys[(start + i) % keys.length]);
  }
  const primary = String(primaryModel || DEFAULT_PRIMARY_TEXT_MODEL).trim() || DEFAULT_PRIMARY_TEXT_MODEL;
  const fallbacks = Array.isArray(fallbackModels) && fallbackModels.length
    ? fallbackModels.map((m) => String(m || "").trim()).filter(Boolean)
    : DEFAULT_FALLBACK_TEXT_MODELS;

  const models = [primary, ...fallbacks.filter((m) => m !== primary)];
  const attempts = [];
  for (const model of models) {
    for (const apiKey of orderedKeys) {
      attempts.push({ model, apiKey, isFallback: model !== primary });
    }
  }
  return attempts;
}

function buildGeminiUrl(model, action, apiKey, { useVertex = false, altSse = false } = {}) {
  const base = useVertex && isVertexExpressKey(apiKey)
    ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:${action}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}`;
  const qs = new URLSearchParams();
  if (altSse) qs.set("alt", "sse");
  qs.set("key", apiKey);
  return `${base}?${qs.toString()}`;
}

function parseMemoryNotes(rawText) {
  const raw = String(rawText || "").replace(/\r\n/g, "\n");
  const notes = [];
  const cleanText = raw.replace(/<kb-memory\b[^>]*>([\s\S]*?)<\/kb-memory>/gi, (_m, body) => {
    for (const line of String(body || "").split("\n")) {
      const clean = line.replace(/^[-*•]\s*/, "").trim();
      if (clean) notes.push(clean);
    }
    return "";
  }).trim();
  return { cleanText, notes };
}

function mergeMemoryLines(existing, additions, maxChars = 6000) {
  const lines = String(existing || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const seen = new Set(lines.map((l) => l.replace(/^[-*•]\s*/, "").trim().toLowerCase()));
  for (const note of additions || []) {
    const clean = String(note || "").replace(/^[-*•]\s*/, "").replace(/\s+/g, " ").trim();
    if (clean.length < 4) continue;
    const norm = clean.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    lines.push(`- ${clean}`);
  }
  while (lines.join("\n").length > maxChars && lines.length > 1) {
    lines.shift();
  }
  return lines.join("\n").slice(0, maxChars);
}

function parseWaitTag(rawText) {
  const m = String(rawText || "").match(/<kb-wait\b([^>]*)>([\s\S]*?)<\/kb-wait>/i)
    || String(rawText || "").match(/<kb-wait\b([^>]*)\/>/i);
  if (!m) return null;
  const attrs = {};
  const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let am;
  while ((am = attrRe.exec(m[1] || "")) !== null) {
    attrs[am[1].toLowerCase()] = (am[2] ?? am[3] ?? "").trim();
  }
  const options = attrs.options
    ? attrs.options.split(/\s*[|;]\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 4)
    : [];
  const question = String(attrs.question || (m[2] || "").trim() || "How should this worker proceed?").slice(0, 240);
  const detail = String(attrs.detail || attrs.context || "").slice(0, 320);
  return { question, options, detail };
}

function extractTrackTags(text) {
  const matches = String(text || "").match(/\[TRACK\s*\|[^\]\n]+\]/gi) || [];
  return Array.from(new Set(matches.map((t) => t.replace(/\s+/g, " ").trim())));
}

function parseArtifacts(rawText, idPrefix = "art") {
  const artifacts = [];
  let seq = 0;
  const closedRe = /<(kb-artifact|artifact)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  const cleanText = String(rawText || "").replace(closedRe, (_m, _tag, attrStr, body) => {
    const attrs = {};
    const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = attrRe.exec(attrStr || "")) !== null) {
      attrs[am[1].toLowerCase()] = (am[2] ?? am[3] ?? "").trim();
    }
    const content = String(body || "").trim();
    if (!content) return "";
    seq += 1;
    const id = `${idPrefix}-${seq}`;
    const type = ["html", "svg", "quiz", "table", "markdown"].includes((attrs.type || "").toLowerCase())
      ? attrs.type.toLowerCase()
      : (/^(?:<!doctype html|<html|<svg)/i.test(content) ? "html" : "markdown");
    artifacts.push({ id, title: attrs.title || `Study Artifact ${seq}`, type, content });
    return `\n\n[[ARTIFACT:${id}|${attrs.title || `Study Artifact ${seq}`}|${type}]]\n\n`;
  });
  return { cleanText, artifacts };
}

function buildCorsHeaders(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const extra = String(env.ALLOWED_ORIGINS || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = new Set([url.origin, ...DEFAULT_ALLOWED_ORIGINS, ...extra]);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, X-Workspace-Token, Content-Type",
    "Vary": "Origin",
  };
  if (origin && allowed.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonRes(obj, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function verifyWorkspaceAuth(request, env) {
  const secret = String(env.WORKSPACE_AUTH_SECRET || "").trim();
  if (!secret) return { ok: false, reason: "missing_secret" };
  const auth = request.headers.get("Authorization") || "";
  const bearer = /^Bearer\s+(.+)$/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : "";
  const xTok = request.headers.get("X-Workspace-Token") || "";
  const provided = bearer || xTok;
  if (!provided) return { ok: false, reason: "unauthorized" };
  const ok = await constantTimeEqual(provided, secret);
  return { ok, reason: ok ? "ok" : "unauthorized" };
}

async function callB2Vault(env, keyPath, { method = "GET", body = null, contentType = "" } = {}) {
  const cleanKey = String(keyPath || "").replace(/^\/+/, "");
  const headers = new Headers();
  if (env.VAULT_SECRET) headers.set("X-Vault-Token", String(env.VAULT_SECRET));
  if (contentType) headers.set("Content-Type", contentType);

  if (typeof env.__FETCH_VAULT === "function") {
    return env.__FETCH_VAULT(`https://b2-vault.internal/${cleanKey}`, {
      method,
      headers,
      ...(body !== null ? { body } : {}),
    });
  }
  if (env.B2_VAULT && typeof env.B2_VAULT.fetch === "function") {
    return env.B2_VAULT.fetch(
      new Request(`https://b2-vault.internal/${cleanKey}`, {
        method,
        headers,
        ...(body !== null ? { body } : {}),
      })
    );
  }
  const baseUrl = String(env.B2_VAULT_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return null;
  }
  return fetch(`${baseUrl}/${cleanKey}`, {
    method,
    headers,
    ...(body !== null ? { body } : {}),
  });
}

function buildTutorSystemInstruction({ instructions, projectMemory, sources, threadRole, preferArtifact }) {
  const parts = [
    "You are the dedicated SBI PO 2027 Project Tutor working inside the student's synced study workspace.",
    "Ground factual claims in the loaded Knowledge Sources using inline citations like [S1], [S2].",
    "Whenever you diagnose a conceptual gap, append [TRACK | Subject: ... | Topic: ... | Platform: Tutor | Error: ... | Action: ...] at the end.",
    "If you uncover a reusable cross-thread rule or blind spot, optionally emit <kb-memory>- Concise takeaway</kb-memory>.",
  ];
  if (threadRole === "side") {
    parts.push("Side-Thread (/btw) Mode: answer crisply in 3-6 lines.");
  } else if (threadRole === "coordinator") {
    parts.push("Project Coordinator Mode: synthesize cross-thread insights and guide priorities.");
  } else if (threadRole === "worker") {
    parts.push(
      'Worker Clarification Protocol: only if a critical ambiguity blocks delivery, pause with <kb-wait question="..." options="A|B|C" detail="..."></kb-wait>.'
    );
  }
  if (preferArtifact) {
    parts.push('Wrap standalone deliverables inside <kb-artifact title="..." type="markdown|table|html|quiz">...</kb-artifact>.');
  }
  if (String(instructions || "").trim()) {
    parts.push("\n### Project Instructions\n" + String(instructions).trim().slice(0, 8000));
  }
  if (String(projectMemory || "").trim()) {
    parts.push("\n### Shared Project Memory\n" + String(projectMemory).trim().slice(0, 6000));
  }
  if (Array.isArray(sources) && sources.length) {
    parts.push("\n### Loaded Project Knowledge Sources");
    for (const s of sources.slice(0, 12)) {
      if (!s?.text) continue;
      parts.push(`\n[${s.citeKey || "S1"}] ${s.title || "Source"}\n${String(s.text).slice(0, 10000)}`);
    }
  }
  return parts.join("\n");
}

async function streamGeminiJob({
  env,
  contents,
  systemInstruction,
  primaryModel,
  fallbackModels,
  requestedThinkingLevel,
  workerOffset = 0,
  signal,
  onMeta,
  onChunk,
}) {
  const keys = collectGeminiKeys(env);
  if (!keys.length) {
    throw new Error("No GEMINI_API_KEY configured on Worker 1");
  }
  const attempts = buildModelAttemptList(keys, primaryModel, fallbackModels, workerOffset);
  const fetcher = typeof env.__FETCH_GEMINI === "function" ? env.__FETCH_GEMINI : fetch;
  let lastErr = null;

  for (const step of attempts) {
    if (signal?.aborted) throw new Error("Cancelled by user");
    const effectiveLevel = resolveThinkingLevelForModel(requestedThinkingLevel, step.model);
    const bodyObj = {
      contents,
      generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
    };
    if (systemInstruction) {
      bodyObj.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const invokeStream = async (useVertex) => {
      const url = buildGeminiUrl(step.model, "streamGenerateContent", step.apiKey, {
        useVertex,
        altSse: true,
      });
      return fetcher(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify(bodyObj),
      });
    };

    try {
      let resp = await invokeStream(false);
      if (!resp.ok && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(resp.status)) {
        resp = await invokeStream(true);
      }
      if (!resp.ok || !resp.body) {
        const errBody = await resp.text().catch(() => "");
        const err = new Error(errBody.slice(0, 300) || `Gemini HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }

      onMeta?.({
        model: step.model,
        fallbackFrom: step.isFallback ? primaryModel : "",
        thinkingLevel: effectiveLevel,
        requestedThinkingLevel,
      });

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let emittedText = false;

      while (true) {
        if (signal?.aborted) break;
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLine of lines) {
          const ln = rawLine.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const payload = ln.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          let obj;
          try {
            obj = JSON.parse(payload);
          } catch {
            continue;
          }
          const parts = obj?.candidates?.[0]?.content?.parts || [];
          for (const p of parts) {
            if (!p?.thought && typeof p?.text === "string" && p.text) {
              emittedText = true;
              onChunk?.(p.text);
            }
          }
        }
      }

      if (signal?.aborted) throw new Error("Cancelled by user");
      if (!emittedText) throw new Error("Gemini returned an empty stream");
      return {
        model: step.model,
        fallbackFrom: step.isFallback ? primaryModel : "",
        thinkingLevel: effectiveLevel,
      };
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
    }
  }
  throw lastErr || new Error("All Gemini cascade attempts failed");
}

function renderShareHtml(snapshot) {
  const title = escapeHtml(snapshot?.title || "Shared Study Thread");
  const role = escapeHtml(snapshot?.role === "coordinator" ? "Coordinator Brief" : "Worker Thread");
  const updated = escapeHtml(snapshot?.updatedAt || "");
  const nodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : [];
  const artifacts = Array.isArray(snapshot?.artifacts) ? snapshot.artifacts : [];

  const turnsHtml = nodes
    .map((n) => {
      const who = n.role === "user" ? "STUDENT" : "AI TUTOR";
      const cls = n.role === "user" ? "turn user" : "turn model";
      const safeBody = escapeHtml(n.text || "").replace(/\n/g, "<br>");
      return `<div class="${cls}"><div class="who">${who}</div><div class="body">${safeBody}</div></div>`;
    })
    .join("\n");

  const artifactsHtml = artifacts
    .map((a) => {
      const aTitle = escapeHtml(a.title || "Artifact");
      const aType = escapeHtml(String(a.type || "markdown").toUpperCase());
      if (a.type === "html") {
        return `<section class="artifact"><h3>${aType}: ${aTitle}</h3><iframe sandbox="" referrerpolicy="no-referrer" srcdoc="${escapeHtml(a.content || "")}" title="${aTitle}"></iframe></section>`;
      }
      return `<section class="artifact"><h3>${aType}: ${aTitle}</h3><pre>${escapeHtml(a.content || "")}</pre></section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — AI KB Shared Snapshot</title>
  <style>
    body{margin:0;background:#0b1020;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;line-height:1.55;}
    main{max-width:880px;margin:0 auto;padding:28px 18px 64px;}
    header{border-bottom:1px solid #283454;padding-bottom:14px;margin-bottom:22px;}
    .badge{display:inline-block;padding:2px 8px;border-radius:4px;background:#1e293b;color:#38bdf8;font-size:12px;font-weight:600;}
    h1{margin:8px 0 4px;font-size:1.35rem;}
    .meta{color:#94a3b8;font-size:0.85rem;}
    .turn{background:#141b2d;border:1px solid #283454;border-radius:8px;padding:14px 16px;margin-bottom:14px;}
    .turn.user{background:#17223b;border-color:#334155;}
    .who{font-size:11px;font-weight:700;letter-spacing:.06em;color:#38bdf8;margin-bottom:6px;}
    .artifact{margin-top:20px;background:#141b2d;border:1px solid #283454;border-radius:8px;padding:14px;}
    .artifact iframe{width:100%;height:380px;border:1px solid #334155;border-radius:6px;background:#0f172a;}
    pre{white-space:pre-wrap;word-break:break-word;margin:0;font-family:ui-monospace,monospace;font-size:0.85rem;color:#cbd5e1;}
  </style>
</head>
<body>
  <main>
    <header>
      <span class="badge">${role} · Read-Only Snapshot</span>
      <h1>${title}</h1>
      <div class="meta">${updated ? `Updated ${updated}` : "AI KB Study Workspace"}</div>
    </header>
    ${turnsHtml || '<div class="meta">No messages in this snapshot.</div>'}
    ${artifactsHtml}
  </main>
</body>
</html>`;
}

export class WorkspaceDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.activeJobControllers = new Map();
    this.schemaReady = false;
    if (typeof this.ctx.blockConcurrencyWhile === "function") {
      this.ctx.blockConcurrencyWhile(async () => {
        this.ensureSchema();
      });
    } else {
      this.ensureSchema();
    }
  }

  ensureSchema() {
    if (this.schemaReady) return;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS workspace_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        text TEXT NOT NULL,
        model_used TEXT NOT NULL,
        effective_thinking_level TEXT NOT NULL,
        fallback_from TEXT NOT NULL,
        requested_thinking_level TEXT NOT NULL,
        tool_calls_json TEXT NOT NULL,
        added_sources_json TEXT NOT NULL,
        error TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        message TEXT NOT NULL,
        fire_at_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ws_tickets (
        ticket TEXT PRIMARY KEY,
        expires_at_ms INTEGER NOT NULL
      );
    `);
    this.schemaReady = true;
  }

  getMeta(key, fallback = "") {
    const rows = this.sql.exec("SELECT value FROM workspace_meta WHERE key = ?", key).toArray();
    return rows.length ? String(rows[0].value) : fallback;
  }

  setMeta(key, value, nowIso = new Date().toISOString()) {
    this.sql.exec(
      "INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      key,
      String(value ?? ""),
      nowIso
    );
  }

  getRevision() {
    return Number(this.getMeta("revision", "0")) || 0;
  }

  bumpRevision(nowIso = new Date().toISOString()) {
    const next = this.getRevision() + 1;
    this.setMeta("revision", String(next), nowIso);
    this.setMeta("updatedAt", nowIso, nowIso);
    return next;
  }

  broadcast(eventObj, excludeClientId = "") {
    const sockets = typeof this.ctx.getWebSockets === "function" ? this.ctx.getWebSockets() : [];
    const payload = JSON.stringify(eventObj);
    for (const ws of sockets) {
      try {
        const att = typeof ws.deserializeAttachment === "function" ? ws.deserializeAttachment() : null;
        if (excludeClientId && att?.clientId === excludeClientId) continue;
        ws.send(payload);
      } catch {}
    }
  }

  addNotification({ kind = "info", threadId = "", title = "", body = "" }) {
    const id = makeUid("notif");
    const createdAt = new Date().toISOString();
    this.sql.exec(
      "INSERT INTO notifications (id, kind, thread_id, title, body, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)",
      id,
      String(kind).slice(0, 40),
      String(threadId).slice(0, 80),
      String(title).slice(0, 140),
      String(body).slice(0, 400),
      createdAt
    );
    // Prune older notifications beyond 50
    this.sql.exec(
      "DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 50)"
    );
    const notif = { id, kind, threadId, title, body, createdAt, read: false };
    this.broadcast({ type: "notification", notification: notif });
    return notif;
  }

  getFullState() {
    const threadRows = this.sql
      .exec("SELECT id, pinned, data_json FROM threads ORDER BY pinned DESC, sort_order ASC, updated_at DESC")
      .toArray();
    const threads = [];
    for (const row of threadRows) {
      try {
        const parsed = JSON.parse(row.data_json);
        parsed.pinned = Boolean(row.pinned);
        threads.push(parsed);
      } catch {}
    }

    const notifications = this.sql
      .exec("SELECT id, kind, thread_id, title, body, created_at, read FROM notifications ORDER BY created_at DESC LIMIT 30")
      .toArray()
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        threadId: r.thread_id,
        title: r.title,
        body: r.body,
        createdAt: r.created_at,
        read: Boolean(r.read),
      }));

    const reminders = this.sql
      .exec("SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders WHERE status = 'pending' ORDER BY fire_at_ms ASC LIMIT 30")
      .toArray()
      .map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms),
        status: r.status,
        createdAt: r.created_at,
      }));

    let pinnedIds = [];
    let roleRouting = null;
    let customNotes = [];
    try { pinnedIds = JSON.parse(this.getMeta("pinnedIds", "[]")); } catch {}
    try { const rr = this.getMeta("roleRouting", ""); roleRouting = rr ? JSON.parse(rr) : null; } catch {}
    try { customNotes = JSON.parse(this.getMeta("customNotes", "[]")); } catch {}

    return {
      ok: true,
      revision: this.getRevision(),
      updatedAt: this.getMeta("updatedAt", ""),
      instructions: this.getMeta("instructions", ""),
      projectMemory: this.getMeta("projectMemory", ""),
      pinnedIds: Array.isArray(pinnedIds) ? pinnedIds : [],
      roleRouting,
      btwEphemeral: this.getMeta("btwEphemeral", "0") === "1",
      activeThreadId: this.getMeta("activeThreadId", "thread-coordinator"),
      customNotes: Array.isArray(customNotes) ? customNotes : [],
      threads,
      notifications,
      reminders,
      vaultConnected: Boolean(this.env.B2_VAULT || this.env.B2_VAULT_URL || this.env.__FETCH_VAULT),
    };
  }

  serializeJobRow(r) {
    if (!r) return null;
    let toolCalls = [];
    let addedSources = [];
    try { toolCalls = JSON.parse(r.tool_calls_json || "[]"); } catch {}
    try { addedSources = JSON.parse(r.added_sources_json || "[]"); } catch {}
    return {
      jobId: r.job_id,
      threadId: r.thread_id || "",
      kind: r.kind,
      status: r.status,
      text: r.text,
      modelUsed: r.model_used,
      effectiveThinkingLevel: r.effective_thinking_level,
      fallbackFrom: r.fallback_from,
      requestedThinkingLevel: r.requested_thinking_level,
      toolCalls,
      addedSources,
      error: r.error,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  getJob(jobId) {
    const rows = this.sql.exec("SELECT * FROM jobs WHERE job_id = ?", jobId).toArray();
    return rows.length ? this.serializeJobRow(rows[0]) : null;
  }

  async scheduleNextAlarm() {
    if (typeof this.ctx.storage?.setAlarm !== "function") return;
    const rows = this.sql
      .exec("SELECT MIN(fire_at_ms) AS next_ms FROM reminders WHERE status = 'pending'")
      .toArray();
    const nextMs = Number(rows?.[0]?.next_ms || 0);
    if (nextMs > 0) {
      await this.ctx.storage.setAlarm(nextMs);
    }
  }

  async alarm() {
    this.ensureSchema();
    const now = Date.now();
    const due = this.sql
      .exec("SELECT id, thread_id, message FROM reminders WHERE status = 'pending' AND fire_at_ms <= ?", now)
      .toArray();
    for (const r of due) {
      this.sql.exec("UPDATE reminders SET status = 'fired' WHERE id = ?", r.id);
      const notif = this.addNotification({
        kind: "reminder",
        threadId: r.thread_id,
        title: "Thread Reminder",
        body: r.message || "Scheduled study thread check-in.",
      });
      this.broadcast({
        type: "reminder_fired",
        reminderId: r.id,
        threadId: r.thread_id,
        message: r.message,
        notification: notif,
      });
    }
    await this.scheduleNextAlarm();
  }

  async webSocketMessage(ws, message) {
    try {
      const data = typeof message === "string" ? JSON.parse(message) : null;
      if (data?.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      }
    } catch {}
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
  }

  async runBackgroundGeminiJob(jobId, body, signal) {
    const kind = body.kind === "synthesize" ? "synthesize" : "chat";
    const threadId = String(body.threadId || "").trim();
    const targetNodeId = String(body.targetNodeId || "").trim();
    const primaryModel = String(body.primaryModel || body.model || DEFAULT_PRIMARY_TEXT_MODEL).trim();
    const requestedLevel = String(body.thinkingLevel || "HIGH").trim().toUpperCase();
    const fallbackModels = Array.isArray(body.fallbackModels) ? body.fallbackModels : DEFAULT_FALLBACK_TEXT_MODELS;

    let contents;
    let systemInstruction = "";
    if (kind === "synthesize") {
      const promptText = String(body.promptText || "").trim().slice(0, 40000);
      contents = [{ role: "user", parts: [{ text: promptText }] }];
      systemInstruction = [
        "You are the Chief-of-Staff Project Coordinator for an SBI PO 2027 study workspace.",
        "Synthesize worker outputs into one structured study brief with prioritized next drills.",
        body.instructions ? `\n### Project Instructions\n${String(body.instructions).slice(0, 8000)}` : "",
        body.projectMemory ? `\n### Shared Project Memory\n${String(body.projectMemory).slice(0, 6000)}` : "",
      ].filter(Boolean).join("\n");
    } else {
      const rawMessages = Array.isArray(body.messages) ? body.messages : [];
      contents = rawMessages
        .slice(-16)
        .map((m) => ({
          role: m?.role === "model" ? "model" : "user",
          parts: [{ text: String(m?.text || "").slice(0, 16000) }],
        }))
        .filter((m) => m.parts[0].text.trim().length > 0);
      while (contents.length && contents[0].role === "model") contents.shift();
      while (contents.length && contents[contents.length - 1].role === "model") contents.pop();
      systemInstruction = buildTutorSystemInstruction({
        instructions: body.instructions || this.getMeta("instructions", ""),
        projectMemory: body.projectMemory || this.getMeta("projectMemory", ""),
        sources: Array.isArray(body.sources) ? body.sources : [],
        threadRole: body.threadRole === "coordinator" ? "coordinator" : body.threadRole === "side" ? "side" : "worker",
        preferArtifact: Boolean(body.preferArtifact),
      });
    }

    let fullText = "";
    let lastFlushMs = 0;
    const flushText = (force = false) => {
      const now = Date.now();
      if (!force && now - lastFlushMs < 350) return;
      lastFlushMs = now;
      this.sql.exec(
        "UPDATE jobs SET text = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ? AND status = 'running'",
        fullText.slice(0, MAX_JOB_TEXT_CHARS),
        new Date(now).toISOString(),
        now,
        jobId
      );
    };

    try {
      const meta = await streamGeminiJob({
        env: this.env,
        contents,
        systemInstruction,
        primaryModel,
        fallbackModels,
        requestedThinkingLevel: requestedLevel,
        workerOffset: Number(body.workerIndex || 0),
        signal,
        onMeta: (m) => {
          const now = Date.now();
          this.sql.exec(
            "UPDATE jobs SET model_used = ?, fallback_from = ?, effective_thinking_level = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
            String(m.model || ""),
            String(m.fallbackFrom || ""),
            String(m.thinkingLevel || ""),
            new Date(now).toISOString(),
            now,
            jobId
          );
          this.broadcast({ type: "job_meta", jobId, threadId, meta: m });
        },
        onChunk: (chunk) => {
          if (fullText.length < MAX_JOB_TEXT_CHARS) {
            fullText += chunk.slice(0, MAX_JOB_TEXT_CHARS - fullText.length);
          }
          flushText(false);
          this.broadcast({ type: "job_chunk", jobId, threadId, chunk });
        },
      });

      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      this.sql.exec(
        "UPDATE jobs SET status = 'done', text = ?, model_used = ?, fallback_from = ?, effective_thinking_level = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ? AND status = 'running'",
        fullText,
        meta.model,
        meta.fallbackFrom,
        meta.thinkingLevel,
        nowIso,
        now,
        jobId
      );

      // Update shared memory, thread status, and offload tracks/large artifacts if present
      const memParsed = parseMemoryNotes(fullText);
      if (memParsed.notes.length) {
        const mergedMem = mergeMemoryLines(this.getMeta("projectMemory", ""), memParsed.notes);
        this.setMeta("projectMemory", mergedMem, nowIso);
      }
      const waitReq = parseWaitTag(memParsed.cleanText);
      const tracks = extractTrackTags(memParsed.cleanText);
      if (tracks.length) {
        await this.appendTracksToVault(tracks, nowIso);
      }

      if (threadId) {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (tRows.length) {
          try {
            const th = JSON.parse(tRows[0].data_json);
            const nextStatus = th.role === "coordinator" ? "idle" : waitReq ? "waiting" : "ready_review";
            th.status = nextStatus;
            th.bgJobId = "";
            th.bgJobStatus = "";
            th.updatedAt = nowIso.slice(0, 10);
            if (waitReq) {
              th.clarification = { ...waitReq, modelNodeId: targetNodeId, resolvedAnswer: "" };
            } else {
              th.clarification = null;
            }
            if (Array.isArray(th.nodes)) {
              const target = (targetNodeId && th.nodes.find((n) => n.id === targetNodeId))
                || [...th.nodes].reverse().find((n) => n.role === "model" && n.bgJobId === jobId);
              if (target) {
                target.text = fullText;
                target.isStreaming = false;
                target.isError = false;
                target.modelUsed = meta.model;
                target.effectiveThinkingLevel = meta.thinkingLevel;
                delete target.bgJobId;
              }
            }
            this.sql.exec(
              "UPDATE threads SET status = ?, updated_at = ?, data_json = ? WHERE id = ?",
              nextStatus,
              nowIso,
              JSON.stringify(th),
              threadId
            );
          } catch {}
        }
      }

      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "job_done", jobId, threadId, status: "done", revision, meta, text: fullText });
      this.addNotification({
        kind: waitReq ? "worker_waiting" : "worker_ready",
        threadId,
        title: waitReq ? "Worker Waiting on You" : (kind === "synthesize" ? "Coordinator Synthesis Ready" : "Background Worker Settled"),
        body: waitReq ? waitReq.question : (fullText.slice(0, 120).replace(/\s+/g, " ") || "Output ready for review."),
      });
    } catch (err) {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const rows = this.sql.exec("SELECT status FROM jobs WHERE job_id = ?", jobId).toArray();
      const isCancelled = rows[0]?.status === "cancelled" || signal?.aborted;
      if (!isCancelled) {
        const msg = String(err?.message || "Background Gemini job failed").slice(0, 1200);
        this.sql.exec(
          "UPDATE jobs SET status = 'error', error = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
          msg,
          nowIso,
          now,
          jobId
        );
        this.broadcast({ type: "job_error", jobId, threadId, error: msg });
        this.addNotification({
          kind: "worker_error",
          threadId,
          title: "Background Job Failed",
          body: msg.slice(0, 160),
        });
      }
    } finally {
      this.activeJobControllers.delete(jobId);
    }
  }

  async appendTracksToVault(newTags, nowIso) {
    if (!newTags?.length) return;
    try {
      const curResp = await callB2Vault(this.env, "workspace/tracks.json", { method: "GET" });
      let existing = [];
      if (curResp && curResp.ok) {
        const parsed = await curResp.json().catch(() => null);
        if (Array.isArray(parsed?.tracks)) existing = parsed.tracks;
      }
      const seen = new Set(existing.map((e) => e.tag));
      for (const tag of newTags) {
        if (!seen.has(tag)) {
          seen.add(tag);
          existing.unshift({ tag, recordedAt: nowIso });
        }
      }
      const payload = JSON.stringify({ updatedAt: nowIso, tracks: existing.slice(0, 500) });
      await callB2Vault(this.env, "workspace/tracks.json", {
        method: "PUT",
        body: payload,
        contentType: "application/json; charset=utf-8",
      });
    } catch {}
  }

  async runCronDailyBrief() {
    const today = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();

    let tracksSummary = "";
    let notesSummary = "";
    let hotCoreExcerpt = "";

    try {
      const trResp = await callB2Vault(this.env, "workspace/tracks.json", { method: "GET" });
      if (trResp?.ok) {
        const data = await trResp.json().catch(() => null);
        if (Array.isArray(data?.tracks) && data.tracks.length) {
          tracksSummary = data.tracks.slice(0, 12).map((t) => t.tag).join("\n");
        }
      }
    } catch {}

    try {
      const ntResp = await callB2Vault(this.env, "workspace/notes.json", { method: "GET" });
      if (ntResp?.ok) {
        const data = await ntResp.json().catch(() => null);
        if (Array.isArray(data?.notes) && data.notes.length) {
          notesSummary = data.notes
            .slice(0, 8)
            .map((n) => `- [${n.subject || "Study"}] ${n.title}: ${String(n.content || "").slice(0, 240)}`)
            .join("\n");
        }
      }
    } catch {}

    const pagesBase = String(this.env.PAGES_ORIGIN || DEFAULT_PAGES_ORIGIN).replace(/\/+$/, "");
    const fetcher = typeof this.env.__FETCH_PAGES === "function" ? this.env.__FETCH_PAGES : fetch;
    try {
      const hc = await fetcher(`${pagesBase}/_ai_bundles/hot-core.md`);
      if (hc.ok) {
        hotCoreExcerpt = (await hc.text()).slice(0, 8000);
      }
    } catch {}

    const promptText = [
      `Generate a concise Scheduled Daily Study Brief for ${today} (SBI PO 2027).`,
      "Focus on recurring traps from recent [TRACK] logs, custom notes, and Shared Project Memory, plus 3 crisp warm-up drills.",
      tracksSummary ? `\n### Recent [TRACK] Mistake Logs\n${tracksSummary}` : "",
      notesSummary ? `\n### Custom Notes\n${notesSummary}` : "",
      hotCoreExcerpt ? `\n### Hot Core Study Context\n${hotCoreExcerpt}` : "",
    ].filter(Boolean).join("\n");

    let briefText = "";
    const meta = await streamGeminiJob({
      env: this.env,
      contents: [{ role: "user", parts: [{ text: promptText }] }],
      systemInstruction: buildTutorSystemInstruction({
        instructions: this.getMeta("instructions", ""),
        projectMemory: this.getMeta("projectMemory", ""),
        sources: [],
        threadRole: "coordinator",
        preferArtifact: true,
      }),
      primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
      fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
      requestedThinkingLevel: "HIGH",
      onChunk: (c) => { briefText += c; },
    });

    const threadId = `cron-brief-${today}`;
    const uId = makeUid("u");
    const mId = makeUid("m");
    const threadObj = {
      id: threadId,
      title: `Daily Cron Brief (${today})`,
      role: "worker",
      status: "ready_review",
      pinned: true,
      parentId: "thread-coordinator",
      topicScope: "",
      unread: true,
      updatedAt: today,
      activeRootId: uId,
      nodes: [
        { id: uId, parentId: null, role: "user", text: `Scheduled daily brief for ${today}`, activeChildId: mId },
        { id: mId, parentId: uId, role: "model", text: briefText, modelUsed: meta.model, effectiveThinkingLevel: meta.thinkingLevel, activeChildId: "" },
      ],
      sideMessages: [],
    };

    this.sql.exec(
      "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, 'worker', 'ready_review', 1, -1, ?, ?) ON CONFLICT(id) DO UPDATE SET status='ready_review', pinned=1, updated_at=excluded.updated_at, data_json=excluded.data_json",
      threadId,
      nowIso,
      JSON.stringify(threadObj)
    );

    const revision = this.bumpRevision(nowIso);
    const briefDoc = JSON.stringify({ date: today, generatedAt: nowIso, model: meta.model, briefText });
    await callB2Vault(this.env, `workspace/briefs/${today}.json`, {
      method: "PUT",
      body: briefDoc,
      contentType: "application/json; charset=utf-8",
    });

    // Also store a daily workspace snapshot in B2
    const snapshotJson = JSON.stringify(this.getFullState());
    await callB2Vault(this.env, `workspace/snapshots/${today}.json`, {
      method: "PUT",
      body: snapshotJson,
      contentType: "application/json; charset=utf-8",
    });

    this.broadcast({ type: "cron_brief_ready", date: today, threadId, revision });
    this.addNotification({
      kind: "cron_brief",
      threadId,
      title: `Daily Study Brief Ready (${today})`,
      body: "Scheduled Coordinator synthesis finished and saved to workspace & B2.",
    });

    return { ok: true, date: today, threadId, revision };
  }

  async fetch(request) {
    this.ensureSchema();
    const url = new URL(request.url);
    const pathname = url.pathname;

    // WebSocket upgrade route (ticket already validated or validated here)
    if (pathname === "/api/edge/ws" && request.method === "GET") {
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
        return jsonRes({ error: "Expected WebSocket upgrade" }, 426);
      }
      const ticket = String(url.searchParams.get("ticket") || "").trim();
      if (!ticket) return jsonRes({ error: "Missing WebSocket ticket" }, 401);
      const now = Date.now();
      this.sql.exec("DELETE FROM ws_tickets WHERE expires_at_ms < ?", now);
      const rows = this.sql
        .exec("SELECT ticket, expires_at_ms FROM ws_tickets WHERE ticket = ? AND expires_at_ms >= ?", ticket, now)
        .toArray();
      if (!rows.length) {
        return jsonRes({ error: "Invalid or expired WebSocket ticket" }, 401);
      }
      this.sql.exec("DELETE FROM ws_tickets WHERE ticket = ?", ticket);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const clientId = String(url.searchParams.get("clientId") || makeUid("ws"));
      if (typeof this.ctx.acceptWebSocket === "function") {
        this.ctx.acceptWebSocket(server);
        if (typeof server.serializeAttachment === "function") {
          server.serializeAttachment({ clientId });
        }
      } else {
        server.accept();
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (pathname === "/api/edge/ws-ticket" && request.method === "POST") {
      const ticket = makeUid("wst");
      const expiresAtMs = Date.now() + 60_000;
      this.sql.exec("INSERT INTO ws_tickets (ticket, expires_at_ms) VALUES (?, ?)", ticket, expiresAtMs);
      return jsonRes({ ok: true, ticket, expiresAtMs });
    }

    if (pathname === "/api/edge/state" && request.method === "GET") {
      return jsonRes(this.getFullState());
    }

    if (pathname === "/api/edge/sync" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON payload" }, 400);
      }
      const curRev = this.getRevision();
      if (
        !body.force &&
        body.baseRevision !== undefined &&
        Number.isFinite(Number(body.baseRevision)) &&
        Number(body.baseRevision) < curRev
      ) {
        return jsonRes(
          { error: "Workspace has newer cloud state", serverRevision: curRev, state: this.getFullState() },
          409
        );
      }

      const nowIso = new Date().toISOString();
      if (typeof body.instructions === "string") this.setMeta("instructions", body.instructions.slice(0, 8000), nowIso);
      if (typeof body.projectMemory === "string") this.setMeta("projectMemory", body.projectMemory.slice(0, 6000), nowIso);
      if (Array.isArray(body.pinnedIds)) this.setMeta("pinnedIds", JSON.stringify(body.pinnedIds.slice(0, 40)), nowIso);
      if (body.roleRouting && typeof body.roleRouting === "object") this.setMeta("roleRouting", JSON.stringify(body.roleRouting), nowIso);
      if (typeof body.btwEphemeral === "boolean") this.setMeta("btwEphemeral", body.btwEphemeral ? "1" : "0", nowIso);
      if (typeof body.activeThreadId === "string") this.setMeta("activeThreadId", body.activeThreadId.slice(0, 80), nowIso);

      if (Array.isArray(body.customNotes)) {
        const cleanNotes = body.customNotes.slice(0, 40);
        this.setMeta("customNotes", JSON.stringify(cleanNotes), nowIso);
        const notesPut = callB2Vault(this.env, "workspace/notes.json", {
          method: "PUT",
          body: JSON.stringify({ updatedAt: nowIso, notes: cleanNotes }),
          contentType: "application/json; charset=utf-8",
        }).catch(() => {});
        if (typeof this.ctx.waitUntil === "function") {
          this.ctx.waitUntil(notesPut);
        }
      }

      if (Array.isArray(body.threads)) {
        const incoming = body.threads.slice(0, 24);
        const keepIds = [];
        for (let idx = 0; idx < incoming.length; idx++) {
          const th = incoming[idx];
          if (!th || !th.id) continue;
          const id = String(th.id).slice(0, 80);
          keepIds.push(id);
          const role = th.role === "coordinator" ? "coordinator" : "worker";
          const status = String(th.status || "idle").slice(0, 24);
          const pinned = th.pinned ? 1 : 0;
          const updatedAt = String(th.updatedAt || nowIso).slice(0, 40);
          this.sql.exec(
            "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json",
            id,
            role,
            status,
            pinned,
            idx,
            updatedAt,
            JSON.stringify(th)
          );
        }
        if (body.replaceThreads === true) {
          const existingRows = this.sql.exec("SELECT id FROM threads").toArray();
          const keepSet = new Set(keepIds);
          for (const r of existingRows) {
            if (!keepSet.has(r.id)) {
              this.sql.exec("DELETE FROM threads WHERE id = ?", r.id);
            }
          }
        }
      }

      // Offload large artifacts (>10 KB) to Worker 2 B2+KV asynchronously
      if (Array.isArray(body.artifacts)) {
        for (const art of body.artifacts.slice(0, 20)) {
          if (!art?.id || typeof art.content !== "string") continue;
          if (enc.encode(art.content).byteLength >= ARTIFACT_OFFLOAD_THRESHOLD_BYTES) {
            const safeId = String(art.id).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
            const ext = art.type === "html" ? "html" : "md";
            const ct = ext === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8";
            this.ctx.waitUntil?.(
              callB2Vault(this.env, `workspace/artifacts/${safeId}.${ext}`, {
                method: "PUT",
                body: art.content,
                contentType: ct,
              }).catch(() => {})
            );
          }
        }
      }

      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "workspace_sync", revision, updatedAt: nowIso }, String(body.clientId || ""));
      return jsonRes({ ok: true, revision, updatedAt: nowIso });
    }

    const pinMatch = pathname.match(/^\/api\/edge\/threads\/([a-zA-Z0-9_-]{2,80})\/pin$/);
    if (pinMatch && request.method === "POST") {
      const threadId = pinMatch[1];
      const body = await request.json().catch(() => ({}));
      const rows = this.sql.exec("SELECT pinned, data_json FROM threads WHERE id = ?", threadId).toArray();
      if (!rows.length) return jsonRes({ error: "Thread not found" }, 404);
      const nextPinned = typeof body.pinned === "boolean" ? (body.pinned ? 1 : 0) : (rows[0].pinned ? 0 : 1);
      const parsed = JSON.parse(rows[0].data_json);
      parsed.pinned = Boolean(nextPinned);
      const nowIso = new Date().toISOString();
      this.sql.exec(
        "UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?",
        nextPinned,
        nowIso,
        JSON.stringify(parsed),
        threadId
      );
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "thread_pinned", threadId, pinned: Boolean(nextPinned), revision });
      return jsonRes({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
    }

    if (pathname === "/api/edge/notifications/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (Array.isArray(body.ids) && body.ids.length) {
        for (const id of body.ids.slice(0, 50)) {
          this.sql.exec("UPDATE notifications SET read = 1 WHERE id = ?", String(id));
        }
      } else {
        this.sql.exec("UPDATE notifications SET read = 1");
      }
      return jsonRes({ ok: true });
    }

    if (pathname === "/api/edge/reminders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "thread-coordinator").slice(0, 80);
      const message = String(body.message || "Review thread milestone").trim().slice(0, 240);
      const delayMs = Number(body.delayMs || 0);
      const fireAtMs = Number.isFinite(Number(body.fireAtMs)) && Number(body.fireAtMs) > Date.now()
        ? Number(body.fireAtMs)
        : Date.now() + Math.max(5_000, Math.min(30 * 86_400_000, delayMs || 3_600_000));
      const id = makeUid("rem");
      const createdAt = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
        id,
        threadId,
        message,
        fireAtMs,
        createdAt
      );
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, reminder: { id, threadId, message, fireAtMs, status: "pending", createdAt } }, 201);
    }

    const remDelMatch = pathname.match(/^\/api\/edge\/reminders\/([a-zA-Z0-9_-]{4,64})$/);
    if (remDelMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM reminders WHERE id = ?", remDelMatch[1]);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, deleted: true });
    }

    if (pathname === "/api/edge/shares" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "").trim();
      let threadObj = body.thread && typeof body.thread === "object" ? body.thread : null;
      if (!threadObj && threadId) {
        const rows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (rows.length) {
          try { threadObj = JSON.parse(rows[0].data_json); } catch {}
        }
      }
      if (!threadObj) {
        return jsonRes({ error: "Thread not found to share" }, 404);
      }

      const token = makeUid("sh").replace(/[^a-zA-Z0-9_-]/g, "");
      const rawNodes = Array.isArray(body.nodes)
        ? body.nodes
        : Array.isArray(threadObj.nodes)
        ? threadObj.nodes
        : [];
      const sanitizedNodes = rawNodes.slice(-40).map((n) => ({
        role: n.role === "user" ? "user" : "model",
        text: String(n.text || ""),
      }));
      const artifacts = Array.isArray(body.artifacts)
        ? body.artifacts.slice(0, 10)
        : sanitizedNodes.flatMap((n, idx) => (n.role === "model" ? parseArtifacts(n.text, `sh-${idx}`).artifacts : []));

      const snapshot = {
        schema: "ai-kb-share-v1",
        token,
        title: String(threadObj.title || "Shared Study Thread").slice(0, 120),
        role: threadObj.role === "coordinator" ? "coordinator" : "worker",
        updatedAt: threadObj.updatedAt || new Date().toISOString().slice(0, 10),
        sharedAt: new Date().toISOString(),
        nodes: sanitizedNodes,
        artifacts,
      };

      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, {
        method: "PUT",
        body: JSON.stringify(snapshot),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Unable to persist share snapshot to Worker 2 Vault" }, 502);
      }

      return jsonRes({
        ok: true,
        token,
        key: `shares/${token}.json`,
        sharePath: `/s/${token}`,
        shareUrl: `${url.origin}/s/${token}`,
      }, 201);
    }

    const shareDelMatch = pathname.match(/^\/api\/edge\/shares\/([a-zA-Z0-9_-]{8,64})$/);
    if (shareDelMatch && request.method === "DELETE") {
      const token = shareDelMatch[1];
      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, { method: "DELETE" });
      if (!vaultResp || (!vaultResp.ok && vaultResp.status !== 404)) {
        return jsonRes({ error: "Failed to delete share from Worker 2 Vault" }, 502);
      }
      return jsonRes({ ok: true, token, deleted: true });
    }

    if (pathname === "/api/edge/vault/snapshot" && request.method === "POST") {
      const snap = this.getFullState();
      const key = `workspace/snapshots/${new Date().toISOString().slice(0, 10)}.json`;
      const vaultResp = await callB2Vault(this.env, key, {
        method: "PUT",
        body: JSON.stringify(snap),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Snapshot upload to Worker 2 Vault failed" }, 502);
      }
      return jsonRes({ ok: true, key, revision: snap.revision });
    }

    if (pathname === "/api/edge/vault/notes" && (request.method === "GET" || request.method === "POST")) {
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, "workspace/notes.json", { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, notes: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read notes from Vault" }, 502);
        const data = await resp.json().catch(() => ({ notes: [] }));
        return jsonRes({ ok: true, notes: data.notes || [] });
      }
      const body = await request.json().catch(() => ({}));
      const notes = Array.isArray(body.notes) ? body.notes.slice(0, 60) : [];
      const nowIso = new Date().toISOString();
      this.setMeta("customNotes", JSON.stringify(notes), nowIso);
      const resp = await callB2Vault(this.env, "workspace/notes.json", {
        method: "PUT",
        body: JSON.stringify({ updatedAt: nowIso, notes }),
        contentType: "application/json; charset=utf-8",
      });
      if (!resp || !resp.ok) return jsonRes({ error: "Failed to save notes to Vault" }, 502);
      return jsonRes({ ok: true, count: notes.length });
    }

    if (pathname === "/api/edge/vault/tracks" && (request.method === "GET" || request.method === "POST")) {
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, "workspace/tracks.json", { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, tracks: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read tracks from Vault" }, 502);
        const data = await resp.json().catch(() => ({ tracks: [] }));
        return jsonRes({ ok: true, tracks: data.tracks || [] });
      }
      const body = await request.json().catch(() => ({}));
      const tags = Array.isArray(body.tracks) ? body.tracks.slice(0, 50) : [];
      await this.appendTracksToVault(tags, new Date().toISOString());
      return jsonRes({ ok: true, added: tags.length });
    }

    // Background jobs contract (/api/project/jobs & /api/edge/jobs)
    const isCreateJob = (pathname === "/api/project/jobs" || pathname === "/api/edge/jobs") && request.method === "POST";
    if (isCreateJob) {
      if (!collectGeminiKeys(this.env).length) {
        return jsonRes({ error: "GEMINI_API_KEY is not configured on Worker 1", code: "MISSING_API_KEY" }, 503);
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON body" }, 400);
      }
      const kind = body.kind === "synthesize" ? "synthesize" : "chat";
      if (kind === "chat" && (!Array.isArray(body.messages) || !body.messages.length)) {
        return jsonRes({ error: "messages array is required" }, 400);
      }
      if (kind === "synthesize" && !String(body.promptText || "").trim()) {
        return jsonRes({ error: "promptText is required" }, 400);
      }

      let jobId = String(body.clientJobId || "").trim();
      if (!VALID_JOB_ID_RE.test(jobId) || this.getJob(jobId)) {
        jobId = makeUid("job");
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const primaryModel = String(body.primaryModel || body.model || DEFAULT_PRIMARY_TEXT_MODEL).slice(0, 80);
      const reqLevel = String(body.thinkingLevel || "HIGH").slice(0, 24);
      const threadId = String(body.threadId || "").slice(0, 80);

      this.sql.exec(
        `INSERT INTO jobs (job_id, thread_id, kind, status, text, model_used, effective_thinking_level, fallback_from, requested_thinking_level, tool_calls_json, added_sources_json, error, created_at, updated_at, updated_at_ms)
         VALUES (?, ?, ?, 'running', '', ?, ?, '', ?, '[]', '[]', '', ?, ?, ?)`,
        jobId,
        threadId,
        kind,
        primaryModel,
        reqLevel,
        reqLevel,
        nowIso,
        nowIso,
        nowMs
      );

      // Keep job table bounded
      this.sql.exec(
        "DELETE FROM jobs WHERE status != 'running' AND job_id NOT IN (SELECT job_id FROM jobs ORDER BY updated_at_ms DESC LIMIT 48)"
      );

      const ctrl = new AbortController();
      this.activeJobControllers.set(jobId, ctrl);
      const runPromise = this.runBackgroundGeminiJob(jobId, body, ctrl.signal);
      if (typeof this.ctx.waitUntil === "function") {
        this.ctx.waitUntil(runPromise);
      }

      const job = this.getJob(jobId);
      return jsonRes({ ok: true, ...job }, 202);
    }

    if ((pathname === "/api/project/jobs" || pathname === "/api/edge/jobs") && request.method === "GET") {
      const rawIds = String(url.searchParams.get("ids") || "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => VALID_JOB_ID_RE.test(s))
        .slice(0, 24);
      const rows = this.sql.exec("SELECT * FROM jobs ORDER BY updated_at_ms DESC LIMIT 32").toArray();
      const filterSet = rawIds.length ? new Set(rawIds) : null;
      const jobs = rows
        .map((r) => this.serializeJobRow(r))
        .filter((j) => !filterSet || filterSet.has(j.jobId));
      return jsonRes({ ok: true, jobs });
    }

    const jobGetMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})$/);
    if (jobGetMatch && request.method === "GET") {
      const job = this.getJob(jobGetMatch[1]);
      if (!job) return jsonRes({ error: "Background job not found" }, 404);
      return jsonRes({ ok: true, ...job });
    }

    const jobCancelMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})\/cancel$/);
    if (jobCancelMatch && request.method === "POST") {
      const jobId = jobCancelMatch[1];
      const job = this.getJob(jobId);
      if (!job) return jsonRes({ error: "Background job not found" }, 404);
      if (job.status === "running") {
        const nowMs = Date.now();
        this.sql.exec(
          "UPDATE jobs SET status = 'cancelled', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
          new Date(nowMs).toISOString(),
          nowMs,
          jobId
        );
        const ctrl = this.activeJobControllers.get(jobId);
        if (ctrl) {
          try { ctrl.abort(new Error("Cancelled by user")); } catch {}
        }
        this.broadcast({ type: "job_cancelled", jobId, threadId: job.threadId });
      }
      return jsonRes({ ok: true, ...this.getJob(jobId) });
    }

    if (pathname === "/internal/cron-brief" && request.method === "POST") {
      const res = await this.runCronDailyBrief();
      return jsonRes(res);
    }

    return jsonRes({ error: "Not Found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const corsHeaders = buildCorsHeaders(request, env);

    // Health endpoint (non-sensitive)
    if ((pathname === "/api/edge/health" || pathname === "/api/project/health") && request.method === "GET") {
      return jsonRes(
        {
          ok: true,
          worker: "ai-kb-workspace",
          authRequired: true,
          vaultConfigured: Boolean(env.B2_VAULT || env.B2_VAULT_URL || env.__FETCH_VAULT),
          geminiConfigured: collectGeminiKeys(env).length > 0,
          defaultModel: DEFAULT_PRIMARY_TEXT_MODEL,
        },
        200,
        corsHeaders
      );
    }

    // Public read-only share route (/s/<token>)
    const sharePageMatch = pathname.match(/^\/s\/([a-zA-Z0-9_-]{8,64})$/);
    if (sharePageMatch && (request.method === "GET" || request.method === "HEAD")) {
      const token = sharePageMatch[1];
      const resp = await callB2Vault(env, `shares/${token}.json`, { method: "GET" });
      if (!resp || resp.status === 404) {
        return new Response("Shared snapshot not found or expired.", { status: 404 });
      }
      if (!resp.ok) {
        return new Response("Unable to load shared snapshot.", { status: 502 });
      }
      const snapshot = await resp.json().catch(() => null);
      if (!snapshot) return new Response("Invalid share snapshot.", { status: 502 });

      if (url.searchParams.get("format") === "json") {
        return new Response(JSON.stringify(snapshot), {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }
      return new Response(renderShareHtml(snapshot), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'; form-action 'none'",
        },
      });
    }

    // Edge API & durable background jobs routes
    const isEdgeApi = pathname.startsWith("/api/edge/") || pathname.startsWith("/api/project/jobs");
    if (isEdgeApi) {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      // WebSocket upgrade authenticates via ephemeral single-use ticket inside WorkspaceDO
      if (pathname !== "/api/edge/ws") {
        const auth = await verifyWorkspaceAuth(request, env);
        if (!auth.ok) {
          if (auth.reason === "missing_secret") {
            return jsonRes({ error: "WORKSPACE_AUTH_SECRET is not configured on Worker 1" }, 503, corsHeaders);
          }
          return jsonRes({ error: "Unauthorized workspace access" }, 401, corsHeaders);
        }
      }

      if (!env.WORKSPACE_DO) {
        return jsonRes({ error: "WORKSPACE_DO binding is not configured" }, 500, corsHeaders);
      }

      const id = env.WORKSPACE_DO.idFromName(String(env.WORKSPACE_ID || "default-workspace"));
      const stub = env.WORKSPACE_DO.get(id);
      const doResp = await stub.fetch(request);

      if (doResp.status === 101) return doResp;

      const outHeaders = new Headers(doResp.headers);
      for (const [k, v] of Object.entries(corsHeaders)) outHeaders.set(k, v);
      return new Response(doResp.body, {
        status: doResp.status,
        statusText: doResp.statusText,
        headers: outHeaders,
      });
    }

    // Static site passthrough (Workers Static Assets or GitHub Pages proxy)
    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    const pagesOrigin = String(env.PAGES_ORIGIN || DEFAULT_PAGES_ORIGIN).replace(/\/+$/, "");
    if (pagesOrigin && (request.method === "GET" || request.method === "HEAD")) {
      const targetUrl = `${pagesOrigin}${pathname === "/" ? "/index.html" : pathname}${url.search}`;
      const fetcher = typeof env.__FETCH_PAGES === "function" ? env.__FETCH_PAGES : fetch;
      return fetcher(targetUrl, { method: request.method });
    }

    return jsonRes({ ok: true, worker: "ai-kb-workspace", message: "Edge workspace relay ready" }, 200);
  },

  async scheduled(_controller, env, ctx) {
    if (!env.WORKSPACE_DO) return;
    const id = env.WORKSPACE_DO.idFromName(String(env.WORKSPACE_ID || "default-workspace"));
    const stub = env.WORKSPACE_DO.get(id);
    const run = stub.fetch(
      new Request("https://workspace.internal/internal/cron-brief", { method: "POST" })
    );
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(run);
    } else {
      await run;
    }
  },
};
