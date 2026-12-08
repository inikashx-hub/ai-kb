// Pure Claude-Projects-inspired tutor helpers: context packing, artifact parsing,
// safe markdown rendering, [TRACK] extraction, parallel thread orchestration,
// shared cross-thread memory, and conversation turn branching.
// Zero-dependency ES module usable in both Node.js tests and browser UI.

import { escapeHtml, formatStudyRichText, stripHtmlComments } from "./studio-core.mjs";

export const DEFAULT_MENTOR_FALLBACK = `# Banking Exam Mentor Profile (SBI PO 2027)
1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.
2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end:
   [TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill>]
3. Keep formulas, approximation tricks, and puzzle conditions crisp with explicit citations ([S1], [S2], ...) to loaded study sources.`;

export const THREAD_STATUS_ORDER = ["running", "ready_review", "waiting", "idle", "resolved"];

export const THREAD_STATUS_META = {
  running: { label: "Running", shortLabel: "Running", tagClass: "accent" },
  ready_review: { label: "Ready for Review", shortLabel: "Review", tagClass: "hit" },
  waiting: { label: "Waiting on You", shortLabel: "Waiting", tagClass: "warn" },
  idle: { label: "Idle", shortLabel: "Idle", tagClass: "" },
  resolved: { label: "Resolved", shortLabel: "Resolved", tagClass: "hit" },
};

let localUidSeq = 0;
export function makeThreadUid(prefix = "id") {
  localUidSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${localUidSeq.toString(36)}`;
}

export function cleanMentorProfileInstructions(rawMd) {
  let txt = String(rawMd || "").replace(/\r\n/g, "\n").trim();
  txt = txt.replace(/^markdown\s*\n+/i, "");
  txt = stripHtmlComments(txt).trim();
  return txt || DEFAULT_MENTOR_FALLBACK;
}

export function assembleProjectContext(sources, opts = {}) {
  const maxChars = Math.max(2000, Number(opts.maxChars || 48000));
  const pinnedSet = new Set(opts.pinnedIds || []);
  const list = Array.isArray(sources) ? sources : [];

  const deduped = [];
  const seen = new Set();
  for (const src of list) {
    if (!src || !String(src.text || "").trim()) continue;
    const key = String(src.id || src.url || src.title || deduped.length);
    if (seen.has(key)) continue;
    seen.add(key);
    const isPinned = Boolean(src.pinned) || pinnedSet.has(src.id) || pinnedSet.has(src.url);
    deduped.push({
      id: String(src.id || key),
      title: String(src.title || "Study Source").trim(),
      category: String(src.category || "KB").trim(),
      url: String(src.url || "").trim(),
      relPath: String(src.relPath || "").trim(),
      pinned: isPinned,
      score: Number(src.score || 0),
      text: String(src.text).replace(/\r\n/g, "\n").trim(),
    });
  }

  deduped.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.score - a.score;
  });

  const includedSources = [];
  let usedChars = 0;
  let droppedCount = 0;

  for (const src of deduped) {
    const remaining = maxChars - usedChars;
    if (remaining < 240) {
      droppedCount += 1;
      continue;
    }
    const perDocCap = src.pinned ? Math.min(remaining, 14000) : Math.min(remaining, 9000);
    let excerpt = src.text;
    let truncated = false;
    if (excerpt.length > perDocCap) {
      excerpt = excerpt.slice(0, Math.max(180, perDocCap - 24)).trimEnd() + "\n...[truncated]";
      truncated = true;
    }
    const citeKey = `S${includedSources.length + 1}`;
    usedChars += excerpt.length;
    includedSources.push({
      citeKey,
      id: src.id,
      title: src.title,
      category: src.category,
      url: src.url,
      relPath: src.relPath,
      pinned: src.pinned,
      chars: excerpt.length,
      truncated,
      text: excerpt,
    });
  }

  return {
    includedSources,
    totalChars: usedChars,
    estTokens: Math.ceil(usedChars / 4),
    droppedCount,
    maxChars,
  };
}

function parseTagAttrs(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(String(attrStr || ""))) !== null) {
    attrs[m[1].toLowerCase()] = (m[2] ?? m[3] ?? "").trim();
  }
  return attrs;
}

function normalizeArtifactType(rawType, content) {
  const t = String(rawType || "").toLowerCase();
  if (t === "html" || t === "svg" || t === "quiz" || t === "table" || t === "markdown") {
    return t;
  }
  const trimmed = String(content || "").trim();
  if (/^(?:<!doctype html|<html|<svg)/i.test(trimmed)) return "html";
  if (trimmed.includes("|---")) return "table";
  return "markdown";
}

export function parseArtifactsFromResponse(rawMarkdown, idPrefix = "art") {
  const raw = String(rawMarkdown || "").replace(/\r\n/g, "\n");
  const artifacts = [];
  let seq = 0;

  // 1. Parse closed <kb-artifact ...>...</kb-artifact> or <artifact ...>...</artifact>
  const closedRe = /<(kb-artifact|artifact)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let cleanText = raw.replace(closedRe, (_full, _tag, attrStr, body) => {
    const attrs = parseTagAttrs(attrStr);
    const content = String(body || "").trim();
    if (!content) return "";
    seq += 1;
    const id = `${idPrefix}-${seq}`;
    const title = attrs.title || `Study Artifact ${seq}`;
    const type = normalizeArtifactType(attrs.type, content);
    artifacts.push({ id, title, type, content });
    return `\n\n[[ARTIFACT:${id}|${title}|${type}]]\n\n`;
  });

  // 2. Parse explicit ```artifact fenced blocks if no XML tags already captured that region
  const fencedRe = /```artifact(?:\s+([^\n]*))?\n([\s\S]*?)```/gi;
  cleanText = cleanText.replace(fencedRe, (_full, header, body) => {
    const content = String(body || "").trim();
    if (!content) return "";
    seq += 1;
    const attrs = parseTagAttrs(header || "");
    const title = attrs.title || (header && !header.includes("=") ? header.trim() : `Study Artifact ${seq}`);
    const type = normalizeArtifactType(attrs.type, content);
    const id = `${idPrefix}-${seq}`;
    artifacts.push({ id, title, type, content });
    return `\n\n[[ARTIFACT:${id}|${title}|${type}]]\n\n`;
  });

  // 3. Detect unclosed streaming artifact tag at end of partial stream
  let pendingArtifact = null;
  const openMatch = cleanText.match(/<(kb-artifact|artifact)\b([^>]*)>([\s\S]*)$/i);
  if (openMatch) {
    const attrs = parseTagAttrs(openMatch[2]);
    pendingArtifact = {
      title: attrs.title || "Generating Artifact",
      type: normalizeArtifactType(attrs.type, openMatch[3]),
      chars: openMatch[3].length,
    };
    cleanText = cleanText.slice(0, openMatch.index).trimEnd();
  }

  cleanText = cleanText.replace(/\n{3,}/g, "\n\n").trim();
  return { cleanText, artifacts, pendingArtifact };
}

export function parseMemoryNotesFromResponse(rawMarkdown) {
  const raw = String(rawMarkdown || "").replace(/\r\n/g, "\n");
  const notes = [];
  const closedRe = /<kb-memory\b[^>]*>([\s\S]*?)<\/kb-memory>/gi;
  let cleanText = raw.replace(closedRe, (_full, body) => {
    const lines = String(body || "")
      .split("\n")
      .map(l => l.replace(/^[-*•]\s*/, "").trim())
      .filter(Boolean);
    notes.push(...lines);
    return "";
  });
  // Strip incomplete streaming <kb-memory> tail while streaming
  cleanText = cleanText.replace(/<kb-memory\b[^>]*>[\s\S]*$/i, "").replace(/\n{3,}/g, "\n\n").trim();
  return { cleanText, notes };
}

export function mergeProjectMemory(existingMemory, newNotes, maxChars = 6000) {
  const baseLines = String(existingMemory || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(l => l.trimEnd())
    .filter(l => l.trim().length > 0);

  const seenNorm = new Set(
    baseLines.map(l => l.replace(/^[-*•]\s*/, "").trim().toLowerCase())
  );

  const additions = Array.isArray(newNotes) ? newNotes : [newNotes];
  for (const rawNote of additions) {
    const clean = String(rawNote || "").replace(/^[-*•]\s*/, "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 4) continue;
    const norm = clean.toLowerCase();
    if (seenNorm.has(norm)) continue;
    seenNorm.add(norm);
    baseLines.push(`- ${clean}`);
  }

  let joined = baseLines.join("\n");
  while (joined.length > maxChars && baseLines.length > 1) {
    baseLines.shift();
    joined = baseLines.join("\n");
  }
  return joined.slice(0, maxChars);
}

export function extractTrackTags(text) {
  const raw = String(text || "");
  const matches = raw.match(/\[TRACK\s*\|[^\]\n]+\]/gi) || [];
  const seen = new Set();
  const out = [];
  for (const m of matches) {
    const clean = m.replace(/\s+/g, " ").trim();
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function parseTrackTagFields(tag) {
  const inner = String(tag || "").replace(/^\[TRACK\s*\|/i, "").replace(/\]$/, "");
  const fields = { subject: "General", topic: "General", platform: "Tutor", error: "Review", action: "" };
  for (const part of inner.split("|")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k in fields && v) fields[k] = v;
  }
  return fields;
}

function renderInlineWithExtras(rawLine, citeMap, artifactMap) {
  // Replace inline artifact markers first before markdown escaping
  const markerSlots = [];
  let line = String(rawLine || "");

  line = line.replace(/\[\[ARTIFACT:([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\]/g, (_m, id, title, type) => {
    const idx = markerSlots.length;
    const safeId = escapeHtml(id);
    const safeTitle = escapeHtml(title);
    const safeType = escapeHtml(type.toUpperCase());
    markerSlots.push(
      `<button type="button" class="artifact-inline-card" data-artifact-id="${safeId}">` +
      `<span class="artifact-inline-kicker">${safeType} ARTIFACT</span>` +
      `<span class="artifact-inline-title">${safeTitle}</span>` +
      `<span class="artifact-inline-cta">Open in Workspace →</span>` +
      `</button>`
    );
    return `\u0001SLOT${idx}\u0001`;
  });

  // Replace [S1], [S2, S3] citation markers with clickable source badges
  line = line.replace(/\[(S\d+(?:\s*,\s*S\d+)*)\]/g, (_m, group) => {
    const keys = group.split(/\s*,\s*/);
    const chips = keys.map(k => {
      const info = citeMap.get(k);
      const titleAttr = info ? ` title="${escapeHtml(info.title)}"` : "";
      return `<button type="button" class="cite-chip" data-cite="${escapeHtml(k)}"${titleAttr}>[${escapeHtml(k)}]</button>`;
    });
    const idx = markerSlots.length;
    markerSlots.push(chips.join(" "));
    return `\u0001SLOT${idx}\u0001`;
  });

  let html = formatStudyRichText(line);
  html = html.replace(/\u0001SLOT(\d+)\u0001/g, (_m, i) => markerSlots[Number(i)] || "");
  return html;
}

function isTableSeparatorLine(line) {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*(?::?-{2,}:?\s*\|?)?\s*$/.test(line);
}

function splitTableCells(line) {
  return String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(c => c.trim());
}

export function renderMarkdownSafe(mdText, citations = [], artifacts = []) {
  const raw = String(mdText || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return "";

  const citeMap = new Map();
  for (const c of citations || []) {
    if (c && c.citeKey) citeMap.set(c.citeKey, c);
  }
  const artifactMap = new Map();
  for (const a of artifacts || []) {
    if (a && a.id) artifactMap.set(a.id, a);
  }

  const lines = raw.split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(
        `<pre class="md-pre">${lang ? `<span class="md-lang">${escapeHtml(lang)}</span>` : ""}<code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
      );
      continue;
    }

    // Standalone artifact marker
    if (/^\[\[ARTIFACT:[^\]]+\]\]$/.test(trimmed)) {
      out.push(`<div class="md-artifact-wrap">${renderInlineWithExtras(trimmed, citeMap, artifactMap)}</div>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      out.push(`<hr class="md-hr" />`);
      i += 1;
      continue;
    }

    // Markdown Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        rows.push(splitTableCells(lines[i]));
        i += 1;
      }
      const thHtml = headers.map(h => `<th>${renderInlineWithExtras(h, citeMap, artifactMap)}</th>`).join("");
      const bodyHtml = rows
        .map(r => `<tr>${headers.map((_h, idx) => `<td>${renderInlineWithExtras(r[idx] || "", citeMap, artifactMap)}</td>`).join("")}</tr>`)
        .join("");
      out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = Math.min(4, Math.max(1, hMatch[1].length));
      const tag = `h${lvl + 1 > 5 ? 5 : lvl + 1}`;
      out.push(`<${tag} class="md-h md-h${lvl}">${renderInlineWithExtras(hMatch[2], citeMap, artifactMap)}</${tag}>`);
      i += 1;
      continue;
    }

    // [TRACK | ...] callout line
    if (/^\[TRACK\s*\|/i.test(trimmed)) {
      out.push(`<div class="md-track-line"><code>${escapeHtml(trimmed)}</code></div>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const bqLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        bqLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote class="md-quote">${bqLines.map(l => renderInlineWithExtras(l, citeMap, artifactMap)).join("<br>")}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      out.push(`<ul class="md-list">${items.map(it => `<li>${renderInlineWithExtras(it, citeMap, artifactMap)}</li>`).join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      out.push(`<ol class="md-list">${items.map(it => `<li>${renderInlineWithExtras(it, citeMap, artifactMap)}</li>`).join("")}</ol>`);
      continue;
    }

    // Paragraph (coalesce contiguous plain lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:#{1,4}\s+|```|>|[-*+]\s+|\d+[.)]\s+|---|\*\*\*|___|\[TRACK\s*\||\[\[ARTIFACT:)/.test(lines[i].trim()) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    if (pLines.length) {
      out.push(`<p class="md-p">${pLines.map(l => renderInlineWithExtras(l, citeMap, artifactMap)).join("<br>")}</p>`);
    } else {
      out.push(`<p class="md-p">${renderInlineWithExtras(trimmed, citeMap, artifactMap)}</p>`);
      i += 1;
    }
  }

  return out.join("\n");
}

export function buildSeedArtifacts({ masteryDocs = [], dailyBriefMd = "" } = {}) {
  const seeds = [];
  for (const doc of masteryDocs.slice(0, 2)) {
    const clean = stripHtmlComments(doc.markdown || "").trim();
    if (!clean) continue;
    seeds.push({
      id: `seed-mastery-${doc.topic_key || seeds.length}`,
      title: `${doc.topic_label || "Topic Mastery"} — L1 Cheat-Sheet`,
      type: "markdown",
      sourceLabel: "Built-in L1 Mastery",
      createdAt: "Seed",
      content: clean,
    });
  }

  if (dailyBriefMd && dailyBriefMd.trim()) {
    const unspoiled = String(dailyBriefMd)
      .split(/^##\s+3\.\s+/m)[0]
      .trim();
    if (unspoiled) {
      seeds.push({
        id: "seed-daily-brief-sheet",
        title: "Daily Practice Brief — Unspoiled Drill Sheet",
        type: "markdown",
        sourceLabel: "Daily Brief",
        createdAt: "Seed",
        content: unspoiled,
      });
    }
  }
  return seeds;
}

export function buildGroundedPromptExport({ instructions, sources, question, projectMemory = "" }) {
  const lines = [];
  if (instructions && instructions.trim()) {
    lines.push("### PROJECT INSTRUCTIONS", instructions.trim(), "");
  }
  if (projectMemory && projectMemory.trim()) {
    lines.push("### SHARED PROJECT MEMORY", projectMemory.trim(), "");
  }
  if (Array.isArray(sources) && sources.length) {
    lines.push("### PINNED & RETRIEVED STUDY CONTEXT");
    for (const s of sources) {
      lines.push(`\n[${s.citeKey}] ${s.title}${s.url ? ` (${s.url})` : ""}`);
      lines.push(s.text);
    }
    lines.push("");
  }
  if (question && question.trim()) {
    lines.push("### QUESTION", question.trim());
  }
  return lines.join("\n");
}

export function getArtifactDownloadInfo(artifact) {
  const safeSlug = String(artifact?.title || "study-artifact")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "study-artifact";
  const isHtml = artifact?.type === "html";
  const ext = isHtml ? "html" : "md";
  const mime = isHtml ? "text/html;charset=utf-8" : "text/markdown;charset=utf-8";
  let content = String(artifact?.content || "");
  if (isHtml && !/<html/i.test(content)) {
    content = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>${escapeHtml(artifact?.title || "Artifact")}</title></head>\n<body>\n${content}\n</body>\n</html>`;
  }
  return { filename: `${safeSlug}.${ext}`, mime, content };
}

// =========================================================================
// Parallel Thread Tree, Branching, Coordinator & Slash Command Helpers
// =========================================================================

export function ensureThreadSchema(rawThread, opts = {}) {
  const th = rawThread && typeof rawThread === "object" ? rawThread : {};
  const role = th.role === "coordinator" ? "coordinator" : "worker";
  const status = THREAD_STATUS_ORDER.includes(th.status) ? th.status : "idle";
  const normalizeInterrupted = Boolean(opts.normalizeInterrupted);

  let nodes = Array.isArray(th.nodes)
    ? th.nodes.filter(n => n && n.id).map(n => ({ ...n }))
    : null;
  let activeRootId = typeof th.activeRootId === "string" ? th.activeRootId : "";

  if (!nodes) {
    nodes = [];
    const legacy = Array.isArray(th.messages) ? th.messages : [];
    let prevId = null;
    for (let i = 0; i < legacy.length; i++) {
      const m = legacy[i];
      if (!m) continue;
      const nid = String(m.id || makeThreadUid("n"));
      const node = {
        id: nid,
        parentId: prevId,
        role: m.role === "user" ? "user" : "model",
        text: String(m.text || ""),
        isStreaming: false,
        isError: Boolean(m.isError),
        fallbackPrompt: m.fallbackPrompt || "",
        sources: Array.isArray(m.sources) ? m.sources : undefined,
        activeChildId: "",
      };
      if (prevId && nodes.length) {
        nodes[nodes.length - 1].activeChildId = nid;
      } else if (i === 0) {
        activeRootId = nid;
      }
      nodes.push(node);
      prevId = nid;
    }
  } else {
    for (const n of nodes) {
      if (normalizeInterrupted && n.isStreaming) n.isStreaming = false;
      else n.isStreaming = Boolean(n.isStreaming);
    }
    if (!activeRootId) {
      const firstRoot = nodes.find(n => n.parentId === null || !n.parentId);
      activeRootId = firstRoot ? firstRoot.id : "";
    }
  }

  return {
    id: String(th.id || makeThreadUid("thread")),
    title: String(th.title || (role === "coordinator" ? "Project Coordinator" : "Study Worker")),
    role,
    status,
    parentId: String(th.parentId || ""),
    topicScope: String(th.topicScope || ""),
    unread: Boolean(th.unread),
    updatedAt: String(th.updatedAt || ""),
    nodes,
    activeRootId,
    sideMessages: Array.isArray(th.sideMessages)
      ? th.sideMessages.map(sm => ({ ...sm, isStreaming: normalizeInterrupted ? false : Boolean(sm.isStreaming) }))
      : [],
  };
}

export function ensureCoordinatorThread(rawThreads, todayStr = "", opts = {}) {
  const normalized = (Array.isArray(rawThreads) ? rawThreads : []).map(t => ensureThreadSchema(t, opts));
  let coord = normalized.find(t => t.role === "coordinator");
  if (!coord) {
    coord = ensureThreadSchema({
      id: "thread-coordinator",
      title: "Project Coordinator",
      role: "coordinator",
      status: "idle",
      updatedAt: todayStr,
      nodes: [],
    });
    normalized.unshift(coord);
  }
  return normalized;
}

export function getActiveThreadNodes(rawThread) {
  const thread = ensureThreadSchema(rawThread);
  if (!thread.nodes.length) return [];

  const byId = new Map();
  const childrenByParent = new Map();
  for (const n of thread.nodes) {
    byId.set(n.id, n);
    const pid = n.parentId || "__root__";
    if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
    childrenByParent.get(pid).push(n);
  }

  const roots = childrenByParent.get("__root__") || [];
  if (!roots.length) return [];

  let cur = byId.get(thread.activeRootId) || roots[roots.length - 1];
  const path = [];
  const guard = new Set();

  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    const pid = cur.parentId || "__root__";
    const siblings = childrenByParent.get(pid) || [cur];
    const branchIndex = Math.max(0, siblings.findIndex(s => s.id === cur.id));
    path.push({
      ...cur,
      branchIndex,
      branchCount: siblings.length,
    });

    const kids = childrenByParent.get(cur.id) || [];
    if (!kids.length) break;
    const next = (cur.activeChildId && byId.get(cur.activeChildId)) || kids[kids.length - 1];
    cur = kids.some(k => k.id === next.id) ? next : kids[kids.length - 1];
  }

  return path;
}

export function appendTurnPairToThread(rawThread, { userText, modelText = "", sources = [], isStreaming = true, isError = false, fallbackPrompt = "" }) {
  const thread = ensureThreadSchema(rawThread);
  const path = getActiveThreadNodes(thread);
  const last = path.length ? path[path.length - 1] : null;
  const parentId = last ? last.id : null;

  const userNode = {
    id: makeThreadUid("u"),
    parentId,
    role: "user",
    text: String(userText || ""),
    isStreaming: false,
    isError: false,
    activeChildId: "",
  };
  const modelNode = {
    id: makeThreadUid("m"),
    parentId: userNode.id,
    role: "model",
    text: String(modelText || ""),
    isStreaming: Boolean(isStreaming),
    isError: Boolean(isError),
    fallbackPrompt: String(fallbackPrompt || ""),
    sources: Array.isArray(sources) ? sources : undefined,
    activeChildId: "",
  };
  userNode.activeChildId = modelNode.id;

  if (last) {
    const parentNode = thread.nodes.find(n => n.id === last.id);
    if (parentNode) parentNode.activeChildId = userNode.id;
  } else {
    thread.activeRootId = userNode.id;
  }

  thread.nodes.push(userNode, modelNode);
  return { thread, userNode, modelNode };
}

export function branchFromUserNode(rawThread, targetUserNodeId, newUserText, { sources = [], modelText = "", isStreaming = true } = {}) {
  const thread = ensureThreadSchema(rawThread);
  const target = thread.nodes.find(n => n.id === targetUserNodeId && n.role === "user");
  if (!target) {
    return appendTurnPairToThread(thread, { userText: newUserText, modelText, sources, isStreaming });
  }

  const userNode = {
    id: makeThreadUid("u"),
    parentId: target.parentId || null,
    role: "user",
    text: String(newUserText || ""),
    isStreaming: false,
    isError: false,
    activeChildId: "",
  };
  const modelNode = {
    id: makeThreadUid("m"),
    parentId: userNode.id,
    role: "model",
    text: String(modelText || ""),
    isStreaming: Boolean(isStreaming),
    isError: false,
    sources: Array.isArray(sources) ? sources : undefined,
    activeChildId: "",
  };
  userNode.activeChildId = modelNode.id;

  if (!target.parentId) {
    thread.activeRootId = userNode.id;
  } else {
    const parentNode = thread.nodes.find(n => n.id === target.parentId);
    if (parentNode) parentNode.activeChildId = userNode.id;
  }

  thread.nodes.push(userNode, modelNode);
  return { thread, userNode, modelNode };
}

export function retryFromModelNode(rawThread, targetModelNodeId, { sources = [], modelText = "", isStreaming = true } = {}) {
  const thread = ensureThreadSchema(rawThread);
  const targetModel = thread.nodes.find(n => n.id === targetModelNodeId && n.role === "model");
  if (!targetModel || !targetModel.parentId) return null;
  const parentUser = thread.nodes.find(n => n.id === targetModel.parentId);
  if (!parentUser) return null;

  const modelNode = {
    id: makeThreadUid("m"),
    parentId: parentUser.id,
    role: "model",
    text: String(modelText || ""),
    isStreaming: Boolean(isStreaming),
    isError: false,
    sources: Array.isArray(sources) ? sources : targetModel.sources,
    activeChildId: "",
  };
  parentUser.activeChildId = modelNode.id;
  thread.nodes.push(modelNode);
  return { thread, userNode: parentUser, modelNode };
}

export function switchNodeBranch(rawThread, nodeId, delta) {
  const thread = ensureThreadSchema(rawThread);
  const target = thread.nodes.find(n => n.id === nodeId);
  if (!target) return thread;
  const siblings = thread.nodes.filter(n => (n.parentId || null) === (target.parentId || null));
  if (siblings.length <= 1) return thread;

  const curIdx = siblings.findIndex(s => s.id === target.id);
  const nextIdx = Math.max(0, Math.min(siblings.length - 1, curIdx + Number(delta || 0)));
  const chosen = siblings[nextIdx];
  if (!chosen) return thread;

  if (!target.parentId) {
    thread.activeRootId = chosen.id;
  } else {
    const parent = thread.nodes.find(n => n.id === target.parentId);
    if (parent) parent.activeChildId = chosen.id;
  }
  return thread;
}

export function forkThreadFromNode(rawThread, upToNodeId = "", newTitle = "", todayStr = "") {
  const source = ensureThreadSchema(rawThread);
  const activePath = getActiveThreadNodes(source);
  const stopIdx = upToNodeId ? activePath.findIndex(n => n.id === upToNodeId) : activePath.length - 1;
  const slice = stopIdx >= 0 ? activePath.slice(0, stopIdx + 1) : activePath;

  const newNodes = [];
  let prevId = null;
  for (const n of slice) {
    const clonedId = makeThreadUid(n.role === "user" ? "u" : "m");
    const cloned = {
      id: clonedId,
      parentId: prevId,
      role: n.role,
      text: n.text,
      isStreaming: false,
      isError: Boolean(n.isError),
      fallbackPrompt: n.fallbackPrompt || "",
      sources: n.sources ? n.sources.map(s => ({ ...s })) : undefined,
      activeChildId: "",
    };
    if (prevId && newNodes.length) {
      newNodes[newNodes.length - 1].activeChildId = clonedId;
    }
    newNodes.push(cloned);
    prevId = clonedId;
  }

  return ensureThreadSchema({
    id: makeThreadUid("fork"),
    title: String(newTitle || `Fork: ${source.title}`).slice(0, 56),
    role: "worker",
    status: "idle",
    parentId: source.id,
    topicScope: source.topicScope || "",
    unread: false,
    updatedAt: todayStr || source.updatedAt,
    activeRootId: newNodes[0]?.id || "",
    nodes: newNodes,
    sideMessages: [],
  });
}

export function organizeThreadOverview(threads, runtimeRunningIds = new Set()) {
  const list = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
  const coordinator = list.find(t => t.role === "coordinator") || null;
  const workers = list.filter(t => t.role !== "coordinator");

  const buckets = new Map();
  for (const st of THREAD_STATUS_ORDER) buckets.set(st, []);

  for (const w of workers) {
    const effStatus = runtimeRunningIds.has(w.id) ? "running" : w.status;
    if (buckets.has(effStatus)) buckets.get(effStatus).push({ ...w, effectiveStatus: effStatus });
    else buckets.get("idle").push({ ...w, effectiveStatus: "idle" });
  }

  const groups = THREAD_STATUS_ORDER.map(st => ({
    status: st,
    ...THREAD_STATUS_META[st],
    threads: buckets.get(st) || [],
  })).filter(g => g.threads.length > 0);

  return { coordinator, groups, workerCount: workers.length };
}

export function parseSlashCommand(inputText) {
  const trimmed = String(inputText || "").trim();
  if (!trimmed.startsWith("/")) {
    return { cmd: "chat", arg: trimmed };
  }
  const m = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return { cmd: "chat", arg: trimmed };
  const cmd = m[1].toLowerCase();
  const arg = (m[2] || "").trim();
  if (cmd === "btw" || cmd === "fork" || cmd === "dispatch" || cmd === "resolve") {
    return { cmd, arg };
  }
  return { cmd: "chat", arg: trimmed };
}

export function parseMultiTaskInput(rawText) {
  const txt = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!txt) return [];

  let segments = [];
  if (txt.includes("||")) {
    segments = txt.split("||");
  } else {
    const lines = txt.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length >= 2) {
      segments = lines;
    } else if (/;\s+/.test(txt)) {
      segments = txt.split(/;\s+/);
    } else {
      segments = [txt];
    }
  }

  return segments
    .map(seg => seg.replace(/^(?:\d+[.)]\s+|[-*•]\s+)/, "").trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((prompt, idx) => {
      const colonIdx = prompt.indexOf(":");
      const hasShortLabel = colonIdx > 2 && colonIdx <= 36;
      const title = hasShortLabel
        ? prompt.slice(0, colonIdx).trim()
        : prompt.slice(0, 42).trim() + (prompt.length > 42 ? "…" : "");
      return {
        title: title || `Worker ${idx + 1}`,
        prompt,
        topicScope: "",
        preferArtifact: /table|sheet|matrix|cheat|quiz|drill|html|summary/i.test(prompt),
      };
    });
}
