/**
 * Low-maintenance dual-runtime storage & backend adapter for /code/.
 * - Default mode: Browser Workspace (IndexedDB + localStorage fallback) — works
 *   with zero backend maintenance on Cloudflare Workers Static Assets.
 * - Optional Cloudflare Edge sync: reuses existing Worker 1 endpoints
 *   (/api/edge/state, /api/edge/jobs, /api/edge/vault/notes) when signed in.
 * - Optional Node Worktree mode: connects to /api/coding/* on local server.js
 *   or any user-configured backend URL.
 */

import { buildStarterTemplates, normalizePath } from "./workspace-core.mjs";

const IDB_NAME = "aikb_code_ide_v1";
const IDB_STORE = "workspaces";
const PREFS_KEY = "aikb_code_ide_prefs_v1";
const FALLBACK_KEY = "aikb_code_ide_ws_fallback_v1";
const SHARED_EDGE_TOKEN_KEY = "ai_kb_edge_workspace_token_v1";
const SHARED_EDGE_URL_KEY = "ai_kb_edge_worker_url_v1";

function safeGet(key, fallback = "") {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function loadIdePrefs() {
  const defaults = {
    mode: "browser", // "browser" | "node"
    activeWorkspaceId: "ws-cloudflare-worker",
    edgeBaseUrl: safeGet(SHARED_EDGE_URL_KEY, ""),
    edgeToken: safeGet(SHARED_EDGE_TOKEN_KEY, ""),
    nodeBackendUrl: "",
    activeNodeSessionId: "",
    githubToken: "",
    permissionMode: "ask", // "plan" | "ask" | "auto"
    layoutMode: "split", // "agent" | "split" | "editor"
  };
  try {
    const parsed = JSON.parse(safeGet(PREFS_KEY, "{}"));
    return {
      ...defaults,
      ...parsed,
      edgeToken: parsed.edgeToken || defaults.edgeToken,
      edgeBaseUrl: parsed.edgeBaseUrl || defaults.edgeBaseUrl,
    };
  } catch {
    return defaults;
  }
}

export function saveIdePrefs(patch = {}) {
  const next = { ...loadIdePrefs(), ...patch };
  safeSet(PREFS_KEY, JSON.stringify(next));
  if (patch.edgeToken !== undefined) safeSet(SHARED_EDGE_TOKEN_KEY, String(patch.edgeToken || ""));
  if (patch.edgeBaseUrl !== undefined) safeSet(SHARED_EDGE_URL_KEY, String(patch.edgeBaseUrl || ""));
  return next;
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

export function createWorkspaceFromTemplate(templateId = "cloudflare-worker", customName = "") {
  const templates = buildStarterTemplates();
  const tpl = templates.find((t) => t.id === templateId) || templates[0];
  const now = new Date().toISOString();
  const files = { ...tpl.files };
  return {
    id: `ws-${tpl.id}`,
    name: customName || tpl.name,
    templateId: tpl.id,
    files,
    baselineFiles: { ...files },
    openTabs: [tpl.defaultOpen].filter((p) => p in files),
    activeFile: tpl.defaultOpen in files ? tpl.defaultOpen : Object.keys(files)[0] || "",
    checkpoints: [
      {
        id: `chk-${Date.now()}`,
        message: `Initial ${tpl.name} snapshot`,
        createdAt: now,
        files: { ...files },
      },
    ],
    connectors: {
      architecture: { slotId: "architecture", provider: "github", label: "RFCs & Design Docs Repo", repoSlug: "", targetBranch: "main", apiBaseUrl: "https://api.github.com", ciWorkflow: "", projectKey: "", enabled: true, connected: false, hasToken: false, maskedToken: "", updatedAt: "" },
      code: { slotId: "code", provider: "github", label: "Primary Source Repo & PRs", repoSlug: "", targetBranch: "main", apiBaseUrl: "https://api.github.com", ciWorkflow: "", projectKey: "", enabled: true, connected: false, hasToken: false, maskedToken: "", updatedAt: "" },
      ops: { slotId: "ops", provider: "ci", label: "CI/CD Pipeline & Incidents", repoSlug: "", targetBranch: "main", apiBaseUrl: "https://api.github.com", ciWorkflow: "", projectKey: "", enabled: true, connected: false, hasToken: false, maskedToken: "", updatedAt: "" },
    },
    updatedAt: now,
  };
}

export async function loadBrowserWorkspace(workspaceId = "ws-cloudflare-worker") {
  try {
    const db = await openIdb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(workspaceId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (record && record.files && typeof record.files === "object") return record;
  } catch {}

  try {
    const all = JSON.parse(safeGet(FALLBACK_KEY, "{}"));
    if (all[workspaceId]?.files) return all[workspaceId];
  } catch {}

  const tplId = workspaceId.startsWith("ws-") ? workspaceId.slice(3) : "cloudflare-worker";
  const fresh = createWorkspaceFromTemplate(tplId);
  fresh.id = workspaceId;
  await saveBrowserWorkspace(fresh);
  return fresh;
}

export async function saveBrowserWorkspace(ws) {
  if (!ws || !ws.id) return false;
  const payload = { ...ws, updatedAt: new Date().toISOString() };
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(payload);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    try {
      const all = JSON.parse(safeGet(FALLBACK_KEY, "{}"));
      all[payload.id] = payload;
      safeSet(FALLBACK_KEY, JSON.stringify(all));
      return true;
    } catch {
      return false;
    }
  }
}

export function resolveApiUrl(apiPath, baseOverride = "") {
  const clean = String(apiPath || "").startsWith("/") ? apiPath : `/${apiPath}`;
  const base = String(baseOverride || "").trim().replace(/\/+$/, "");
  if (base) return `${base}${clean}`;
  return clean;
}

export function buildAuthHeaders(token = "", extra = {}) {
  const headers = { ...extra, "X-Domain-Pack-Id": "software-engineering" };
  const t = String(token || "").trim();
  if (t) headers.Authorization = `Bearer ${t}`;
  return headers;
}

export async function probeNodeCodingBackend(baseUrl = "", token = "") {
  try {
    const resp = await fetch(resolveApiUrl("/api/coding/sessions", baseUrl), {
      headers: buildAuthHeaders(token),
    });
    if (!resp.ok) return { available: false, sessions: [], status: resp.status };
    const data = await resp.json().catch(() => null);
    if (!data || !Array.isArray(data.sessions)) return { available: false, sessions: [], status: resp.status };
    return { available: true, sessions: data.sessions, status: 200 };
  } catch {
    return { available: false, sessions: [], status: 0 };
  }
}

const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|woff2?|ttf|otf|eot|mp3|wav|ogg|m4a|mp4|webm|mov|zip|tar|gz|tgz|bz2|7z|rar|pdf|bin|exe|dll|so|dylib|wasm|pyc|class|jar|sqlite3?|db|parquet)$/i;
const SKIP_DIR_RE = /(?:^|\/)(?:node_modules|\.git|dist|build|\.next|\.nuxt|\.svelte-kit|\.cache|\.playwright-cli|coverage|__pycache__|\.venv|venv|vendor)\//i;

function normalizePrefix(raw = "") {
  return String(raw || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
}

export async function importPublicGithubRepo(repoSlug, branch = "main", token = "", maxFilesOrOpts = 500) {
  const opts = typeof maxFilesOrOpts === "number" ? { maxFiles: maxFilesOrOpts } : (maxFilesOrOpts || {});
  const maxFiles = opts.maxFiles === 0 ? 5000 : Math.max(1, Math.min(5000, Number(opts.maxFiles) || 500));
  const maxFileBytes = Math.max(10000, Number(opts.maxFileBytes) || 512000);
  const pathPrefix = normalizePrefix(opts.pathPrefix || "");
  const includeLockfiles = Boolean(opts.includeLockfiles);
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  const signal = opts.signal || undefined;
  const concurrency = Math.max(1, Math.min(16, Number(opts.concurrency) || 10));

  const cleanSlug = String(repoSlug || "")
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(cleanSlug)) {
    throw new Error("Enter a valid GitHub repo in owner/repo format.");
  }

  const headers = { Accept: "application/vnd.github+json" };
  const cleanToken = String(token || "").trim();
  if (cleanToken) headers.Authorization = `Bearer ${cleanToken}`;

  // Resolve default branch if user left branch blank or auto
  let targetBranch = String(branch || "").trim();
  if (!targetBranch || targetBranch === "auto") {
    const repoResp = await fetch(`https://api.github.com/repos/${cleanSlug}`, { headers, signal });
    if (!repoResp.ok) {
      throw new Error(formatGithubError(repoResp.status, Boolean(cleanToken)));
    }
    const repoMeta = await repoResp.json();
    targetBranch = repoMeta.default_branch || "main";
  }

  let treeResp = await fetch(
    `https://api.github.com/repos/${cleanSlug}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`,
    { headers, signal }
  );
  // Fallback from main -> master if branch wasn't explicitly resolved
  if (!treeResp.ok && treeResp.status === 404 && targetBranch === "main") {
    const repoResp = await fetch(`https://api.github.com/repos/${cleanSlug}`, { headers, signal });
    if (repoResp.ok) {
      const meta = await repoResp.json();
      if (meta.default_branch && meta.default_branch !== "main") {
        targetBranch = meta.default_branch;
        treeResp = await fetch(
          `https://api.github.com/repos/${cleanSlug}/git/trees/${encodeURIComponent(targetBranch)}?recursive=1`,
          { headers, signal }
        );
      }
    }
  }
  if (!treeResp.ok) {
    throw new Error(formatGithubError(treeResp.status, Boolean(cleanToken)));
  }

  const treeData = await treeResp.json();
  const rawTree = Array.isArray(treeData.tree) ? treeData.tree : [];
  let skippedBinary = 0;
  let skippedLarge = 0;
  const candidates = [];

  for (const entry of rawTree) {
    if (entry.type !== "blob") continue;
    const p = normalizePath(entry.path);
    if (!p) continue;
    if (pathPrefix && !(p === pathPrefix || p.startsWith(`${pathPrefix}/`))) continue;
    if (SKIP_DIR_RE.test(p)) continue;
    if (!includeLockfiles && /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock)$/i.test(p)) continue;
    if (BINARY_EXT_RE.test(p)) {
      skippedBinary++;
      continue;
    }
    if ((Number(entry.size) || 0) > maxFileBytes) {
      skippedLarge++;
      continue;
    }
    candidates.push(p);
  }

  const totalAvailable = candidates.length;
  const selected = candidates.slice(0, maxFiles);
  if (!selected.length) {
    throw new Error(pathPrefix ? `No readable text files found under "${pathPrefix}".` : "No readable text files found in repository.");
  }

  const files = {};
  let done = 0;
  let failed = 0;
  let cursor = 0;

  onProgress?.({ phase: "fetch", done: 0, total: selected.length, totalAvailable, currentPath: "" });

  const worker = async () => {
    while (cursor < selected.length) {
      if (signal?.aborted) throw new Error("Import cancelled.");
      const p = selected[cursor++];
      const encodedPath = p.split("/").map(encodeURIComponent).join("/");
      const rawUrl = `https://raw.githubusercontent.com/${cleanSlug}/${encodeURIComponent(targetBranch)}/${encodedPath}`;
      try {
        const fetchInit = cleanToken
          ? { headers: { Authorization: `Bearer ${cleanToken}` }, signal }
          : { signal };
        let r = await fetch(rawUrl, fetchInit);
        if (!r.ok && r.status >= 500) {
          r = await fetch(rawUrl, fetchInit);
        }
        if (r.ok) {
          files[p] = await r.text();
        } else {
          failed++;
        }
      } catch (err) {
        if (signal?.aborted) throw new Error("Import cancelled.");
        failed++;
      }
      done++;
      if (done % 5 === 0 || done === selected.length) {
        onProgress?.({ phase: "fetch", done, total: selected.length, totalAvailable, currentPath: p, failed });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, () => worker()));

  const count = Object.keys(files).length;
  if (!count) {
    throw new Error("Could not download repository files. Check network access, CORS, or token permissions.");
  }

  return {
    repoSlug: cleanSlug,
    branch: targetBranch,
    files,
    count,
    totalAvailable,
    truncatedByLimit: totalAvailable > selected.length,
    truncatedByGithub: Boolean(treeData.truncated),
    skippedBinary,
    skippedLarge,
    failed,
  };
}

function formatGithubError(status, hasToken) {
  if (status === 403 || status === 429) {
    return hasToken
      ? `GitHub rate limit or access denied (${status}). Verify token repo permissions.`
      : `GitHub API rate limit reached (${status}). Add a GitHub token in Settings for 5,000 req/hr.`;
  }
  if (status === 404) {
    return hasToken
      ? "Repository or branch not found (404)."
      : "Repository or branch not found (404). Private repos require a GitHub token.";
  }
  return `GitHub API error (${status}). Check repository name and branch.`;
}

export async function exportWorkspaceJson(ws) {
  const bundle = {
    format: "aikb-code-workspace-v1",
    name: ws.name,
    templateId: ws.templateId,
    exportedAt: new Date().toISOString(),
    files: ws.files,
    checkpoints: (ws.checkpoints || []).slice(-10),
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${String(ws.name || "workspace").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importLocalFilesToMap(fileList, opts = {}) {
  const maxFiles = Math.max(1, Math.min(5000, Number(opts.maxFiles) || 2000));
  const maxFileBytes = Math.max(10000, Number(opts.maxFileBytes) || 512000);
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  const files = {};
  const arr = Array.from(fileList || []).filter((f) => {
    const rawPath = f.webkitRelativePath || f.name;
    return !SKIP_DIR_RE.test(rawPath) && !BINARY_EXT_RE.test(rawPath) && f.size <= maxFileBytes;
  }).slice(0, maxFiles);

  let done = 0;
  for (const f of arr) {
    const rawPath = f.webkitRelativePath || f.name;
    const parts = rawPath.split("/");
    const trimmed = parts.length > 1 ? parts.slice(1).join("/") : parts[0];
    const p = normalizePath(trimmed);
    if (!p) continue;
    files[p] = await f.text();
    done++;
    if (done % 10 === 0 || done === arr.length) {
      onProgress?.({ done, total: arr.length, currentPath: p });
    }
  }
  return files;
}

export async function openDirectoryPickerFiles(opts = {}) {
  if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") {
    throw new Error("Directory picker is not supported in this browser; use Import Files instead.");
  }
  const maxFiles = Math.max(1, Math.min(5000, Number(opts.maxFiles) || 2000));
  const maxFileBytes = Math.max(10000, Number(opts.maxFileBytes) || 512000);
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
  const files = {};
  const skip = new Set(["node_modules", ".git", "dist", "build", ".next", ".nuxt", ".cache", ".playwright-cli", "coverage", "__pycache__", ".venv", "venv"]);
  let count = 0;

  async function walk(handle, prefix = "") {
    if (count >= maxFiles) return;
    for await (const [name, entry] of handle.entries()) {
      if (count >= maxFiles) break;
      if (skip.has(name)) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === "directory") {
        await walk(entry, rel);
      } else if (entry.kind === "file") {
        const f = await entry.getFile();
        if (f.size > maxFileBytes) continue;
        if (BINARY_EXT_RE.test(name)) continue;
        const norm = normalizePath(rel);
        if (!norm) continue;
        files[norm] = await f.text();
        count++;
        if (count % 10 === 0) onProgress?.({ done: count, currentPath: norm });
      }
    }
  }

  await walk(dirHandle, "");
  return { name: dirHandle.name, files, dirHandle, count };
}

export async function sendAiCodePrompt({ prompt, contextText, edgeBaseUrl, edgeToken, nodeBackendUrl }) {
  const base = nodeBackendUrl || edgeBaseUrl || "";
  const headers = buildAuthHeaders(edgeToken, { "Content-Type": "application/json" });
  const messages = [
    {
      role: "user",
      content: `${contextText ? `${contextText}\n\n` : ""}${prompt}`,
    },
  ];

  // Try synchronous /api/project/chat first (Express backend), then Cloudflare Worker /api/edge/jobs
  const chatResp = await fetch(resolveApiUrl("/api/project/chat", base), {
    method: "POST",
    headers,
    body: JSON.stringify({
      messages,
      domainPackId: "software-engineering",
      mode: "code",
    }),
  }).catch(() => null);

  if (chatResp && chatResp.ok) {
    const data = await chatResp.json().catch(() => ({}));
    const text = data?.reply || data?.text || data?.message?.content || data?.content || "";
    if (text) return { ok: true, text, source: "project-chat" };
  }

  const jobResp = await fetch(resolveApiUrl("/api/edge/jobs", edgeBaseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      kind: "chat",
      messages,
      domainPackId: "software-engineering",
      threadId: "code-ide-assistant",
    }),
  }).catch(() => null);

  if (!jobResp) {
    throw new Error("Could not reach AI endpoint. Check Edge Worker URL and Workspace Token in Connectors.");
  }
  if (!jobResp.ok) {
    const err = await jobResp.json().catch(() => ({}));
    throw new Error(err?.error || `AI request failed (${jobResp.status}). Sign in via Connectors.`);
  }

  const created = await jobResp.json().catch(() => ({}));
  const jobId = created?.id || created?.jobId;
  if (!jobId) {
    const immediate = created?.reply || created?.result?.text || created?.text || "";
    if (immediate) return { ok: true, text: immediate, source: "edge-job" };
    throw new Error("AI job accepted without an ID.");
  }

  // Poll up to 45s for background Worker 1 job completion
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const pollResp = await fetch(resolveApiUrl(`/api/edge/jobs?ids=${encodeURIComponent(jobId)}`, edgeBaseUrl), {
      headers: buildAuthHeaders(edgeToken),
    });
    if (!pollResp.ok) continue;
    const pollData = await pollResp.json().catch(() => ({}));
    const job = Array.isArray(pollData?.jobs) ? pollData.jobs[0] : pollData?.job || pollData;
    const status = String(job?.status || "").toLowerCase();
    if (status === "completed" || status === "done" || status === "succeeded") {
      const text = job?.outputText || job?.result?.text || job?.reply || job?.output || "";
      return { ok: true, text: text || "Completed with empty response.", source: "edge-job" };
    }
    if (status === "failed" || status === "error") {
      throw new Error(job?.error || "Edge AI job failed.");
    }
  }
  throw new Error("Edge AI job timed out waiting for completion.");
}

export async function sendAgentTurn({
  systemPrompt = "",
  messages = [],
  edgeBaseUrl = "",
  edgeToken = "",
  nodeBackendUrl = "",
  signal = undefined,
} = {}) {
  const base = nodeBackendUrl || edgeBaseUrl || "";
  const headers = buildAuthHeaders(edgeToken, { "Content-Type": "application/json" });
  const payloadMessages = [];
  if (systemPrompt) {
    payloadMessages.push({ role: "system", content: systemPrompt });
  }
  for (const m of messages) {
    if (!m || !m.content) continue;
    payloadMessages.push({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content),
    });
  }

  // Try synchronous /api/project/chat first (Express backend), then Cloudflare Worker /api/edge/jobs
  const chatResp = await fetch(resolveApiUrl("/api/project/chat", base), {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      messages: payloadMessages,
      domainPackId: "software-engineering",
      mode: "code",
    }),
  }).catch((err) => {
    if (signal?.aborted) throw new Error("Cancelled.");
    return null;
  });

  if (chatResp && chatResp.ok) {
    const data = await chatResp.json().catch(() => ({}));
    const text = data?.reply || data?.text || data?.message?.content || data?.content || "";
    if (text) return { ok: true, text, source: "project-chat" };
  }

  const jobResp = await fetch(resolveApiUrl("/api/edge/jobs", edgeBaseUrl), {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      kind: "chat",
      messages: payloadMessages,
      domainPackId: "software-engineering",
      threadId: "code-ide-agent",
    }),
  }).catch((err) => {
    if (signal?.aborted) throw new Error("Cancelled.");
    return null;
  });

  if (!jobResp) {
    throw new Error("Could not reach AI endpoint. Check Edge Worker URL and Workspace Token in Connectors.");
  }
  if (!jobResp.ok) {
    const err = await jobResp.json().catch(() => ({}));
    throw new Error(err?.error || `AI request failed (${jobResp.status}). Sign in via Connectors.`);
  }

  const created = await jobResp.json().catch(() => ({}));
  const jobId = created?.id || created?.jobId;
  if (!jobId) {
    const immediate = created?.reply || created?.result?.text || created?.text || "";
    if (immediate) return { ok: true, text: immediate, source: "edge-job" };
    throw new Error("AI job accepted without an ID.");
  }

  for (let i = 0; i < 30; i++) {
    if (signal?.aborted) throw new Error("Cancelled.");
    await new Promise((r) => setTimeout(r, 1500));
    if (signal?.aborted) throw new Error("Cancelled.");
    const pollResp = await fetch(resolveApiUrl(`/api/edge/jobs?ids=${encodeURIComponent(jobId)}`, edgeBaseUrl), {
      headers: buildAuthHeaders(edgeToken),
      signal,
    });
    if (!pollResp.ok) continue;
    const pollData = await pollResp.json().catch(() => ({}));
    const job = Array.isArray(pollData?.jobs) ? pollData.jobs[0] : pollData?.job || pollData;
    const status = String(job?.status || "").toLowerCase();
    if (status === "completed" || status === "done" || status === "succeeded") {
      const text = job?.outputText || job?.result?.text || job?.reply || job?.output || "";
      return { ok: true, text: text || "Completed with empty response.", source: "edge-job" };
    }
    if (status === "failed" || status === "error") {
      throw new Error(job?.error || "Edge AI job failed.");
    }
  }
  throw new Error("Edge AI job timed out waiting for completion.");
}

export async function nodeCodingRequest(baseUrl, token, path, init = {}) {
  const resp = await fetch(resolveApiUrl(path, baseUrl), {
    ...init,
    headers: buildAuthHeaders(token, {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Backend request failed (${resp.status})`);
  }
  return data;
}
