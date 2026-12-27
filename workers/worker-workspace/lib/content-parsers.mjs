export function parseMemoryNotes(rawText) {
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

export function mergeMemoryLines(existing, additions, maxChars = 6000) {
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

export function parseWaitTag(rawText) {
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

export function extractTrackTags(text) {
  const matches = String(text || "").match(/\[TRACK\s*\|[^\]\n]+\]/gi) || [];
  return Array.from(new Set(matches.map((t) => t.replace(/\s+/g, " ").trim())));
}

export function parseArtifacts(rawText, idPrefix = "art") {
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
