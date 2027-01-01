import { subjectLabel } from "../../research/studio/studio-core.js";

export interface LocalSearchCandidate {
  title: string;
  subject: string;
  subjectLabel: string;
  topicKey: string;
  url: string;
  urls: string[];
  resumeUrls?: string[];
  kind: "topic" | "pack" | "mastery";
  packName?: string;
  excerpt: string;
  score: number;
}

export interface LocalSearchGroup {
  label: string;
  items: LocalSearchCandidate[];
}

export interface LocalSearchCatalogInput {
  data: {
    topics?: any[];
    packs?: any[];
    mastery_docs?: any[];
  };
  query: string;
  subject?: string;
  topicKey?: string;
  tokens: string[];
  limit?: number;
}

function countTokenHits(haystack: string, tokens: string[]): number {
  let hits = 0;
  for (const tok of tokens) {
    if (tok && haystack.includes(tok)) hits += 1;
  }
  return hits;
}

function resolvePackUrls(pack: any): string[] {
  if (Array.isArray(pack?.urls) && pack.urls.length) {
    return pack.urls.filter(Boolean).map(String);
  }
  if (Array.isArray(pack?.index_urls) && pack.index_urls.length) {
    return pack.index_urls.filter(Boolean).map(String);
  }
  if (Array.isArray(pack?.resume_urls) && pack.resume_urls.length) {
    return pack.resume_urls.filter(Boolean).map(String);
  }
  return [];
}

function resolveTopicUrls(topic: any): string[] {
  if (Array.isArray(topic?.resume_urls) && topic.resume_urls.length) {
    return topic.resume_urls.filter(Boolean).map(String);
  }
  return topic?.l1_url ? [String(topic.l1_url)] : [];
}

function formatPackExcerpt(pack: any): string {
  const partsCount = Array.isArray(pack?.urls) ? pack.urls.length : 0;
  const kbVal = Number(pack?.kb);
  const label = pack?.subject_label || subjectLabel(pack?.subject || pack?.source_subject || "");
  const kind = String(pack?.kind || "").replace(/_/g, " ");
  const segments: string[] = [];
  if (partsCount > 0) segments.push(`Parts: ${partsCount}`);
  if (Number.isFinite(kbVal) && kbVal > 0) segments.push(`~${Math.round(kbVal)} KB`);
  if (label) segments.push(label);
  if (kind) segments.push(kind);
  return segments.join(" · ");
}

export function groupCatalogCandidatesBySubject(candidates: LocalSearchCandidate[]): LocalSearchGroup[] {
  const grouped = new Map<string, LocalSearchCandidate[]>();
  for (const item of candidates) {
    const label = String(item.subjectLabel || subjectLabel(item.subject || "") || "General");
    const bucket = grouped.get(label) || [];
    bucket.push(item);
    grouped.set(label, bucket);
  }
  return Array.from(grouped.entries()).map(([label, items]) => ({ label, items }));
}

export function filterLocalSearchCatalog(input: LocalSearchCatalogInput): LocalSearchCandidate[] {
  const { data, tokens, limit = 40 } = input;
  const query = String(input.query || "").trim();
  const qLower = query.toLowerCase();
  const subj = String(input.subject || "all-study");
  const tKey = String(input.topicKey || "");

  const candidates: LocalSearchCandidate[] = [];
  const seenUrls = new Set<string>();

  for (const t of data.topics || []) {
    if (subj !== "all-study" && t.subject !== subj) continue;
    if (tKey && t.topic_key !== tKey) continue;
    const titleStr = String(t.title || t.topic_key || "");
    const titleLower = titleStr.toLowerCase();
    const hay = `${titleStr} ${t.subject_label || ""} ${t.topic_key || ""}`.toLowerCase();
    const titleHits = countTokenHits(titleLower, tokens);
    const hits = countTokenHits(hay, tokens);
    if (!qLower || hits > 0 || hay.includes(qLower)) {
      const urls = resolveTopicUrls(t);
      const resumeUrls = Array.isArray(t.resume_urls) ? t.resume_urls.filter(Boolean).map(String) : [];
      const url = String(t.l1_url || urls[0] || "");
      if (url) seenUrls.add(url);
      candidates.push({
        title: titleStr,
        subject: String(t.subject || ""),
        subjectLabel: String(t.subject_label || ""),
        topicKey: String(t.topic_key || ""),
        url,
        urls: urls.length ? urls : url ? [url] : [],
        resumeUrls: resumeUrls.length ? resumeUrls : undefined,
        kind: "topic",
        excerpt: `Sessions: ${t.sessions_count || 1} · Parts: ${t.parts_count || 1} · ${t.subject_label || subjectLabel(t.subject || "")} · ~${t.est_tokens_k || 5}k tok`,
        score: qLower ? titleHits * 2 + hits + (titleLower.includes(qLower) ? 4 : hay.includes(qLower) ? 2 : 0) : 0,
      });
    }
  }

  for (const p of data.packs || []) {
    const pSubj = String(p.subject || "");
    const pSourceSubj = String(p.source_subject || "");
    if (subj !== "all-study" && pSubj !== subj && pSourceSubj !== subj) continue;
    if (tKey && p.topic_key !== tKey) continue;
    const urls = resolvePackUrls(p);
    const url = urls[0] || "";
    if (url && seenUrls.has(url)) continue;

    const titleStr = String(p.title || p.name || p.topic_key || "Context Pack");
    const titleLower = titleStr.toLowerCase();
    const fileTitles = Array.isArray(p.file_titles) ? p.file_titles.join(" ") : "";
    const metaHay = `${p.name || ""} ${pSubj} ${pSourceSubj} ${p.subject_label || ""} ${p.topic_key || ""} ${p.kind || ""}`.toLowerCase();
    const fullHay = `${titleLower} ${metaHay} ${fileTitles.toLowerCase()}`;
    const titleHits = countTokenHits(titleLower, tokens);
    const metaHits = countTokenHits(metaHay, tokens);
    const fullHits = countTokenHits(fullHay, tokens);

    if (!qLower || fullHits > 0 || fullHay.includes(qLower)) {
      if (url) seenUrls.add(url);
      const phraseBonus = qLower
        ? titleLower.includes(qLower)
          ? 4
          : metaHay.includes(qLower)
            ? 2
            : fullHay.includes(qLower)
              ? 1
              : 0
        : 0;
      const resumeUrls = Array.isArray(p.resume_urls) ? p.resume_urls.filter(Boolean).map(String) : [];
      candidates.push({
        title: titleStr,
        subject: pSubj || pSourceSubj,
        subjectLabel: String(p.subject_label || subjectLabel(pSubj || pSourceSubj)),
        topicKey: String(p.topic_key || ""),
        url,
        urls,
        resumeUrls: resumeUrls.length ? resumeUrls : undefined,
        kind: "pack",
        packName: p.name ? String(p.name) : undefined,
        excerpt: formatPackExcerpt(p),
        score: qLower ? titleHits * 2 + metaHits + fullHits + phraseBonus : 0,
      });
    }
  }

  for (const d of data.mastery_docs || []) {
    if (subj !== "all-study" && d.subject && d.subject !== subj) continue;
    if (tKey && d.topic_key && d.topic_key !== tKey) continue;
    const titleStr = String(d.title || d.topic_key || "Mastery Note");
    const titleLower = titleStr.toLowerCase();
    const hay = `${titleStr} ${d.content || d.md || ""}`.toLowerCase();
    const titleHits = countTokenHits(titleLower, tokens);
    const hits = countTokenHits(hay, tokens);
    if (!qLower || hits > 0 || hay.includes(qLower)) {
      const url = String(d.url || "");
      candidates.push({
        title: titleStr,
        subject: String(d.subject || ""),
        subjectLabel: String(d.subject_label || subjectLabel(d.subject || "")),
        topicKey: String(d.topic_key || ""),
        url,
        urls: url ? [url] : [],
        kind: "mastery",
        excerpt: String(d.content || d.md || "").slice(0, 260),
        score: qLower ? titleHits * 2 + hits + (titleLower.includes(qLower) ? 4 : hay.includes(qLower) ? 2 : 0) : 0,
      });
    }
  }

  if (qLower) {
    candidates.sort((a, b) => (b.score || 0) - (a.score || 0));
  }
  return candidates.slice(0, limit);
}
