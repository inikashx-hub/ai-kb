// Pure Claude-Projects-inspired tutor helpers: context packing, artifact parsing,
// safe markdown rendering, [TRACK] extraction, parallel thread orchestration,
// shared cross-thread memory, and conversation turn branching.
// Zero-dependency ES module usable in both Node.js tests and browser UI.

import { escapeHtml, formatStudyRichText, stripHtmlComments } from "./studio-core.mjs";
import { detectCrossSourceContradictions } from "./search-core.mjs";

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

const VALID_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function isValidJobId(rawId) {
  return VALID_JOB_ID_RE.test(String(rawId || "").trim());
}

export function normalizeEdgeRelayUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    const proto = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1";
    if (proto !== "https:" && !(proto === "http:" && isLocalHost)) {
      return "";
    }
    parsed.hash = "";
    parsed.search = "";
    let href = parsed.toString().replace(/\/+$/, "");
    href = href.replace(/\/jobs$/i, "");
    return href;
  } catch {
    return "";
  }
}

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
  const defaultDynamicCap = Math.max(1200, Number(opts.perDocChars || 9000));
  const defaultPinnedCap = Math.max(1800, Number(opts.perPinnedChars || 14000));
  const pinnedSet = new Set(opts.pinnedIds || []);
  const list = Array.isArray(sources) ? sources : [];

  const deduped = [];
  const seen = new Set();
  let rawSourceChars = 0;
  let pinnedCount = 0;
  let dynamicCount = 0;

  for (const src of list) {
    if (!src || !String(src.text || "").trim()) continue;
    const key = String(src.id || src.url || src.title || deduped.length);
    if (seen.has(key)) continue;
    seen.add(key);
    const isPinned = Boolean(src.pinned) || pinnedSet.has(src.id) || pinnedSet.has(src.url);
    const cleanText = String(src.text).replace(/\r\n/g, "\n").trim();
    const rawLen = Math.max(cleanText.length, Number(src.rawChars || 0));
    rawSourceChars += rawLen;
    if (isPinned) pinnedCount += 1;
    else dynamicCount += 1;

    deduped.push({
      id: String(src.id || key),
      title: String(src.title || "Study Source").trim(),
      category: String(src.category || "KB").trim(),
      url: String(src.url || "").trim(),
      relPath: String(src.relPath || "").trim(),
      pinned: isPinned,
      origin: isPinned ? "pinned" : "dynamic",
      score: Number(src.score || 0),
      rawChars: rawLen,
      llmVerified: Boolean(src.llmVerified),
      date: String(src.date || "").trim(),
      cduId: String(src.cduId || "").trim(),
      isCoherentUnit: Boolean(src.isCoherentUnit),
      partRange: Array.isArray(src.partRange) ? src.partRange.slice(0, 2) : null,
      partCount: Number(src.partCount || (src.isCoherentUnit ? 2 : 1)),
      matchedQuestions: Array.isArray(src.matchedQuestions) ? src.matchedQuestions.slice(0, 6) : [],
      text: cleanText,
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
    const perDocCap = src.pinned
      ? Math.min(remaining, defaultPinnedCap)
      : Math.min(remaining, defaultDynamicCap);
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
      origin: src.origin,
      rawChars: src.rawChars,
      llmVerified: src.llmVerified,
      date: src.date,
      cduId: src.cduId,
      isCoherentUnit: src.isCoherentUnit,
      partRange: src.partRange,
      partCount: src.partCount,
      matchedQuestions: src.matchedQuestions,
      chars: excerpt.length,
      truncated,
      text: excerpt,
    });
  }

  const unprunedChars = Math.max(usedChars, Number(opts.unprunedChars || rawSourceChars || usedChars));
  const savedChars = Math.max(0, unprunedChars - usedChars);
  const savedPct = unprunedChars > 0 ? Math.round((savedChars / unprunedChars) * 100) : 0;
  const targetQueryStr = String(opts.targetQuery || "").trim();
  const conflicts = detectCrossSourceContradictions(includedSources, targetQueryStr, {
    ignoreQueryFilter: !targetQueryStr,
    maxConflicts: 4,
  });
  const coherentUnitCount = includedSources.filter(s => s.isCoherentUnit).length;

  return {
    includedSources,
    conflicts,
    totalChars: usedChars,
    estTokens: Math.ceil(usedChars / 4),
    droppedCount,
    maxChars,
    budgetStats: {
      unprunedChars,
      usedChars,
      savedChars,
      savedPct,
      pinnedCount,
      dynamicCount,
      coherentUnitCount,
      conflictCount: conflicts.length,
      targetQuery: targetQueryStr,
      budgetTier: String(opts.budgetTier || "standard"),
      retrievalMode: String(opts.retrievalMode || "hybrid"),
    },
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

export function parseWaitRequestFromResponse(rawMarkdown) {
  const raw = String(rawMarkdown || "").replace(/\r\n/g, "\n");
  let waitRequest = null;

  const closedRe = /<kb-wait\b([^>]*)>([\s\S]*?)<\/kb-wait>/gi;
  let cleanText = raw.replace(closedRe, (_full, attrStr, body) => {
    const attrs = parseTagAttrs(attrStr);
    const bodyStr = String(body || "").trim();
    const bodyLines = bodyStr.split("\n").map(l => l.trim()).filter(Boolean);

    let options = [];
    if (attrs.options) {
      const rawOpts = attrs.options.trim();
      if (rawOpts.startsWith("[")) {
        try {
          const parsedArr = JSON.parse(rawOpts);
          if (Array.isArray(parsedArr)) options = parsedArr.map(x => String(x || "").trim()).filter(Boolean);
        } catch {}
      }
      if (!options.length) {
        options = rawOpts.split(/\s*[|;]\s*/).map(x => x.trim()).filter(Boolean);
      }
    }

    const detailLines = [];
    for (const ln of bodyLines) {
      if (/^(?:[-*•]|\d+[.)])\s+/.test(ln)) {
        const opt = ln.replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim();
        if (opt && !options.length) options.push(opt);
        else if (opt) detailLines.push(opt);
      } else {
        detailLines.push(ln);
      }
    }

    const question = String(attrs.question || detailLines[0] || "How would you like this worker to proceed?").trim().slice(0, 240);
    const detail = String(attrs.detail || attrs.context || detailLines.slice(attrs.question ? 0 : 1).join(" ")).trim().slice(0, 320);
    waitRequest = {
      question,
      options: Array.from(new Set(options)).slice(0, 4).map(o => o.slice(0, 64)),
      detail,
    };
    return "";
  });

  // Also detect self-closing <kb-wait question="..." options="..." />
  if (!waitRequest) {
    cleanText = cleanText.replace(/<kb-wait\b([^>]*)\/>/gi, (_full, attrStr) => {
      const attrs = parseTagAttrs(attrStr);
      const options = attrs.options
        ? attrs.options.split(/\s*[|;]\s*/).map(x => x.trim()).filter(Boolean)
        : [];
      waitRequest = {
        question: String(attrs.question || "How would you like this worker to proceed?").trim().slice(0, 240),
        options: Array.from(new Set(options)).slice(0, 4).map(o => o.slice(0, 64)),
        detail: String(attrs.detail || attrs.context || "").trim().slice(0, 320),
      };
      return "";
    });
  }

  let pendingWait = false;
  if (/<kb-wait\b[^>]*>[\s\S]*$/i.test(cleanText) || /<kb-wait\b[^>]*$/i.test(cleanText)) {
    pendingWait = true;
    cleanText = cleanText.replace(/<kb-wait\b[\s\S]*$/i, "");
  }

  cleanText = cleanText.replace(/\n{3,}/g, "\n\n").trim();
  return { cleanText, waitRequest, pendingWait };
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

export function buildGroundedPromptExport({ instructions, sources, question, projectMemory = "", conflicts = [] }) {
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
  if (Array.isArray(conflicts) && conflicts.length) {
    lines.push("### EVIDENCE DIVERGENCE ADVISORY");
    for (const c of conflicts) {
      lines.push(`- ${c.recencyNote}`);
    }
    lines.push("Reconcile conflicting figures by publication date, entity type, or policy scope and cite both sources ([Sx]).", "");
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
  const rawStatus = THREAD_STATUS_ORDER.includes(th.status) ? th.status : "idle";
  const normalizeInterrupted = Boolean(opts.normalizeInterrupted);

  const validBgJobId = isValidJobId(th.bgJobId) ? String(th.bgJobId).trim() : "";
  const validBgJobStatus = ["running", "done", "error", "cancelled"].includes(th.bgJobStatus)
    ? th.bgJobStatus
    : "";
  const hasRecoverableBgJob = Boolean(validBgJobId && validBgJobStatus === "running");

  const status = normalizeInterrupted && !hasRecoverableBgJob && rawStatus === "running"
    ? "idle"
    : (hasRecoverableBgJob ? "running" : rawStatus);
  const bgJobId = !normalizeInterrupted || hasRecoverableBgJob ? validBgJobId : "";
  const bgJobStatus = !normalizeInterrupted || hasRecoverableBgJob ? validBgJobStatus : "";
  const bgJobEndpoint = bgJobId ? normalizeEdgeRelayUrl(th.bgJobEndpoint) : "";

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
        toolCalls: Array.isArray(m.toolCalls) ? normalizeToolCalls(m.toolCalls, true) : undefined,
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
      const nodeJobId = isValidJobId(n.bgJobId) ? String(n.bgJobId).trim() : "";
      const keepNodeStream = Boolean(hasRecoverableBgJob && nodeJobId && nodeJobId === bgJobId);
      if (normalizeInterrupted && n.isStreaming && !keepNodeStream) n.isStreaming = false;
      else n.isStreaming = keepNodeStream ? true : Boolean(n.isStreaming);
      if (nodeJobId && (!normalizeInterrupted || keepNodeStream)) n.bgJobId = nodeJobId;
      else delete n.bgJobId;
      if (Array.isArray(n.toolCalls)) {
        n.toolCalls = normalizeToolCalls(n.toolCalls, normalizeInterrupted && !keepNodeStream);
      }
    }
    if (!activeRootId) {
      const firstRoot = nodes.find(n => n.parentId === null || !n.parentId);
      activeRootId = firstRoot ? firstRoot.id : "";
    }
  }

  const rawClar = th.clarification && typeof th.clarification === "object" ? th.clarification : null;
  const clarification = rawClar && rawClar.question
    ? {
        question: String(rawClar.question || "").slice(0, 240),
        options: Array.isArray(rawClar.options)
          ? rawClar.options.map(x => String(x || "").trim().slice(0, 64)).filter(Boolean).slice(0, 4)
          : [],
        detail: String(rawClar.detail || "").slice(0, 320),
        modelNodeId: String(rawClar.modelNodeId || ""),
        resolvedAnswer: String(rawClar.resolvedAnswer || "").slice(0, 600),
      }
    : null;

  return {
    id: String(th.id || makeThreadUid("thread")),
    title: String(th.title || (role === "coordinator" ? "Project Coordinator" : "Study Worker")),
    role,
    status,
    parentId: String(th.parentId || ""),
    batchId: String(th.batchId || ""),
    batchGoal: String(th.batchGoal || ""),
    pendingAutoSynth: Boolean(th.pendingAutoSynth),
    bgJobId,
    bgJobEndpoint,
    bgJobStatus,
    clarification,
    topicScope: String(th.topicScope || ""),
    pinned: Boolean(th.pinned),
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

export function appendTurnPairToThread(rawThread, { userText, modelText = "", sources = [], toolCalls = [], isStreaming = true, isError = false, fallbackPrompt = "" }) {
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
    toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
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

export function branchFromUserNode(rawThread, targetUserNodeId, newUserText, { sources = [], toolCalls = [], modelText = "", isStreaming = true } = {}) {
  const thread = ensureThreadSchema(rawThread);
  const target = thread.nodes.find(n => n.id === targetUserNodeId && n.role === "user");
  if (!target) {
    return appendTurnPairToThread(thread, { userText: newUserText, modelText, sources, toolCalls, isStreaming });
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
    toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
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

export function retryFromModelNode(rawThread, targetModelNodeId, { sources = [], toolCalls = [], modelText = "", isStreaming = true } = {}) {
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
    toolCalls: Array.isArray(toolCalls) && toolCalls.length ? normalizeToolCalls(toolCalls) : undefined,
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
      toolCalls: n.toolCalls ? normalizeToolCalls(n.toolCalls, true) : undefined,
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
    pinned: false,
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
    const isBgRunning = Boolean(w.bgJobId && w.bgJobStatus === "running");
    const effStatus = (runtimeRunningIds.has(w.id) || isBgRunning) ? "running" : w.status;
    if (buckets.has(effStatus)) buckets.get(effStatus).push({ ...w, effectiveStatus: effStatus });
    else buckets.get("idle").push({ ...w, effectiveStatus: "idle" });
  }

  for (const arr of buckets.values()) {
    arr.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  const groups = THREAD_STATUS_ORDER.map(st => ({
    status: st,
    ...THREAD_STATUS_META[st],
    threads: buckets.get(st) || [],
  })).filter(g => g.threads.length > 0);

  return {
    coordinator,
    groups,
    workerCount: workers.length,
    pinnedWorkers: workers.filter(w => w.pinned),
  };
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
  if (cmd === "btw" || cmd === "fork" || cmd === "dispatch" || cmd === "resolve" || cmd === "steer") {
    return { cmd, arg };
  }
  if (cmd === "synthesize" || cmd === "synth") {
    return { cmd: "synthesize", arg };
  }
  return { cmd: "chat", arg: trimmed };
}

export function buildWorkerSteerDirective({ workerThread, directiveText } = {}) {
  const cleanDir = String(directiveText || "").trim();
  if (!cleanDir) return "";
  const w = workerThread && typeof workerThread === "object" ? workerThread : {};
  if (w.status === "waiting" && w.clarification?.question) {
    return `Clarification answer for "${w.clarification.question}":\n${cleanDir}\n\nProceed cleanly with the task using this preference and cite loaded sources ([S1], [S2], ...).`;
  }
  return `Steering refinement for "${w.title || "Worker"}":\n${cleanDir}\n\nUpdate and sharpen your response directly from this guidance while preserving [S1]/[S2] citations.`;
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

// =========================================================================
// Phase 1: Two-Way Coordinator Synthesis & Workspace Backup Helpers
// =========================================================================

export function summarizeBatchProgress(threads, runtimeRunningIds = new Set(), batchId = "") {
  const list = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
  const workers = list.filter(t => {
    if (t.role === "coordinator") return false;
    if (batchId) return t.batchId === batchId;
    return true;
  });

  let running = 0;
  let readyReview = 0;
  let waiting = 0;
  let idle = 0;
  let resolved = 0;

  for (const w of workers) {
    const isBgRunning = Boolean(w.bgJobId && w.bgJobStatus === "running");
    const eff = (runtimeRunningIds.has(w.id) || isBgRunning) ? "running" : w.status;
    if (eff === "running") running += 1;
    else if (eff === "ready_review") readyReview += 1;
    else if (eff === "waiting") waiting += 1;
    else if (eff === "resolved") resolved += 1;
    else idle += 1;
  }

  const total = workers.length;
  const settled = readyReview + waiting + resolved;
  const allSettled = total > 0 && running === 0 && (readyReview + waiting > 0 || settled === total);

  return {
    total,
    running,
    readyReview,
    waiting,
    idle,
    resolved,
    settled,
    allSettled,
    workers,
  };
}

export function buildSynthesisContext({
  threads = [],
  batchId = "",
  goal = "",
  workerIds = [],
  focus = "",
  journey = null,
  semanticClusters = [],
  masteryDocs = [],
  projectMemory = "",
  instructions = "",
  maxChars = 36000,
} = {}) {
  const normalized = (Array.isArray(threads) ? threads : []).map(ensureThreadSchema);
  const allWorkers = normalized.filter(t => t.role !== "coordinator");
  const explicitSet = new Set(Array.isArray(workerIds) ? workerIds.filter(Boolean) : []);

  let selected = [];
  if (explicitSet.size) {
    selected = allWorkers.filter(w => explicitSet.has(w.id));
  } else if (batchId) {
    selected = allWorkers.filter(w => w.batchId === batchId);
  } else {
    selected = allWorkers.filter(w => {
      if (w.status === "resolved") return false;
      const nodes = getActiveThreadNodes(w);
      return nodes.some(n => n.role === "model" && !n.isStreaming && String(n.text || "").trim());
    });
    if (!selected.length) {
      selected = allWorkers.filter(w => getActiveThreadNodes(w).some(n => n.role === "model" && String(n.text || "").trim()));
    }
  }

  selected = selected.slice(0, 6);
  const perWorkerCap = Math.max(1800, Math.floor((maxChars - 6000) / Math.max(1, selected.length)));

  const workersIncluded = [];
  const allMemoryNotes = [];
  const allTrackTags = [];
  const allArtifactRefs = [];
  const seenMem = new Set();
  const seenTrack = new Set();
  const matchedTopicScopes = new Set();

  for (const w of selected) {
    if (w.topicScope) matchedTopicScopes.add(w.topicScope);
    const activeNodes = getActiveThreadNodes(w);
    const userTurns = activeNodes.filter(n => n.role === "user").map(n => String(n.text || "").trim()).filter(Boolean);
    const modelTurns = activeNodes.filter(n => n.role === "model" && !n.isStreaming);
    const lastModel = modelTurns.length ? modelTurns[modelTurns.length - 1] : null;
    const rawReply = String(lastModel?.text || "").trim();

    const memParsed = parseMemoryNotesFromResponse(rawReply);
    for (const note of memParsed.notes) {
      const key = note.toLowerCase();
      if (!seenMem.has(key)) {
        seenMem.add(key);
        allMemoryNotes.push(note);
      }
    }

    const tracks = extractTrackTags(memParsed.cleanText);
    for (const tr of tracks) {
      if (!seenTrack.has(tr)) {
        seenTrack.add(tr);
        allTrackTags.push(tr);
      }
    }

    const artParsed = parseArtifactsFromResponse(memParsed.cleanText, `synth-${w.id}`);
    const workerArtifacts = artParsed.artifacts.map(a => ({
      title: a.title,
      type: a.type,
      excerpt: a.content.slice(0, 900),
    }));
    workerArtifacts.forEach(a => allArtifactRefs.push({ workerTitle: w.title, title: a.title, type: a.type }));

    const cleanReply = parseWaitRequestFromResponse(artParsed.cleanText).cleanText;
    let bodyText = cleanReply.replace(/\[\[ARTIFACT:[^|\]]+\|([^|\]]+)\|([^\]]+)\]\]/g, "[Generated Artifact: $1 ($2)]");
    if (bodyText.length > perWorkerCap) {
      bodyText = bodyText.slice(0, Math.max(400, perWorkerCap - 24)).trimEnd() + "\n...[truncated]";
    }
    const waitNote = w.status === "waiting" && w.clarification?.question
      ? `\n[BLOCKED — Waiting on user clarification: "${w.clarification.question}"]`
      : "";

    workersIncluded.push({
      id: w.id,
      title: w.title,
      status: w.status,
      topicScope: w.topicScope || "",
      isError: Boolean(lastModel?.isError),
      clarificationQuestion: w.clarification?.question || "",
      promptSummary: userTurns.slice(-1)[0] || w.title,
      outputText: (bodyText || "(No worker output yet)") + waitNote,
      artifacts: workerArtifacts,
      trackTags: tracks,
    });
  }

  // Ground in 5-layer KB pipeline metadata: Mistake Radar + L1 Mastery + Semantic Clusters
  const radarLines = [];
  if (journey && typeof journey === "object") {
    const topTopics = Array.isArray(journey.top_topics) ? journey.top_topics.slice(0, 6) : [];
    const mistakes = Array.isArray(journey.mistakes) ? journey.mistakes.slice(0, 6) : [];
    if (topTopics.length) {
      radarLines.push("Recurring weak topics: " + topTopics.map(([k, v]) => `${k} (${v})`).join(", "));
    }
    for (const m of mistakes) {
      radarLines.push(`- [${m.subject || "Study"} / ${m.topic || "General"}] ${m.error || "Gap"}: ${m.action || ""}`);
    }
  }
  const radarContext = radarLines.join("\n").slice(0, 1800);

  const clusterLines = [];
  const scopeList = Array.from(matchedTopicScopes);
  const titleWords = workersIncluded.map(w => w.title.toLowerCase()).join(" ");
  for (const cl of Array.isArray(semanticClusters) ? semanticClusters : []) {
    const label = String(cl?.label || cl?.title || cl?.cluster || "").trim();
    const topics = Array.isArray(cl?.topics) ? cl.topics : [];
    const hitsScope = scopeList.some(sc => topics.some(t => String(t).includes(sc)) || label.toLowerCase().includes(sc.split("/").pop() || ""));
    const hitsTitle = label && titleWords.includes(label.toLowerCase().slice(0, 8));
    if (hitsScope || hitsTitle || (!scopeList.length && clusterLines.length < 3)) {
      const takeaway = String(cl?.takeaway || cl?.summary || "").trim().slice(0, 220);
      if (label) clusterLines.push(`- ${label}${takeaway ? `: ${takeaway}` : ""}`);
    }
    if (clusterLines.length >= 4) break;
  }
  const clusterContext = clusterLines.join("\n").slice(0, 1400);

  const masteryLines = [];
  for (const doc of Array.isArray(masteryDocs) ? masteryDocs : []) {
    if (!doc || !doc.topic_key) continue;
    if (matchedTopicScopes.size && !matchedTopicScopes.has(doc.topic_key)) continue;
    const clean = stripHtmlComments(doc.markdown || "").trim();
    if (clean) {
      masteryLines.push(`[L1 Mastery · ${doc.topic_label || doc.topic_key}]\n${clean.slice(0, 1400)}`);
    }
    if (masteryLines.length >= 3) break;
  }
  const masteryContext = masteryLines.join("\n\n").slice(0, 3200);

  const effectiveGoal = String(goal || workersIncluded.find(w => w.promptSummary)?.promptSummary || "Synthesize parallel worker study outputs").trim();
  const promptParts = [
    `### COORDINATOR SYNTHESIS BRIEF`,
    `Original Objective: ${effectiveGoal}`,
  ];
  if (focus && String(focus).trim()) {
    promptParts.push(`User Synthesis Focus: ${String(focus).trim()}`);
  }
  if (radarContext) {
    promptParts.push("", "### WEAK AREAS & MISTAKE RADAR (5-LAYER TRACKER)", radarContext);
  }
  if (clusterContext) {
    promptParts.push("", "### SEMANTIC CLUSTER LINKS", clusterContext);
  }
  if (masteryContext) {
    promptParts.push("", "### MATCHED L1 TOPIC MASTERY ANCHORS", masteryContext);
  }
  promptParts.push("", `### PARALLEL WORKER OUTPUTS (${workersIncluded.length})`);
  workersIncluded.forEach((w, idx) => {
    promptParts.push(
      `\n#### Worker ${idx + 1}: ${w.title} [status: ${w.status}${w.topicScope ? ` | topic: ${w.topicScope}` : ""}]`,
      `Task Prompt: ${w.promptSummary}`,
      w.outputText
    );
    if (w.artifacts.length) {
      promptParts.push(
        `Produced Artifacts: ` + w.artifacts.map(a => `"${a.title}" (${a.type})`).join(", "),
        ...w.artifacts.map(a => `[Artifact Excerpt: ${a.title}]\n${a.excerpt}`)
      );
    }
  });

  if (allMemoryNotes.length) {
    promptParts.push("", "### NEW MEMORY TAKEAWAYS EMITTED BY WORKERS", ...allMemoryNotes.map(n => `- ${n}`));
  }
  if (allTrackTags.length) {
    promptParts.push("", "### [TRACK] LOGS EMITTED BY WORKERS", ...allTrackTags);
  }

  const promptText = promptParts.join("\n").slice(0, maxChars);
  const fallbackPrompt = buildGroundedPromptExport({
    instructions,
    projectMemory,
    sources: [],
    question: promptText,
  });

  return {
    goal: effectiveGoal,
    workersIncluded,
    workerCount: workersIncluded.length,
    workerIds: workersIncluded.map(w => w.id),
    memoryNotes: allMemoryNotes,
    trackTags: allTrackTags,
    artifactRefs: allArtifactRefs,
    radarContext,
    clusterContext,
    masteryContext,
    promptText,
    fallbackPrompt,
  };
}

export const WORKSPACE_BACKUP_SCHEMA = "ai-kb-project-backup-v1";

export function buildWorkspaceBackupSnapshot({
  threads = [],
  activeThreadId = "",
  instructions = "",
  projectMemory = "",
  pinnedIds = [],
  customArtifacts = [],
  btwEphemeral = false,
  roleRouting = null,
  edgeRelayUrl = "",
  customLibraryNotes = [],
  exportedAt = "",
} = {}) {
  const safeThreads = ensureCoordinatorThread(threads, "", { normalizeInterrupted: true }).slice(0, 24);
  const validActive = safeThreads.some(t => t.id === activeThreadId)
    ? activeThreadId
    : (safeThreads[0]?.id || "thread-coordinator");

  return {
    schema: WORKSPACE_BACKUP_SCHEMA,
    version: 1,
    exportedAt: String(exportedAt || new Date().toISOString()),
    btwEphemeral: Boolean(btwEphemeral),
    roleRouting: normalizeRoleRouting(roleRouting),
    edgeRelayUrl: normalizeEdgeRelayUrl(edgeRelayUrl),
    instructions: String(instructions || "").slice(0, 8000),
    projectMemory: String(projectMemory || "").slice(0, 6000),
    pinnedIds: Array.from(new Set((Array.isArray(pinnedIds) ? pinnedIds : []).map(x => String(x || "").trim()).filter(Boolean))),
    activeThreadId: validActive,
    threads: safeThreads,
    customArtifacts: (Array.isArray(customArtifacts) ? customArtifacts : [])
      .filter(a => a && typeof a === "object" && a.id && a.content)
      .slice(0, 30)
      .map(a => ({
        id: String(a.id),
        title: String(a.title || "Study Artifact").slice(0, 120),
        type: normalizeArtifactType(a.type, a.content),
        sourceLabel: String(a.sourceLabel || "Restored").slice(0, 80),
        createdAt: String(a.createdAt || ""),
        content: String(a.content),
      })),
    customLibraryNotes: (Array.isArray(customLibraryNotes) ? customLibraryNotes : [])
      .map(n => normalizeCustomLibraryNote(n))
      .filter(Boolean)
      .slice(0, 40),
  };
}

export function parseWorkspaceBackupSnapshot(rawInput) {
  let obj = rawInput;
  if (typeof rawInput === "string") {
    try {
      obj = JSON.parse(rawInput);
    } catch {
      return { ok: false, error: "Invalid JSON file. Choose a valid Project workspace backup JSON." };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, error: "Backup payload must be a JSON object." };
  }
  const hasWorkspaceFields =
    obj.schema === WORKSPACE_BACKUP_SCHEMA ||
    Array.isArray(obj.threads) ||
    typeof obj.projectMemory === "string" ||
    typeof obj.instructions === "string";
  if (!hasWorkspaceFields) {
    return { ok: false, error: "JSON file does not match the Project workspace backup format." };
  }

  const threads = ensureCoordinatorThread(Array.isArray(obj.threads) ? obj.threads : [], "", {
    normalizeInterrupted: true,
  }).slice(0, 24);
  const activeThreadId = threads.some(t => t.id === obj.activeThreadId)
    ? String(obj.activeThreadId)
    : (threads[0]?.id || "thread-coordinator");

  const customArtifacts = (Array.isArray(obj.customArtifacts) ? obj.customArtifacts : [])
    .filter(a => a && typeof a === "object" && a.id && a.content)
    .slice(0, 30)
    .map(a => ({
      id: String(a.id),
      title: String(a.title || "Study Artifact").slice(0, 120),
      type: normalizeArtifactType(a.type, a.content),
      sourceLabel: String(a.sourceLabel || "Restored").slice(0, 80),
      createdAt: String(a.createdAt || ""),
      content: String(a.content),
    }));

  const pinnedIds = Array.isArray(obj.pinnedIds)
    ? Array.from(new Set(obj.pinnedIds.map(x => String(x || "").trim()).filter(Boolean)))
    : null;

  return {
    ok: true,
    data: {
      schema: WORKSPACE_BACKUP_SCHEMA,
      version: 1,
      exportedAt: String(obj.exportedAt || ""),
      btwEphemeral: Boolean(obj.btwEphemeral),
      roleRouting: obj.roleRouting && typeof obj.roleRouting === "object" ? normalizeRoleRouting(obj.roleRouting) : null,
      edgeRelayUrl: normalizeEdgeRelayUrl(obj.edgeRelayUrl || ""),
      instructions: typeof obj.instructions === "string" ? obj.instructions.slice(0, 8000) : "",
      projectMemory: typeof obj.projectMemory === "string" ? obj.projectMemory.slice(0, 6000) : "",
      pinnedIds,
      activeThreadId,
      threads,
      customArtifacts,
      customLibraryNotes: (Array.isArray(obj.customLibraryNotes) ? obj.customLibraryNotes : [])
        .map(n => normalizeCustomLibraryNote(n))
        .filter(Boolean)
        .slice(0, 40),
    },
  };
}

// =========================================================================
// Phase 3: Tool-Using 5-Layer KB Worker Declarations & Helpers
// =========================================================================

export const KB_TOOL_NAMES = [
  "search_kb_hybrid",
  "read_topic_mastery",
  "read_pack_section",
  "get_weak_radar_and_clusters",
];

export function getKbToolDeclarations() {
  return [
    {
      name: "search_kb_hybrid",
      description:
        "Search the 5-layer study knowledge base using Hybrid BM25F + MUVERA FDE + MRL-256 Vector Chamfer + Outcome RRF. Returns matching study packs, L1 mastery rollups, L2 digests, examiner pattern sheets, matched questions, and pack URLs.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: {
            type: "STRING",
            description: "Concise search query covering the concept, trap, formula, grammar rule, or GA topic.",
          },
          topicKey: {
            type: "STRING",
            description: "Optional topic_key (e.g. sbi-po/english/adjectives) to restrict retrieval to a single topic shard.",
          },
          topK: {
            type: "INTEGER",
            description: "Number of top ranked results to return (1 to 8, default 5).",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "read_topic_mastery",
      description:
        "Load the L1 Topic Mastery rollup markdown for a topicKey (or omit topicKey to list available topics in the KB). Optionally pass query to isolate the highest-signal anchor/sentence sections first. Automatically registers the loaded mastery sheet as a citable [S#] source.",
      parameters: {
        type: "OBJECT",
        properties: {
          topicKey: {
            type: "STRING",
            description: "Topic key such as sbi-po/english/adjectives. Leave empty to list available topics.",
          },
          query: {
            type: "STRING",
            description: "Optional concept or rule query to extract the highest-signal section when L1 Mastery is large.",
          },
        },
      },
    },
    {
      name: "read_pack_section",
      description:
        "Fetch a full study pack, distilled card, or semantic cluster markdown file across GitHub Pages / Cloudflare / Backblaze B2 using its url or docId, slice the most relevant Q&A anchor blocks around query, and register it as a citable [S#] source.",
      parameters: {
        type: "OBJECT",
        properties: {
          urlOrDocId: {
            type: "STRING",
            description: "Pack URL, doc_id, or relative path (e.g. _ai_bundles/hot-core.md or full URL returned by search_kb_hybrid).",
          },
          query: {
            type: "STRING",
            description: "Optional subtopic, question number, or concept to focus the extracted anchor block around.",
          },
          maxChars: {
            type: "INTEGER",
            description: "Maximum characters to extract from the pack (default 4800, max 9000).",
          },
        },
        required: ["urlOrDocId"],
      },
    },
    {
      name: "get_weak_radar_and_clusters",
      description:
        "Read the student's Weak Areas & Mistake Radar (recurring weak topics, recent [TRACK] logs, error breakdown) plus Semantic Clusters across subjects, and register a citable [S#] summary.",
      parameters: {
        type: "OBJECT",
        properties: {
          subject: {
            type: "STRING",
            description: "Optional subject filter such as quant, reasoning, english, or general-awareness.",
          },
        },
      },
    },
  ];
}

export function normalizeToolCallRecord(rawTc, normalizeInterrupted = false) {
  if (!rawTc || typeof rawTc !== "object") return null;
  const rawStatus = String(rawTc.status || "done").toLowerCase();
  const status = normalizeInterrupted && rawStatus === "running"
    ? "done"
    : (["running", "done", "error"].includes(rawStatus) ? rawStatus : "done");
  const args = rawTc.args && typeof rawTc.args === "object" && !Array.isArray(rawTc.args)
    ? Object.fromEntries(
        Object.entries(rawTc.args)
          .slice(0, 8)
          .map(([k, v]) => [String(k).slice(0, 40), typeof v === "string" ? v.slice(0, 240) : v])
      )
    : {};
  return {
    id: String(rawTc.id || makeThreadUid("tc")).slice(0, 64),
    name: String(rawTc.name || "kb_tool").slice(0, 64),
    args,
    summary: String(rawTc.summary || "").slice(0, 260),
    layerLabel: String(rawTc.layerLabel || "").slice(0, 64),
    status,
    durationMs: Number.isFinite(Number(rawTc.durationMs)) ? Math.max(0, Math.round(Number(rawTc.durationMs))) : 0,
    addedCiteKeys: Array.isArray(rawTc.addedCiteKeys)
      ? rawTc.addedCiteKeys.map(k => String(k || "").trim().slice(0, 12)).filter(Boolean).slice(0, 8)
      : [],
  };
}

export function normalizeToolCalls(rawList, normalizeInterrupted = false) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map(tc => normalizeToolCallRecord(tc, normalizeInterrupted))
    .filter(Boolean)
    .slice(0, 24);
}

export function upsertToolCallEvent(existingList, incomingEvent) {
  const normalized = normalizeToolCallRecord(incomingEvent, false);
  if (!normalized) return Array.isArray(existingList) ? existingList : [];
  const next = Array.isArray(existingList) ? existingList.map(x => ({ ...x })) : [];
  const idx = next.findIndex(item => item.id === normalized.id);
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...normalized };
  } else {
    next.push(normalized);
  }
  return next.slice(0, 24);
}

function getSourceIdentityKey(src) {
  if (!src || typeof src !== "object") return "";
  const url = String(src.url || "").trim();
  const id = String(src.id || "").trim();
  const rel = String(src.relPath || "").trim();
  const title = String(src.title || "").trim().toLowerCase();
  if (url) return `url:${url}`;
  if (rel) return `rel:${rel}`;
  if (id && !/^S\d+$/i.test(id)) return `id:${id}`;
  return title ? `title:${title}` : "";
}

export function mergeToolSources(existingSources = [], newSources = []) {
  const base = [];
  const seenKeys = new Set();
  const seenCiteKeys = new Set();
  let maxNum = 0;

  for (const s of Array.isArray(existingSources) ? existingSources : []) {
    if (!s || typeof s !== "object") continue;
    const m = String(s.citeKey || "").match(/^S(\d+)$/i);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
    const citeKey = s.citeKey || `S${base.length + 1}`;
    const numMatch = citeKey.match(/^S(\d+)$/i);
    if (numMatch) maxNum = Math.max(maxNum, Number(numMatch[1]));
    seenCiteKeys.add(citeKey);
    const ident = getSourceIdentityKey(s);
    if (ident) seenKeys.add(ident);
    base.push({
      ...s,
      citeKey,
      id: String(s.id || ident || citeKey),
      title: String(s.title || "Study Source"),
      category: String(s.category || "KB"),
      url: String(s.url || ""),
      relPath: String(s.relPath || ""),
      text: String(s.text || ""),
    });
  }

  const addedSources = [];
  for (const raw of Array.isArray(newSources) ? newSources : []) {
    if (!raw || typeof raw !== "object" || !String(raw.text || "").trim()) continue;
    const ident = getSourceIdentityKey(raw);
    if (ident && seenKeys.has(ident)) continue;
    if (ident) seenKeys.add(ident);

    let citeKey = String(raw.citeKey || "").trim();
    if (!citeKey || seenCiteKeys.has(citeKey)) {
      maxNum += 1;
      citeKey = `S${maxNum}`;
    } else {
      const m = citeKey.match(/^S(\d+)$/i);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    seenCiteKeys.add(citeKey);

    const entry = {
      citeKey,
      id: String(raw.id || ident || citeKey),
      title: String(raw.title || "Tool-Retrieved Study Source").slice(0, 160),
      category: String(raw.category || "KB Tool").slice(0, 60),
      url: String(raw.url || ""),
      relPath: String(raw.relPath || ""),
      text: String(raw.text || "").slice(0, 12000),
    };
    base.push(entry);
    addedSources.push(entry);
  }

  return { allSources: base, addedSources };
}

export function formatToolArgsPreview(args) {
  if (!args || typeof args !== "object") return "";
  const parts = [];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null || v === "") continue;
    const str = typeof v === "string" ? v : JSON.stringify(v);
    parts.push(`${k}: ${str.length > 48 ? `${str.slice(0, 45)}...` : str}`);
    if (parts.length >= 3) break;
  }
  return parts.join(" · ");
}

export function formatToolTraceSummary(toolCalls = []) {
  const list = Array.isArray(toolCalls) ? toolCalls : [];
  if (!list.length) {
    return { count: 0, runningCount: 0, addedCount: 0, layersText: "", label: "" };
  }
  const runningCount = list.filter(tc => tc.status === "running").length;
  const layers = Array.from(new Set(list.map(tc => String(tc.layerLabel || "").trim()).filter(Boolean)));
  const addedKeys = new Set();
  for (const tc of list) {
    for (const k of tc.addedCiteKeys || []) {
      if (k) addedKeys.add(k);
    }
  }
  const layersText = layers.slice(0, 3).join(" · ");
  const addedCount = addedKeys.size;
  const segments = [
    runningCount > 0 ? `Searching KB (${list.length} tool${list.length === 1 ? "" : "s"} active)` : `Tools (${list.length})`,
    layersText,
    addedCount > 0 ? `+${addedCount} source${addedCount === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return {
    count: list.length,
    runningCount,
    addedCount,
    layersText,
    label: segments.join(" · "),
  };
}

export function extractGeminiFunctionCalls(candidateOrResponse) {
  const content = candidateOrResponse?.candidates?.[0]?.content || candidateOrResponse?.content || null;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const functionCalls = [];
  const textParts = [];
  for (const p of parts) {
    if (!p || typeof p !== "object") continue;
    if (p.functionCall && typeof p.functionCall === "object" && p.functionCall.name) {
      functionCalls.push({
        id: p.functionCall.id ? String(p.functionCall.id) : undefined,
        name: String(p.functionCall.name),
        args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {},
      });
    } else if (!p.thought && typeof p.text === "string" && p.text) {
      textParts.push(p.text);
    }
  }
  return {
    content,
    functionCalls,
    text: textParts.join(""),
  };
}

export function buildToolInstructionsSection() {
  return [
    "### 5-Layer Knowledge Base Tools",
    "- You have live read/search tools over the student's 5-layer KB (`search_kb_hybrid`, `read_topic_mastery`, `read_pack_section`, `get_weak_radar_and_clusters`).",
    "- Whenever the pre-loaded [S#] sources are incomplete, too brief, or you need exact rules/examples from another pack or L1 Topic Mastery, call the relevant tool BEFORE answering instead of guessing.",
    "- When `read_pack_section`, `read_topic_mastery`, or `get_weak_radar_and_clusters` returns a `citeKey` (for example `S4`), cite that exact `[S4]` marker inline in your answer.",
    "- Keep tool calls targeted (typically 1 to 3 calls) and then synthesize a clean, exam-focused answer.",
  ].join("\n");
}

// =========================================================================
// Phase 4: Per-Role Model & Reasoning-Depth Routing Helpers
// =========================================================================

export const ROLE_ROUTING_ROLES = ["coordinator", "worker", "side", "filter"];

export const ROUTABLE_TEXT_MODELS = [
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", shortLabel: "H4", tier: "Free · Primary", paid: false, supportsXHigh: true },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", shortLabel: "3.5-Lite", tier: "Free · Fast / Filter", paid: false, supportsXHigh: false },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", shortLabel: "3.8-Flash", tier: "Free · Balanced", paid: false, supportsXHigh: false },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", shortLabel: "Neon-4", tier: "Paid Key · Deep Pro", paid: true, supportsXHigh: true },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", shortLabel: "Carbon-4", tier: "Paid Key · Max Depth", paid: true, supportsXHigh: true },
];

const ROUTABLE_MODEL_MAP = new Map(ROUTABLE_TEXT_MODELS.map(m => [m.id, m]));
const FREE_CASCADE_POOL = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];
const VALID_THINKING_LEVELS = ["LOW", "MEDIUM", "HIGH", "XHIGH"];

export const DEFAULT_ROLE_ROUTING = {
  coordinator: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
  worker: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
  side: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW" },
  filter: { model: "gemini-3.5-flash-lite", thinkingLevel: "HIGH", enabled: true },
};

export const ROLE_ROUTING_PRESETS = {
  balanced_free: {
    label: "Balanced Free",
    routing: {
      coordinator: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
      worker: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
      side: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW" },
      filter: { model: "gemini-3.5-flash-lite", thinkingLevel: "HIGH", enabled: true },
    },
  },
  deep_free: {
    label: "Deep Coordinator (Free)",
    routing: {
      coordinator: { model: "gemini-4-hydrogen", thinkingLevel: "XHIGH" },
      worker: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
      side: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW" },
      filter: { model: "gemini-3.5-flash-lite", thinkingLevel: "HIGH", enabled: true },
    },
  },
  speed_quota: {
    label: "Fast Quota-Saver",
    routing: {
      coordinator: { model: "gemini-4-hydrogen", thinkingLevel: "MEDIUM" },
      worker: { model: "gemini-3.5-flash-lite", thinkingLevel: "MEDIUM" },
      side: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW" },
      filter: { model: "gemini-3.5-flash-lite", thinkingLevel: "LOW", enabled: true },
    },
  },
};

export function normalizeRoutableModelId(rawModel, fallbackModel = "gemini-4-hydrogen", allowOff = false) {
  const s = String(rawModel || "").trim();
  if (allowOff && s.toLowerCase() === "off") return "off";
  if (ROUTABLE_MODEL_MAP.has(s)) return s;
  if (/^gemini-[a-z0-9._-]{2,48}$/i.test(s) && !/(gemini-1\.5|gemini-2\.0|gemini-pro$)/i.test(s)) {
    return s;
  }
  return fallbackModel;
}

export function normalizeRoleThinkingLevel(rawLevel, fallbackLevel = "HIGH", allowXHigh = true) {
  const upper = String(rawLevel || fallbackLevel || "HIGH").trim().toUpperCase();
  const base = VALID_THINKING_LEVELS.includes(upper) ? upper : (VALID_THINKING_LEVELS.includes(fallbackLevel) ? fallbackLevel : "HIGH");
  if (!allowXHigh && base === "XHIGH") return "HIGH";
  return base;
}

export function normalizeRoleRouting(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};

  const normalizeStandardRole = (roleKey) => {
    const def = DEFAULT_ROLE_ROUTING[roleKey];
    const r = src[roleKey] && typeof src[roleKey] === "object" ? src[roleKey] : {};
    const model = normalizeRoutableModelId(r.model, def.model, false);
    const meta = ROUTABLE_MODEL_MAP.get(model);
    const allowXHigh = meta ? meta.supportsXHigh : /^gemini-4-/i.test(model);
    const thinkingLevel = normalizeRoleThinkingLevel(r.thinkingLevel, def.thinkingLevel, allowXHigh);
    return { model, thinkingLevel };
  };

  const rawFilter = src.filter && typeof src.filter === "object" ? src.filter : {};
  const filterOffRequested = String(rawFilter.model || "").trim().toLowerCase() === "off" || rawFilter.enabled === false;
  const filterModelRaw = normalizeRoutableModelId(rawFilter.model, DEFAULT_ROLE_ROUTING.filter.model, true);
  const filterEnabled = !filterOffRequested && filterModelRaw !== "off";
  const filterModel = filterModelRaw === "off" ? DEFAULT_ROLE_ROUTING.filter.model : filterModelRaw;
  const filterDepth = normalizeRoleThinkingLevel(rawFilter.thinkingLevel, DEFAULT_ROLE_ROUTING.filter.thinkingLevel, false);

  return {
    coordinator: normalizeStandardRole("coordinator"),
    worker: normalizeStandardRole("worker"),
    side: normalizeStandardRole("side"),
    filter: {
      model: filterModel,
      thinkingLevel: filterDepth,
      enabled: filterEnabled,
    },
  };
}

export function buildRoleFallbackModels(primaryModel, role = "worker") {
  const cleanPrimary = String(primaryModel || "").trim();
  if (role === "filter") {
    return cleanPrimary === "gemini-3.5-flash-lite" ? [] : ["gemini-3.5-flash-lite"];
  }
  return FREE_CASCADE_POOL.filter(m => m !== cleanPrimary);
}

export function resolveRoleExecutionRoute(roleRouting, role = "worker", overrides = {}) {
  const normalized = normalizeRoleRouting(roleRouting);
  const cleanRole = ROLE_ROUTING_ROLES.includes(role) ? role : "worker";
  const cfg = normalized[cleanRole];
  const ov = overrides && typeof overrides === "object" ? overrides : {};

  const primaryModel = ov.model
    ? normalizeRoutableModelId(ov.model, cfg.model, false)
    : cfg.model;
  const meta = ROUTABLE_MODEL_MAP.get(primaryModel);
  const allowXHigh = cleanRole === "filter" ? false : (meta ? meta.supportsXHigh : /^gemini-4-/i.test(primaryModel));
  const thinkingLevel = ov.thinkingLevel
    ? normalizeRoleThinkingLevel(ov.thinkingLevel, cfg.thinkingLevel, allowXHigh)
    : cfg.thinkingLevel;

  return {
    role: cleanRole,
    primaryModel,
    thinkingLevel,
    enabled: cleanRole === "filter" ? Boolean(cfg.enabled) : true,
    fallbackModels: buildRoleFallbackModels(primaryModel, cleanRole),
    isPaidModel: Boolean(meta?.paid),
  };
}

export function formatCompactModelName(modelId) {
  const m = String(modelId || "").trim();
  if (m === "off") return "Off";
  const meta = ROUTABLE_MODEL_MAP.get(m);
  if (meta) return meta.shortLabel;
  return m.replace(/^gemini-/i, "").slice(0, 14) || "H4";
}

export function formatRoleRoutingSummary(roleRouting) {
  const r = normalizeRoleRouting(roleRouting);
  const coord = `Coord ${formatCompactModelName(r.coordinator.model)}@${r.coordinator.thinkingLevel}`;
  const worker = `Workers ${formatCompactModelName(r.worker.model)}@${r.worker.thinkingLevel}`;
  const side = `/btw ${formatCompactModelName(r.side.model)}@${r.side.thinkingLevel}`;
  const filter = r.filter.enabled
    ? `Filter ${formatCompactModelName(r.filter.model)}@${r.filter.thinkingLevel}`
    : "Filter Off";
  return `${coord} · ${worker} · ${side} · ${filter}`;
}

// =========================================================================
// Phase 5: Background Server & Edge Execution Hydration Helpers
// =========================================================================

export function isThreadBackgroundActive(rawThread) {
  if (!rawThread || typeof rawThread !== "object") return false;
  return Boolean(isValidJobId(rawThread.bgJobId) && rawThread.bgJobStatus === "running");
}

export function applyBackgroundJobToThread(rawThread, targetNodeId, jobSnap, opts = {}) {
  const thread = ensureThreadSchema(rawThread);
  const snap = jobSnap && typeof jobSnap === "object" ? jobSnap : null;
  if (!snap) {
    return { thread, modelNode: null, settled: false, completedCleanly: false };
  }

  const snapJobId = isValidJobId(snap.jobId) ? String(snap.jobId).trim() : thread.bgJobId;
  let modelNode = null;
  if (targetNodeId) {
    modelNode = thread.nodes.find(n => n.id === targetNodeId && n.role === "model") || null;
  }
  if (!modelNode && snapJobId) {
    modelNode = [...thread.nodes].reverse().find(n => n.role === "model" && n.bgJobId === snapJobId) || null;
  }
  if (!modelNode) {
    const activeNodes = getActiveThreadNodes(thread);
    const activeModel = [...activeNodes].reverse().find(n => n.role === "model");
    if (activeModel) {
      modelNode = thread.nodes.find(n => n.id === activeModel.id) || null;
    }
  }

  if (!modelNode) {
    return { thread, modelNode: null, settled: snap.status !== "running", completedCleanly: false };
  }

  if (snap.modelUsed) modelNode.modelUsed = String(snap.modelUsed).slice(0, 80);
  if (snap.fallbackFrom !== undefined) modelNode.fallbackFrom = String(snap.fallbackFrom || "").slice(0, 80);
  if (snap.effectiveThinkingLevel) modelNode.effectiveThinkingLevel = String(snap.effectiveThinkingLevel).slice(0, 24);

  if (Array.isArray(snap.addedSources) && snap.addedSources.length > 0) {
    const merged = mergeToolSources(modelNode.sources || [], snap.addedSources);
    modelNode.sources = merged.allSources;
  }

  if (Array.isArray(snap.toolCalls) && snap.toolCalls.length > 0) {
    let curCalls = Array.isArray(modelNode.toolCalls) ? [...modelNode.toolCalls] : [];
    for (const tc of snap.toolCalls) {
      curCalls = upsertToolCallEvent(curCalls, tc);
    }
    modelNode.toolCalls = curCalls;
  }

  const snapStatus = String(snap.status || "running").toLowerCase();
  const snapText = typeof snap.text === "string" ? snap.text : "";

  if (snapStatus === "running") {
    if (snapText) {
      modelNode.text = snapText;
    }
    modelNode.isStreaming = true;
    modelNode.isError = false;
    modelNode.bgJobId = snapJobId;
    thread.status = "running";
    thread.bgJobId = snapJobId;
    thread.bgJobStatus = "running";
    return { thread, modelNode, settled: false, completedCleanly: false };
  }

  // Settled states: done | cancelled | error
  thread.bgJobId = "";
  thread.bgJobStatus = "";
  thread.bgJobEndpoint = "";
  delete modelNode.bgJobId;
  modelNode.isStreaming = false;

  if (snapStatus === "done") {
    modelNode.isError = false;
    modelNode.text = snapText.trim() || "No response text received.";
    const memParsed = parseMemoryNotesFromResponse(modelNode.text);
    const waitParsed = parseWaitRequestFromResponse(memParsed.cleanText);
    if (thread.role === "worker") {
      if (waitParsed.waitRequest) {
        thread.status = "waiting";
        thread.clarification = {
          ...waitParsed.waitRequest,
          modelNodeId: modelNode.id,
          resolvedAnswer: "",
        };
      } else {
        thread.clarification = null;
        thread.status = "ready_review";
      }
      if (!opts.isThreadActive) {
        thread.unread = true;
      }
    } else {
      thread.status = "idle";
    }
    if (Array.isArray(modelNode.toolCalls)) {
      modelNode.toolCalls = normalizeToolCalls(modelNode.toolCalls, true);
    }
    return { thread, modelNode, settled: true, completedCleanly: true };
  }

  if (snapStatus === "cancelled") {
    modelNode.isError = false;
    if (snapText.trim()) {
      modelNode.text = snapText;
    } else if (!modelNode.text || modelNode.text.includes("Running in background") || modelNode.text.includes("Retrieving study sources")) {
      modelNode.text = "Background job stopped.";
    }
    thread.status = "idle";
    return { thread, modelNode, settled: true, completedCleanly: false };
  }

  // Error state
  modelNode.isError = true;
  modelNode.text = String(snap.error || snapText || "Background job failed.").slice(0, 2000);
  thread.status = thread.role === "worker" ? "waiting" : "idle";
  return { thread, modelNode, settled: true, completedCleanly: false };
}

// =========================================================================
// Phase 6: Unified Project Library Hub Helpers
// =========================================================================

export const LIBRARY_FILTER_GROUPS = ["all", "mastery", "b2", "clusters", "artifacts", "custom"];

export const LIBRARY_ORIGIN_META = {
  local: { key: "local", label: "Local", tagClass: "hit" },
  github: { key: "github", label: "GitHub Pages", tagClass: "accent" },
  b2: { key: "b2", label: "Cloudflare · B2", tagClass: "warn" },
};

export function classifyLibraryStorageOrigin({
  url = "",
  b2Url = "",
  relPath = "",
  storage = "",
  originHint = "",
  urls = [],
} = {}) {
  if (originHint && LIBRARY_ORIGIN_META[originHint]) return originHint;
  const cleanStorage = String(storage || "").trim().toLowerCase();
  const urlList = [url, b2Url, relPath, ...(Array.isArray(urls) ? urls : [])]
    .map(u => String(u || "").trim())
    .filter(Boolean);

  if (cleanStorage === "b2" || String(b2Url || "").trim()) return "b2";
  if (urlList.some(u => /_ai_bundles\/cold\/|workers\.dev\/|backblazeb2\.com/i.test(u))) return "b2";
  if (urlList.length > 0) return "github";
  return "local";
}

export function normalizeCustomLibraryNote(rawNote, fallbackIso = "") {
  if (!rawNote || typeof rawNote !== "object") return null;
  const content = String(rawNote.content || "").trim().slice(0, 16000);
  if (!content) return null;
  const title = String(rawNote.title || "Custom Study Note").trim().slice(0, 120) || "Custom Study Note";
  const subject = String(rawNote.subject || "General").trim().slice(0, 48) || "General";
  const now = String(fallbackIso || new Date().toISOString().slice(0, 10));
  return {
    id: String(rawNote.id || makeThreadUid("lib-note")).slice(0, 80),
    title,
    subject,
    content,
    createdAt: String(rawNote.createdAt || now).slice(0, 40),
    updatedAt: String(rawNote.updatedAt || now).slice(0, 40),
  };
}

function buildAudioTranscriptMarkdown(track) {
  if (!track || typeof track !== "object") return "";
  const lines = [
    `# ${track.title || track.label || "Audio Briefing"}`,
    `Date: ${track.date || ""} | Kind: ${track.kind || "briefing"}`,
  ];
  if (Array.isArray(track.topics) && track.topics.length) {
    lines.push(`Topics: ${track.topics.join(", ")}`);
  }
  lines.push("");
  if (Array.isArray(track.transcript) && track.transcript.length) {
    for (const seg of track.transcript) {
      if (!seg) continue;
      if (typeof seg === "string") {
        lines.push(seg);
      } else {
        const speaker = seg.speaker || seg.role || "";
        const txt = seg.text || seg.line || "";
        if (txt) lines.push(speaker ? `**${speaker}:** ${txt}` : txt);
      }
    }
  }
  return lines.join("\n").trim();
}

export function buildUnifiedLibraryCatalog({
  builtInPinned = [],
  topics = [],
  packs = [],
  semanticClusters = [],
  sidxShards = [],
  audioTracks = [],
  artifacts = [],
  customNotes = [],
  b2BaseUrl = "",
} = {}) {
  const items = [];
  const seenIds = new Set();
  const cleanB2 = String(b2BaseUrl || "").trim().replace(/\/+$/, "");

  const pushItem = entry => {
    if (!entry || !entry.id || seenIds.has(entry.id)) return;
    seenIds.add(entry.id);
    const originMeta = LIBRARY_ORIGIN_META[entry.origin] || LIBRARY_ORIGIN_META.local;
    const sizeKb = Math.max(1, Math.round(Number(entry.sizeKb || 0) || Math.ceil(String(entry.inlineText || "").length / 1024) || 1));
    const searchText = [
      entry.title,
      entry.kindLabel,
      originMeta.label,
      entry.subject,
      entry.summary,
      String(entry.inlineText || "").slice(0, 800),
      entry.url,
      entry.relPath,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    items.push({
      ...entry,
      originLabel: originMeta.label,
      sizeKb,
      searchText,
    });
  };

  // 1. Custom User Notes (Local)
  for (const rawNote of Array.isArray(customNotes) ? customNotes : []) {
    const note = normalizeCustomLibraryNote(rawNote);
    if (!note) continue;
    pushItem({
      id: note.id.startsWith("lib-note-") ? note.id : `lib-note-${note.id}`,
      noteId: note.id,
      title: note.title,
      filterGroup: "custom",
      kindLabel: "Custom Note",
      origin: "local",
      subject: note.subject,
      sizeKb: Math.max(1, Math.round(note.content.length / 1024)),
      summary: note.content.replace(/\s+/g, " ").slice(0, 150),
      url: "",
      b2Url: "",
      relPath: "",
      inlineText: `# ${note.title}\n\n${note.content}`,
      pinnable: true,
      deletable: true,
      artifactId: "",
    });
  }

  // 2. Workspace & Seed Artifacts (Local)
  for (const art of Array.isArray(artifacts) ? artifacts : []) {
    if (!art || !art.id || !art.content) continue;
    const typeLabel = art.type === "table" ? "Table Artifact" : art.type === "html" ? "HTML Artifact" : "Markdown Artifact";
    pushItem({
      id: `lib-art-${art.id}`,
      artifactId: art.id,
      title: art.title || "Study Artifact",
      filterGroup: "artifacts",
      kindLabel: typeLabel,
      origin: "local",
      subject: art.sourceLabel || "Workspace",
      sizeKb: Math.max(1, Math.round(String(art.content || "").length / 1024)),
      summary: String(art.content || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 140),
      url: "",
      b2Url: "",
      relPath: "",
      inlineText: `# ${art.title || "Artifact"}\n\n${String(art.content || "")}`,
      pinnable: true,
      deletable: false,
    });
  }

  // 3. Built-in Pinned Core Catalog (L1 Mastery / Daily Brief / Weak Radar)
  for (const pin of Array.isArray(builtInPinned) ? builtInPinned : []) {
    if (!pin || !pin.id) continue;
    pushItem({
      id: pin.id,
      title: pin.title || "Core Study Document",
      filterGroup: "mastery",
      kindLabel: pin.category || "Core Doc",
      origin: "local",
      subject: "core",
      sizeKb: Math.max(1, Math.round(String(pin.text || "").length / 1024)),
      summary: String(pin.text || "").replace(/\s+/g, " ").slice(0, 140),
      url: "",
      b2Url: "",
      relPath: "",
      inlineText: String(pin.text || ""),
      pinnable: true,
      deletable: false,
      artifactId: "",
    });
  }

  // 4. Topics (L1 Mastery + L2 Digest continuity packs)
  for (const t of Array.isArray(topics) ? topics : []) {
    if (!t || !t.topic_key) continue;
    const primaryUrl = t.l1_url || (Array.isArray(t.l2_urls) && t.l2_urls[0]) || (Array.isArray(t.resume_urls) && t.resume_urls[0]) || "";
    const origin = classifyLibraryStorageOrigin({ url: primaryUrl, relPath: t.l1_rel_path || "", urls: t.resume_urls });
    pushItem({
      id: `lib-topic-${t.topic_key}`,
      title: `${t.title || t.topic_slug} (L1 Mastery + L2 Digest)`,
      filterGroup: "mastery",
      kindLabel: "L1 + L2 Topic",
      origin,
      subject: t.subject_label || t.subject || "Study",
      sizeKb: Math.max(1, Math.round((Number(t.est_tokens_k || 2) * 4))),
      summary: `${t.sessions_count || 0} session(s) · ${t.parts_count || 0} part(s) · ~${t.est_tokens_k || 1}K tok`,
      url: primaryUrl,
      b2Url: "",
      relPath: t.l1_rel_path || "",
      inlineText: "",
      pinnable: Boolean(primaryUrl || t.l1_rel_path),
      deletable: false,
      artifactId: "",
    });
  }

  // 5. KB Study Packs & Offloaded Cold B2 Packs
  for (const p of Array.isArray(packs) ? packs : []) {
    if (!p) continue;
    const primaryUrl = (Array.isArray(p.urls) && p.urls[0]) || p.index_url || p.url || "";
    const b2Url = p.b2_url || (cleanB2 && /_ai_bundles\/cold\//i.test(primaryUrl) ? `${cleanB2}/${primaryUrl.replace(/^.*\/(_ai_bundles\/.+)$/, "$1")}` : "");
    const origin = classifyLibraryStorageOrigin({
      url: primaryUrl,
      b2Url,
      storage: p.storage,
      urls: p.urls,
    });
    const isB2 = origin === "b2";
    const kindLabel = isB2
      ? "Cold Pack (B2)"
      : p.subject === "distilled"
      ? "L2 Digest"
      : "KB Study Pack";
    const topicsPreview = Array.isArray(p.file_titles) && p.file_titles.length
      ? p.file_titles.slice(0, 3).join(", ") + (p.file_titles.length > 3 ? ` (+${p.file_titles.length - 3} more)` : "")
      : `${(p.urls || []).length} URL(s) · ${(p.files || []).length} file(s)`;
    const relMatch = String(primaryUrl || "").match(/\/(_ai_bundles\/.+)$/);
    pushItem({
      id: `lib-pack-${p.id || p.title || items.length}`,
      title: p.title || "Study Pack",
      filterGroup: isB2 ? "b2" : "mastery",
      kindLabel,
      origin,
      subject: p.subject || "Study",
      sizeKb: Math.max(1, Math.round(Number(p.kb || 1))),
      summary: topicsPreview,
      url: primaryUrl,
      b2Url,
      relPath: relMatch ? relMatch[1] : "",
      inlineText: "",
      pinnable: Boolean(primaryUrl || b2Url),
      deletable: false,
      artifactId: "",
    });
  }

  // 6. Audio Briefings & Transcripts (Cloudflare -> B2)
  for (const tr of Array.isArray(audioTracks) ? audioTracks : []) {
    if (!tr || !tr.id) continue;
    const origin = classifyLibraryStorageOrigin({
      url: tr.raw_url || tr.pages_path || "",
      b2Url: tr.b2_url || "",
      relPath: tr.rel_path || "",
      storage: tr.storage || "b2",
    });
    const transcriptMd = buildAudioTranscriptMarkdown(tr);
    pushItem({
      id: `lib-audio-${tr.id}`,
      title: tr.title || tr.label || "Audio Briefing",
      filterGroup: "b2",
      kindLabel: "Audio Transcript",
      origin,
      subject: tr.kind === "interview" ? "Interview" : "Daily Briefing",
      sizeKb: Math.max(1, Math.round(Number(tr.size_kb || 1))),
      summary: `${tr.date || ""} · ${Array.isArray(tr.transcript) ? `${tr.transcript.length} transcript turns` : tr.label || "Audio briefing"}`.replace(/^ · /, ""),
      url: tr.b2_url || tr.raw_url || "",
      b2Url: tr.b2_url || "",
      relPath: tr.rel_path || tr.pages_path || "",
      inlineText: transcriptMd,
      pinnable: Boolean(transcriptMd),
      deletable: false,
      artifactId: "",
    });
  }

  // 7. Semantic Clusters & sidx Mini Search Catalogs
  for (const cl of Array.isArray(semanticClusters) ? semanticClusters : []) {
    if (!cl || !cl.cluster_id) continue;
    const primaryUrl = cl.url || (Array.isArray(cl.urls) && cl.urls[0]) || "";
    const origin = classifyLibraryStorageOrigin({ url: primaryUrl, urls: cl.urls });
    const relMatch = String(primaryUrl || "").match(/\/(_ai_bundles\/.+)$/);
    const concepts = Array.isArray(cl.concepts) ? cl.concepts.slice(0, 6).join(", ") : "";
    const inlineFallback = `# Semantic Cluster: ${cl.label || cl.cluster_id}\nSubjects: ${(cl.subjects || []).join(", ")}\nConcepts: ${(cl.concepts || []).join(", ")}\nDocs:\n${(cl.doc_ids || []).map(d => `- ${d}`).join("\n")}`;
    pushItem({
      id: `lib-cluster-${cl.cluster_id}`,
      title: cl.label || `Cluster ${cl.cluster_id}`,
      filterGroup: "clusters",
      kindLabel: "Semantic Cluster",
      origin,
      subject: Array.isArray(cl.subjects) && cl.subjects[0] ? cl.subjects[0] : "Semantic",
      sizeKb: Math.max(1, Number(cl.size || 1) * 2),
      summary: concepts || `${cl.size || 0} linked doc(s)`,
      url: primaryUrl,
      b2Url: "",
      relPath: relMatch ? relMatch[1] : "",
      inlineText: inlineFallback,
      pinnable: true,
      deletable: false,
      artifactId: "",
    });
  }

  for (const sh of Array.isArray(sidxShards) ? sidxShards : []) {
    if (!sh || (!sh.url && !sh.label)) continue;
    const origin = classifyLibraryStorageOrigin({ url: sh.url || "" });
    const relMatch = String(sh.url || "").match(/\/(_ai_bundles\/.+)$/);
    pushItem({
      id: `lib-sidx-${(sh.id || sh.label || "shard").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: `sidx Mini Catalog: ${sh.label || sh.id}`,
      filterGroup: "clusters",
      kindLabel: "sidx Catalog",
      origin,
      subject: sh.label || "Catalog",
      sizeKb: Math.max(1, Math.round(Number(sh.kb || 1))),
      summary: `${sh.range || "Topic index"} · 20-URL router catalog`,
      url: sh.url || "",
      b2Url: "",
      relPath: relMatch ? relMatch[1] : "",
      inlineText: "",
      pinnable: Boolean(sh.url),
      deletable: false,
      artifactId: "",
    });
  }

  return items;
}

export function filterUnifiedLibrary(items = [], { filterGroup = "all", origin = "all", query = "" } = {}) {
  const list = Array.isArray(items) ? items : [];
  const g = LIBRARY_FILTER_GROUPS.includes(filterGroup) ? filterGroup : "all";
  const o = origin && LIBRARY_ORIGIN_META[origin] ? origin : "all";
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return list.filter(it => {
    if (!it) return false;
    if (g !== "all" && it.filterGroup !== g) return false;
    if (o !== "all" && it.origin !== o) return false;
    if (tokens.length) {
      const hay = it.searchText || `${it.title || ""} ${it.kindLabel || ""} ${it.subject || ""} ${it.summary || ""}`.toLowerCase();
      for (const tok of tokens) {
        if (!hay.includes(tok)) return false;
      }
    }
    return true;
  });
}

export function formatLibraryOriginStats(items = []) {
  const list = Array.isArray(items) ? items : [];
  const stats = {
    total: list.length,
    local: 0,
    github: 0,
    b2: 0,
    mastery: 0,
    clusters: 0,
    artifacts: 0,
    custom: 0,
  };
  for (const it of list) {
    if (!it) continue;
    if (it.origin === "local") stats.local += 1;
    else if (it.origin === "b2") stats.b2 += 1;
    else if (it.origin === "github") stats.github += 1;

    if (it.filterGroup === "mastery") stats.mastery += 1;
    else if (it.filterGroup === "b2") stats.b2 = stats.b2; // origin & group tracked separately
    if (it.filterGroup === "clusters") stats.clusters += 1;
    else if (it.filterGroup === "artifacts") stats.artifacts += 1;
    else if (it.filterGroup === "custom") stats.custom += 1;
  }
  stats.b2Group = list.filter(it => it?.filterGroup === "b2").length;
  return stats;
}

// =========================================================================
// Phase 7: Targeted Dynamic Retrieval & Context Window Optimization
// =========================================================================

const SLASH_NO_SEARCH_CMDS = new Set(["resolve", "fork"]);

export function normalizeDynamicDraftQuery(rawText = "") {
  const trimmed = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!trimmed) {
    return {
      raw: "",
      retrieveQuery: "",
      expandedQuery: "",
      slashCmd: "chat",
      isSlashCommand: false,
      shouldFastRetrieve: false,
      shouldHybridRetrieve: false,
      tokens: [],
      effectiveLen: 0,
    };
  }

  const parsed = parseSlashCommand(trimmed);
  const isSlashCommand = parsed.cmd !== "chat";
  if (isSlashCommand && SLASH_NO_SEARCH_CMDS.has(parsed.cmd)) {
    return {
      raw: trimmed,
      retrieveQuery: "",
      expandedQuery: "",
      slashCmd: parsed.cmd,
      isSlashCommand: true,
      shouldFastRetrieve: false,
      shouldHybridRetrieve: false,
      tokens: [],
      effectiveLen: 0,
    };
  }

  const candidateText = isSlashCommand ? parsed.arg : trimmed;
  if (!candidateText || (isSlashCommand && candidateText.length < 2)) {
    return {
      raw: trimmed,
      retrieveQuery: "",
      expandedQuery: "",
      slashCmd: parsed.cmd,
      isSlashCommand,
      shouldFastRetrieve: false,
      shouldHybridRetrieve: false,
      tokens: [],
      effectiveLen: 0,
    };
  }

  const expandedQuery = candidateText
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const compactKey = candidateText.replace(/\s+/g, " ").trim();
  const tokens = expandedQuery
    .toLowerCase()
    .split(/[^a-z0-9.%]+/)
    .filter(t => t.length >= 2 || /\d/.test(t));
  const alnumOnly = expandedQuery.replace(/[^a-zA-Z0-9]/g, "");
  const effectiveLen = alnumOnly.length;

  return {
    raw: trimmed,
    retrieveQuery: compactKey,
    expandedQuery,
    slashCmd: parsed.cmd,
    isSlashCommand,
    shouldFastRetrieve: effectiveLen >= 2,
    shouldHybridRetrieve: effectiveLen >= 4 || tokens.length >= 2,
    tokens,
    effectiveLen,
  };
}

export function computeAdaptiveContextBudget(queryText = "", candidates = [], opts = {}) {
  const norm = normalizeDynamicDraftQuery(queryText);
  const hasPinned = Boolean(opts.hasPinned);
  const pinnedChars = Math.max(0, Number(opts.pinnedChars || 0));
  const isBtw = norm.slashCmd === "btw" || opts.intent === "side";
  const hasCandidates = Array.isArray(candidates) && candidates.length > 0;

  if (isBtw) {
    return {
      tier: "side_compact",
      maxChars: Math.max(9000, Math.min(18000, pinnedChars + 9000)),
      perDocChars: 2800,
      perTopicRollupChars: 4200,
      perPinnedChars: 8000,
      maxRetrievedPacks: 3,
      minRelativeScore: 0.4,
    };
  }

  const isNarrowTarget =
    norm.tokens.length >= 2 ||
    norm.effectiveLen >= 8 ||
    /[0-9_%/]/.test(norm.retrieveQuery);

  if (norm.retrieveQuery && isNarrowTarget) {
    return {
      tier: "targeted",
      maxChars: Math.max(16000, Math.min(30000, (hasPinned ? Math.min(pinnedChars, 14000) : 0) + 16000)),
      perDocChars: 2800,
      perTopicRollupChars: 4800,
      perPinnedChars: 11000,
      maxRetrievedPacks: 3,
      minRelativeScore: hasCandidates ? 0.35 : 0.3,
    };
  }

  if (norm.retrieveQuery) {
    return {
      tier: "focused",
      maxChars: Math.max(20000, Math.min(34000, (hasPinned ? Math.min(pinnedChars, 14000) : 0) + 20000)),
      perDocChars: 3800,
      perTopicRollupChars: 6000,
      perPinnedChars: 12000,
      maxRetrievedPacks: 4,
      minRelativeScore: 0.25,
    };
  }

  return {
    tier: "broad",
    maxChars: 36000,
    perDocChars: 5200,
    perTopicRollupChars: 8000,
    perPinnedChars: 14000,
    maxRetrievedPacks: 5,
    minRelativeScore: 0,
  };
}

export function selectTargetCandidatesForWindow(candidates = [], budget = {}) {
  const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [];
  if (!list.length) return [];
  const maxPacks = Math.max(1, Number(budget.maxRetrievedPacks || 4));
  const minRel = Math.max(0, Math.min(0.85, Number(budget.minRelativeScore || 0)));
  const getScore = c => Number(c?.rrf || c?.score || c?.bm || c?.chamfer || 0);
  const topScore = getScore(list[0]);

  const kept = [];
  for (let i = 0; i < list.length && kept.length < maxPacks; i++) {
    const c = list[i];
    if (i === 0 || c?.llmVerified || minRel <= 0 || topScore <= 0) {
      kept.push(c);
      continue;
    }
    if (getScore(c) >= topScore * minRel) {
      kept.push(c);
    }
  }
  return kept;
}

export function createDynamicRetrievalController({
  runRetrieve,
  onUpdate,
  onPhaseChange,
  fastDebounceMs = 130,
  hybridDebounceMs = 380,
  setTimeoutFn = globalThis.setTimeout.bind(globalThis),
  clearTimeoutFn = globalThis.clearTimeout.bind(globalThis),
} = {}) {
  if (typeof runRetrieve !== "function") {
    throw new Error("createDynamicRetrievalController requires runRetrieve function");
  }

  let seq = 0;
  let fastTimer = null;
  let hybridTimer = null;
  let activeAbort = null;
  let activePromise = null;
  let settledKey = "";
  let settledSnapshot = null;
  let currentKey = "";
  let currentMeta = { draftText: "", topicScope: "", pinSig: "" };
  let phase = "idle";
  let lastError = "";
  let disposed = false;

  const setPhase = nextPhase => {
    phase = nextPhase;
    if (typeof onPhaseChange === "function") {
      onPhaseChange({
        phase,
        seq,
        key: currentKey,
        draftText: currentMeta.draftText,
        topicScope: currentMeta.topicScope,
        settledKey,
        hasSettledSnapshot: Boolean(settledSnapshot && settledKey === currentKey),
        error: lastError,
      });
    }
  };

  const clearTimers = () => {
    if (fastTimer !== null) {
      clearTimeoutFn(fastTimer);
      fastTimer = null;
    }
    if (hybridTimer !== null) {
      clearTimeoutFn(hybridTimer);
      hybridTimer = null;
    }
  };

  const abortInFlight = () => {
    if (activeAbort) {
      try {
        activeAbort.abort();
      } catch {}
      activeAbort = null;
    }
  };

  const buildKey = (draftText, topicScope, pinSig) => {
    const norm = normalizeDynamicDraftQuery(draftText);
    return `${norm.retrieveQuery}::${String(topicScope || "").trim()}::${String(pinSig || "").trim()}`;
  };

  const executeRun = async ({ rawText, topicScope, pinSig, mode, mySeq, targetKey }) => {
    abortInFlight();
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    activeAbort = ctrl;
    const signal = ctrl ? ctrl.signal : null;
    setPhase(mode === "fast" ? "fast" : "hybrid");

    const promise = (async () => {
      try {
        const result = await runRetrieve(rawText, topicScope, {
          mode,
          signal,
          seq: mySeq,
        });
        if (disposed || mySeq !== seq || signal?.aborted || currentKey !== targetKey) {
          return { stale: true, result: null };
        }
        lastError = "";
        const norm = normalizeDynamicDraftQuery(rawText);
        if (mode === "hybrid" || (!norm.shouldHybridRetrieve && !topicScope)) {
          settledKey = targetKey;
          settledSnapshot = result;
          setPhase("ready");
        } else {
          setPhase("fast_ready");
        }
        if (typeof onUpdate === "function") {
          onUpdate(result, { mode, seq: mySeq, key: targetKey, final: mode === "hybrid" });
        }
        return { stale: false, result };
      } catch (err) {
        if (disposed || signal?.aborted || err?.name === "AbortError" || mySeq !== seq) {
          return { stale: true, result: null };
        }
        lastError = String(err?.message || "Retrieval update failed");
        setPhase("error");
        return { stale: false, error: err, result: null };
      } finally {
        if (activeAbort === ctrl) activeAbort = null;
      }
    })();

    activePromise = { promise, mode, key: targetKey, seq: mySeq };
    return promise;
  };

  const onDraftChange = (rawText = "", { topicScope = "", pinSig = "", immediate = false } = {}) => {
    if (disposed) return null;
    const norm = normalizeDynamicDraftQuery(rawText);
    const targetKey = buildKey(rawText, topicScope, pinSig);
    const sameDraft = targetKey === currentKey;

    currentMeta = { draftText: String(rawText || ""), topicScope: String(topicScope || ""), pinSig: String(pinSig || "") };

    if (sameDraft && settledSnapshot && settledKey === targetKey && !immediate) {
      setPhase("ready");
      return { reused: true, key: targetKey };
    }

    currentKey = targetKey;
    seq += 1;
    const mySeq = seq;
    clearTimers();
    abortInFlight();

    if (!norm.shouldFastRetrieve && !immediate) {
      if (!topicScope) {
        setPhase("typing_short");
      }
      if (!norm.raw || (!norm.shouldFastRetrieve && norm.isSlashCommand)) {
        return executeRun({ rawText: "", topicScope, pinSig, mode: "fast", mySeq, targetKey });
      }
      if (topicScope) {
        fastTimer = setTimeoutFn(() => {
          fastTimer = null;
          if (disposed || mySeq !== seq || currentKey !== targetKey) return;
          executeRun({ rawText: "", topicScope, pinSig, mode: "fast", mySeq, targetKey });
        }, fastDebounceMs);
      }
      return { scheduled: Boolean(topicScope), key: targetKey, seq: mySeq };
    }

    if (immediate) {
      return executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, mode: "hybrid", mySeq, targetKey });
    }

    setPhase("typing");
    fastTimer = setTimeoutFn(() => {
      fastTimer = null;
      if (disposed || mySeq !== seq || currentKey !== targetKey) return;
      executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, mode: "fast", mySeq, targetKey });
    }, fastDebounceMs);

    if (norm.shouldHybridRetrieve || topicScope) {
      hybridTimer = setTimeoutFn(() => {
        hybridTimer = null;
        if (disposed || mySeq !== seq || currentKey !== targetKey) return;
        executeRun({ rawText: norm.retrieveQuery, topicScope, pinSig, mode: "hybrid", mySeq, targetKey });
      }, hybridDebounceMs);
    }

    return { scheduled: true, key: targetKey, seq: mySeq };
  };

  const ensureReadyForSubmit = async (rawText = "", { topicScope = "", pinSig = "", forceFresh = false } = {}) => {
    const norm = normalizeDynamicDraftQuery(rawText);
    const effectiveQuery = norm.retrieveQuery || "";
    const targetKey = buildKey(rawText, topicScope, pinSig);

    if (!forceFresh && settledSnapshot && settledKey === targetKey) {
      return settledSnapshot;
    }

    if (
      !forceFresh &&
      activePromise &&
      activePromise.mode === "hybrid" &&
      activePromise.key === targetKey &&
      activePromise.seq === seq
    ) {
      const awaited = await activePromise.promise;
      if (!awaited?.stale && awaited?.result) {
        return awaited.result;
      }
    }

    currentMeta = { draftText: String(rawText || ""), topicScope: String(topicScope || ""), pinSig: String(pinSig || "") };
    currentKey = targetKey;
    seq += 1;
    const mySeq = seq;
    clearTimers();
    abortInFlight();

    const mode = effectiveQuery || topicScope ? "hybrid" : "fast";
    const runRes = await executeRun({ rawText: effectiveQuery, topicScope, pinSig, mode, mySeq, targetKey });
    if (runRes?.result) return runRes.result;
    if (settledSnapshot && settledKey === targetKey) return settledSnapshot;
    return runRetrieve(effectiveQuery, topicScope, { mode, seq: mySeq });
  };

  const invalidate = () => {
    settledKey = "";
    settledSnapshot = null;
    clearTimers();
    abortInFlight();
  };

  const dispose = () => {
    disposed = true;
    clearTimers();
    abortInFlight();
  };

  return {
    onDraftChange,
    ensureReadyForSubmit,
    invalidate,
    dispose,
    getState: () => ({
      seq,
      phase,
      currentKey,
      settledKey,
      hasSettledSnapshot: Boolean(settledSnapshot),
      lastError,
    }),
  };
}

// =========================================================================
// Phase 8: Cloudflare Edge Workspace, Live WS, Pinning, Alerts & Split View
// =========================================================================

export function isWorkersDevOrigin(originOrUrl = "") {
  const s = String(originOrUrl || "").trim();
  if (!s) return false;
  try {
    const parsed = new URL(s.includes("://") ? s : `https://${s}`);
    return parsed.protocol === "https:" && /\.workers\.dev$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function resolveEdgeApiEndpoints(rawRelayUrl = "", locationOrigin = "") {
  const explicit = normalizeEdgeRelayUrl(rawRelayUrl);
  const autoDetected = Boolean(!explicit && isWorkersDevOrigin(locationOrigin));
  const candidate = explicit || (autoDetected ? normalizeEdgeRelayUrl(locationOrigin) : "");
  if (!candidate) return null;

  const base = candidate.replace(/\/(?:api\/(?:project|edge))$/i, "");
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  const origin = parsed.origin;
  const wsOrigin = origin.replace(/^http/i, "ws");

  return {
    origin,
    wsOrigin,
    autoDetected,
    healthUrl: `${origin}/api/edge/health`,
    stateUrl: `${origin}/api/edge/state`,
    syncUrl: `${origin}/api/edge/sync`,
    wsTicketUrl: `${origin}/api/edge/ws-ticket`,
    wsUrl: (ticket, clientId = "") => {
      const qs = new URLSearchParams({ ticket: String(ticket || "") });
      if (clientId) qs.set("clientId", String(clientId));
      return `${wsOrigin}/api/edge/ws?${qs.toString()}`;
    },
    pinThreadUrl: threadId => `${origin}/api/edge/threads/${encodeURIComponent(String(threadId || ""))}/pin`,
    notificationsReadUrl: `${origin}/api/edge/notifications/read`,
    remindersUrl: `${origin}/api/edge/reminders`,
    reminderDeleteUrl: reminderId => `${origin}/api/edge/reminders/${encodeURIComponent(String(reminderId || ""))}`,
    sharesUrl: `${origin}/api/edge/shares`,
    shareDeleteUrl: token => `${origin}/api/edge/shares/${encodeURIComponent(String(token || ""))}`,
    vaultSnapshotUrl: `${origin}/api/edge/vault/snapshot`,
    vaultNotesUrl: `${origin}/api/edge/vault/notes`,
    vaultTracksUrl: `${origin}/api/edge/vault/tracks`,
    jobsUrl: `${origin}/api/project/jobs`,
  };
}

export function mergeCloudAndLocalWorkspaceState(localState = {}, cloudState = {}) {
  const local = localState && typeof localState === "object" ? localState : {};
  const cloud = cloudState && typeof cloudState === "object" ? cloudState : {};

  const localThreads = (Array.isArray(local.threads) ? local.threads : []).map(ensureThreadSchema);
  const cloudThreads = (Array.isArray(cloud.threads) ? cloud.threads : []).map(ensureThreadSchema);

  const mergedById = new Map();
  for (const th of cloudThreads) {
    mergedById.set(th.id, th);
  }
  for (const lth of localThreads) {
    const cth = mergedById.get(lth.id);
    if (!cth) {
      mergedById.set(lth.id, lth);
      continue;
    }
    const lNodes = Array.isArray(lth.nodes) ? lth.nodes.length : 0;
    const cNodes = Array.isArray(cth.nodes) ? cth.nodes.length : 0;
    const lUpdated = String(lth.updatedAt || "");
    const cUpdated = String(cth.updatedAt || "");
    if (lNodes > cNodes || (lNodes === cNodes && lUpdated > cUpdated)) {
      mergedById.set(lth.id, lth);
    } else if (lNodes === cNodes && lUpdated === cUpdated) {
      mergedById.set(lth.id, { ...cth, pinned: Boolean(cth.pinned || lth.pinned) });
    }
  }

  const threads = ensureCoordinatorThread(Array.from(mergedById.values())).slice(0, 24);
  const activeCandidate = String(local.activeThreadId || cloud.activeThreadId || "");
  const activeThreadId = threads.some(t => t.id === activeCandidate)
    ? activeCandidate
    : (threads[0]?.id || "thread-coordinator");

  const pinnedIds = Array.from(
    new Set([
      ...(Array.isArray(cloud.pinnedIds) ? cloud.pinnedIds : []),
      ...(Array.isArray(local.pinnedIds) ? local.pinnedIds : []),
    ].map(x => String(x || "").trim()).filter(Boolean))
  );

  const cloudNotes = Array.isArray(cloud.customNotes) ? cloud.customNotes : [];
  const localNotes = Array.isArray(local.customNotes) ? local.customNotes : [];
  const noteMap = new Map();
  for (const raw of [...cloudNotes, ...localNotes]) {
    const clean = normalizeCustomLibraryNote(raw);
    if (clean && !noteMap.has(clean.id)) {
      noteMap.set(clean.id, clean);
    }
  }
  const customNotes = Array.from(noteMap.values()).slice(0, 40);

  const localMemLines = String(local.projectMemory || "").split("\n").map(s => s.trim()).filter(Boolean);
  const cloudMem = String(cloud.projectMemory || "").trim();
  const projectMemory = cloudMem
    ? mergeProjectMemory(cloudMem, localMemLines)
    : String(local.projectMemory || "").trim();

  const instructions = String(cloud.instructions || "").trim() || String(local.instructions || "").trim();
  const roleRouting = cloud.roleRouting && typeof cloud.roleRouting === "object"
    ? normalizeRoleRouting(cloud.roleRouting)
    : (local.roleRouting && typeof local.roleRouting === "object" ? normalizeRoleRouting(local.roleRouting) : null);

  return {
    threads,
    activeThreadId,
    pinnedIds,
    customNotes,
    projectMemory,
    instructions,
    roleRouting,
    btwEphemeral: typeof cloud.btwEphemeral === "boolean" ? cloud.btwEphemeral : Boolean(local.btwEphemeral),
  };
}

export function parseReminderPresetMs(presetKey = "15m", nowMs = Date.now()) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const key = String(presetKey || "").trim().toLowerCase();
  if (key === "15m") {
    const delayMs = 15 * 60_000;
    return { delayMs, fireAtMs: now + delayMs, label: "In 15 min" };
  }
  if (key === "1h") {
    const delayMs = 60 * 60_000;
    return { delayMs, fireAtMs: now + delayMs, label: "In 1 hour" };
  }
  if (key === "3h") {
    const delayMs = 3 * 60 * 60_000;
    return { delayMs, fireAtMs: now + delayMs, label: "In 3 hours" };
  }
  if (key === "tomorrow_7am") {
    const d = new Date(now);
    d.setHours(7, 0, 0, 0);
    if (d.getTime() <= now + 60_000) {
      d.setDate(d.getDate() + 1);
    }
    const fireAtMs = d.getTime();
    return { delayMs: Math.max(60_000, fireAtMs - now), fireAtMs, label: "Next 7:00 AM" };
  }
  const mins = Number.parseInt(key, 10);
  if (Number.isFinite(mins) && mins >= 1 && mins <= 10_080) {
    const delayMs = mins * 60_000;
    return { delayMs, fireAtMs: now + delayMs, label: `In ${mins} min` };
  }
  const fallback = 15 * 60_000;
  return { delayMs: fallback, fireAtMs: now + fallback, label: "In 15 min" };
}

export function sortNotificationsNewestFirst(list = []) {
  return (Array.isArray(list) ? list : [])
    .filter(n => n && typeof n === "object" && n.id)
    .slice()
    .sort((a, b) => {
      const ta = Date.parse(a.createdAt || "") || 0;
      const tb = Date.parse(b.createdAt || "") || 0;
      return tb - ta;
    });
}

export function formatNotificationTimeLabel(isoStr = "", nowMs = Date.now()) {
  const ts = Date.parse(String(isoStr || ""));
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return String(isoStr).slice(0, 10);
}

export function resolveSplitPaneThread(threads = [], primaryThreadId = "", preferredSplitId = "") {
  const list = Array.isArray(threads) ? threads : [];
  if (list.length < 2) return null;
  if (preferredSplitId && preferredSplitId !== primaryThreadId) {
    const found = list.find(t => t.id === preferredSplitId);
    if (found) return found;
  }
  const primary = list.find(t => t.id === primaryThreadId);
  if (primary?.role !== "coordinator") {
    const coord = list.find(t => t.role === "coordinator" && t.id !== primaryThreadId);
    if (coord) return coord;
  }
  return list.find(t => t.id !== primaryThreadId) || null;
}

const VALID_WORKERS_DEV_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.workers\.dev$/i;
const VALID_EDGE_RELAY_PATH_RE = /^\/api\/(?:edge\/|project\/jobs(?:\/[a-zA-Z0-9_-]{4,64}(?:\/cancel)?)?$|project\/health$)/;

export function validateEdgeRelayTargetUrl(rawUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return { ok: false, error: "Target URL is required." };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, error: "Invalid target URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Edge relay only permits https:// URLs." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Credentials in URL are not allowed." };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "Custom ports are not allowed on Edge relay." };
  }
  const host = String(parsed.hostname || "").toLowerCase();
  if (!VALID_WORKERS_DEV_HOST_RE.test(host)) {
    return { ok: false, error: "Edge relay only permits *.workers.dev destinations." };
  }
  if (!VALID_EDGE_RELAY_PATH_RE.test(parsed.pathname || "")) {
    return { ok: false, error: "Target path must be an Edge Workspace or Background Jobs API route." };
  }
  return { ok: true, url: parsed.toString(), origin: parsed.origin, pathname: parsed.pathname };
}
