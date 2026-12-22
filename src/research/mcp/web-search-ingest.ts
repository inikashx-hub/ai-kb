// Pure incremental SBI PO banking study index planner & PermArt MVCC delta builder.
// Zero Node/DOM globals — safe across Node.js, Workers, and browsers.

import {
  type BankingSyllabusMeta,
  type BankingSyllabusStage,
  type BankingSyllabusSubject,
  type SearchHit,
  type SemanticCiteClass,
  type UnifiedSearchHit,
  type WebAuthorityTier,
  type WebClaimVerdict,
  type WebClaimVerdictStatus,
  type WebSearchProvider,
  canonicalizeWebSearchUrl,
  computeContentFingerprint,
  extractBankingSyllabusMetadata,
  extractDomainFromUrl,
  sanitizeWebEvidenceField,
} from "./web-search-normalize.js";
import {
  computeExamMask,
  computeStageMask,
  computeSyllabusMask,
  decodeStageMask,
  decodeSyllabusMask,
  inferSyllabusNodesFromText,
  normalizeCurriculumExam,
} from "../data/search/curriculum.js";
import {
  buildQueryMuveraFDE,
  encodeSuccinctSparseFde,
} from "../data/search/succinct-flix.js";
import { dotFloat } from "../data/search/vectors-predicates.js";

export const LIVE_BANKING_WEB_SHARD_ID = "live-banking-web";
export const LIVE_BANKING_WEB_SHARD_KEY = "__general__::live-banking-web";
export const LIVE_BANKING_WEB_SHARD_PATH = "_ai_bundles/idx/sbi-po/live-banking-web.json";
export const LIVE_BANKING_WEB_SHARD_TITLE = "Live SBI PO Banking & Regulatory Web Index";

export interface BankingIndexShardItem {
  url: string;
  doc_id: string;
  session: string;
  kind: "web_circular" | "web_authority";
  doc_type: "l1_circular" | "l2_digest";
  granularity: "L1" | "L2";
  exam: "sbi-po";
  exam_mask?: number;
  subject: BankingSyllabusSubject;
  source_subject: BankingSyllabusSubject;
  stage: BankingSyllabusStage;
  stages: BankingSyllabusStage[];
  stage_mask: number;
  syllabus_nodes: string[];
  syllabus_mask: number;
  topic_key: string;
  title: string;
  is_kb_pattern: boolean;
  part_idx: number;
  total_parts: number;
  turn_range: string;
  date: string;
  effective_date?: string;
  circular_id?: string;
  provider: WebSearchProvider;
  domain: string;
  authority_tier: WebAuthorityTier;
  authority_score: number;
  fingerprint: string;
  kb: number;
  concepts: string[];
  subtypes: string[];
  hooks: string[];
  shifts: string[];
  outcome: string;
  archetypes: string[];
  questions: string[];
  numbers: string[];
  keywords: string[];
  body_tf: string;
  tok_len: number;
  sections: string[];
  summary: string;
  related: string[];
  syllabus_meta: BankingSyllabusMeta;
  delta_layer?: "web_verified_delta" | "authority_prefetched";
  base_concept_key?: string;
  base_topic_key?: string;
  base_title?: string;
  base_match_score?: number;
  verification_status?: WebClaimVerdictStatus;
  semantic_cite_class?: SemanticCiteClass;
  verification_confidence?: number;
  verified_claims?: string[];
  verified_at?: string;
  evidence_quote_span?: string;
  evidence_fingerprint?: string;
  source_backend?: string;
  vec?: number[];
  vec_dim?: number;
  muvera_fde?: { sf: string; k: number; dim: number };
  lsh_signature?: string;
  lsh_buckets?: number[];
  valid_from?: string;
  valid_to?: string | null;
  ingested_at?: string;
  supersedes_id?: string;
  superseded_by_id?: string;
  fact_key?: string;
  fact_value?: string;
  fact_unit?: string;
  is_current?: boolean;
  temporal_status?: "current" | "superseded" | "historical";
  prfFeatures?: { entities: string[] };
}

export interface BankingIndexStateEntry {
  docId: string;
  fingerprint: string;
  date: string;
  effectiveDate?: string;
  subject: BankingSyllabusSubject;
  stage?: BankingSyllabusStage;
  stageMask?: number;
  syllabusNodes?: string[];
  syllabusMask?: number;
  keywords: string[];
  authorityTier: WebAuthorityTier;
  verified?: boolean;
  hasEmbedding?: boolean;
  hasMuveraFde?: boolean;
  hasLsh?: boolean;
}

export interface BankingIndexExistingState {
  entriesByDocId?: Record<string, BankingIndexStateEntry>;
}

export interface BankingIndexIngestOptions {
  query?: string;
  nowIso?: string;
  reason?: string;
  requireOfficialFeedOrPrimary?: boolean;
  allowStandardWithSyllabusMeta?: boolean;
  fullTextByUrl?: Record<string, string>;
  maxTerms?: number;
}

export interface BankingIndexRejectedEntry {
  url: string;
  title: string;
  reason: string;
}

export interface BankingIndexSkippedEntry {
  docId: string;
  url: string;
  reason: "unchanged_fingerprint" | "older_revision" | "duplicate_in_batch";
}

export interface BankingIndexGeneralShardDescriptor {
  shard_key: string;
  shard_id: string;
  title: string;
  exams: string[];
  exam_mask: number;
  subjects: string[];
  stages: string[];
  stage_mask: number;
  syllabus_nodes: string[];
  syllabus_mask: number;
  min_date?: string;
  max_date?: string;
  idx_path: string;
  vecs_path: null;
  units_count: number;
  keywords: string[];
  delta_layer?: "web_verified_delta";
  verified_units_count?: number;
  embedded_units_count?: number;
  muvera_fde_count?: number;
  lsh_bucket_count?: number;
  slab_version?: number;
  consolidated_at?: string;
}

export interface BankingIndexIngestPlan {
  idxPath: string;
  shardId: string;
  upserts: BankingIndexShardItem[];
  skipped: BankingIndexSkippedEntry[];
  rejected: BankingIndexRejectedEntry[];
  nextEntriesByDocId: Record<string, BankingIndexStateEntry>;
  shardDescriptor: BankingIndexGeneralShardDescriptor;
  reason: string;
}

export type IngestibleWebHit = Partial<SearchHit> &
  Partial<Pick<UnifiedSearchHit, "sourceKind">> & {
    url?: string;
    title?: string;
    snippet?: string;
    promptPrfEntities?: string[];
    prfFeatures?: { entities?: string[] };
  };

const OFFICIAL_RSS_PROVIDERS = new Set<WebSearchProvider>([
  "rbi_rss",
  "sebi_rss",
  "pib_rss",
  "sbi_careers",
  "ibps_notices",
  "budget_releases",
]);

const INDEX_STOP_WORDS = new Set<string>([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "have",
  "will",
  "are",
  "was",
  "were",
  "been",
  "has",
  "had",
  "into",
  "over",
  "under",
  "about",
  "after",
  "before",
  "their",
  "there",
  "which",
  "while",
  "where",
  "when",
  "also",
  "more",
  "most",
  "such",
  "than",
  "then",
  "they",
  "them",
  "its",
  "not",
  "but",
  "can",
  "may",
  "all",
  "any",
  "one",
  "two",
  "new",
  "per",
  "via",
  "org",
  "gov",
  "http",
  "https",
  "www",
]);

const BANKING_NUMBER_RE =
  /(?:₹|rs\.?|inr)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:lakh|crore|cr|bn|billion|trillion)\b)?|\b\d+(?:\.\d+)?\s*(?:%|(?:bps|basis\s+points|crore|lakh|trillion|billion)\b)|\b20\d{2}(?:-\d{2})?\b/gi;

const AUTHORITY_TIER_RANK: Record<WebAuthorityTier, number> = {
  primary_authority: 3,
  official_reference: 2,
  standard: 1,
  low_trust_seo: 0,
};

function normalizeCircularSlug(raw = ""): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function normalizeIsoDate(raw = "", fallback = ""): string {
  const s = String(raw || "").trim();
  const isoMatch = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    const y = d.getUTCFullYear();
    if (y >= 1990 && y <= 2100) return d.toISOString().slice(0, 10);
  }
  const fbMatch = String(fallback || "").match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return fbMatch ? fbMatch[1] : new Date().toISOString().slice(0, 10);
}

export function extractBankingNumbers(text = "", limit = 24): string[] {
  const matches = String(text || "").match(BANKING_NUMBER_RE) || [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const clean = m.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

export function computeCompactBodyTf(
  text = "",
  maxTerms = 60
): { bodyTf: string; tokLen: number; keywords: string[]; numbers: string[] } {
  const cap = Math.max(8, Math.min(200, Math.floor(Number(maxTerms) || 60)));
  const cleaned = String(text || "").trim();
  const numbers = extractBankingNumbers(cleaned, 24);
  if (!cleaned) {
    return { bodyTf: "", tokLen: 0, keywords: [], numbers };
  }

  const rawTokens = cleaned.toLowerCase().match(/[a-z0-9]+(?:[.,%-][a-z0-9]+)*%?/g) || [];
  const counts = new Map<string, number>();
  let tokLen = 0;
  for (const tok of rawTokens) {
    const t = String(tok || "").replace(/^[^a-z0-9]+|[^a-z0-9%]+$/g, "").toLowerCase();
    if (!t || t.length < 2 || INDEX_STOP_WORDS.has(t)) continue;
    tokLen += 1;
    counts.set(t, (counts.get(t) || 0) + 1);
  }

  const ranked = Array.from(counts.entries()).sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
  );
  const top = ranked.slice(0, cap);
  const bodyTf = top.map(([term, count]) => (count > 1 ? `${term}*${count}` : term)).join(" ");
  const keywords = top.slice(0, 24).map(([term]) => term);
  return { bodyTf, tokLen, keywords, numbers };
}

export function resolveHitSyllabusMeta(
  hit: IngestibleWebHit,
  query = ""
): BankingSyllabusMeta | undefined {
  if (hit.syllabusMeta && hit.syllabusMeta.exam === "sbi-po") {
    return hit.syllabusMeta;
  }
  return extractBankingSyllabusMetadata({
    query,
    title: String(hit.title || ""),
    snippet: String(hit.snippet || ""),
    url: String(hit.url || ""),
    domain: String(hit.domain || ""),
    publishedAt: String(hit.publishedAt || hit.publishedDate || ""),
    provider: hit.provider,
  });
}

export function inferBankingAuthorityTier(
  hit: IngestibleWebHit,
  syllabusMeta?: BankingSyllabusMeta
): WebAuthorityTier {
  const rawTier = String(hit.authorityTier || "");
  if (rawTier === "official_primary" || rawTier === "primary_authority") return "primary_authority";
  if (rawTier === "official_secondary" || rawTier === "official_reference") return "official_reference";
  if (hit.authorityTier) return hit.authorityTier;
  if (hit.provider && OFFICIAL_RSS_PROVIDERS.has(hit.provider)) return "primary_authority";
  if (
    syllabusMeta &&
    (syllabusMeta.authorityKind === "central_bank" ||
      syllabusMeta.authorityKind === "regulator" ||
      syllabusMeta.authorityKind === "govt_press" ||
      syllabusMeta.authorityKind === "budget_survey")
  ) {
    return "primary_authority";
  }
  if (
    syllabusMeta &&
    (syllabusMeta.authorityKind === "exam_body" || syllabusMeta.authorityKind === "psb_official")
  ) {
    return "official_reference";
  }
  return "standard";
}

export function buildBankingIndexDocKey(
  hit: IngestibleWebHit,
  syllabusMeta?: BankingSyllabusMeta
): string {
  const meta = syllabusMeta || resolveHitSyllabusMeta(hit);
  if (meta?.circularId) {
    const slug = normalizeCircularSlug(meta.circularId);
    if (slug) {
      return `web-circ:${meta.authorityKind}:${slug}`;
    }
  }
  const canonical = canonicalizeWebSearchUrl(String(hit.canonicalUrl || hit.url || ""));
  if (canonical) {
    return `web-url:${canonical}`;
  }
  const fp =
    String(hit.contentFingerprint || "").trim() ||
    computeContentFingerprint(`${hit.title || ""}\n${hit.snippet || ""}`);
  return `web-fp:${fp}`;
}

export function checkBankingIndexEligibility(
  hit: IngestibleWebHit,
  options: BankingIndexIngestOptions = {}
): { eligible: true; syllabusMeta: BankingSyllabusMeta; authorityTier: WebAuthorityTier } | { eligible: false; reason: string } {
  if (!hit || typeof hit !== "object") {
    return { eligible: false, reason: "invalid_hit" };
  }
  if (hit.sourceKind === "local_kb" || hit.provider === "kb_hybrid") {
    return { eligible: false, reason: "already_local_kb" };
  }
  const url = String(hit.url || "").trim();
  if (!/^https?:\/\//i.test(url)) {
    return { eligible: false, reason: "missing_http_url" };
  }
  const syllabusMeta = resolveHitSyllabusMeta(hit, options.query || "");
  if (!syllabusMeta) {
    return { eligible: false, reason: "no_banking_syllabus_meta" };
  }
  const authorityTier = inferBankingAuthorityTier(hit, syllabusMeta);
  if (authorityTier === "low_trust_seo") {
    return { eligible: false, reason: "low_trust_seo_blocked" };
  }
  const isOfficialProvider = Boolean(hit.provider && OFFICIAL_RSS_PROVIDERS.has(hit.provider));
  const requireOfficial = options.requireOfficialFeedOrPrimary !== false;
  if (
    requireOfficial &&
    !isOfficialProvider &&
    authorityTier !== "primary_authority" &&
    authorityTier !== "official_reference" &&
    !options.allowStandardWithSyllabusMeta
  ) {
    return { eligible: false, reason: "non_authoritative_source" };
  }
  return { eligible: true, syllabusMeta, authorityTier };
}

export function buildBankingIndexShardItem(
  hit: IngestibleWebHit,
  syllabusMeta: BankingSyllabusMeta,
  authorityTier: WebAuthorityTier,
  options: BankingIndexIngestOptions = {}
): BankingIndexShardItem {
  const rawUrl = String(hit.url || "").trim();
  const canonicalUrl = canonicalizeWebSearchUrl(String(hit.canonicalUrl || rawUrl)) || rawUrl;
  const domain = String(hit.domain || extractDomainFromUrl(canonicalUrl) || "").toLowerCase();
  const title = sanitizeWebEvidenceField(String(hit.title || domain || "Banking Update"), {
    maxChars: 180,
    fieldName: "title",
  }).cleanText;
  const snippet = sanitizeWebEvidenceField(String(hit.snippet || hit.quoteSpan || title), {
    maxChars: 420,
    fieldName: "snippet",
  }).cleanText;
  const fullText = options.fullTextByUrl?.[rawUrl] || options.fullTextByUrl?.[canonicalUrl] || "";
  const cleanFull = fullText
    ? sanitizeWebEvidenceField(fullText, {
        maxChars: 6000,
        fieldName: "passage",
        preserveNewlines: true,
      }).cleanText
    : "";
  const indexBody = cleanFull ? `${title}\n${snippet}\n${cleanFull}` : `${title}\n${snippet}`;
  const provider: WebSearchProvider = hit.provider || "direct_fetch";
  const date = normalizeIsoDate(
    String(hit.publishedAt || hit.publishedDate || syllabusMeta.effectiveDate || ""),
    options.nowIso || ""
  );
  const docId = buildBankingIndexDocKey({ ...hit, canonicalUrl, syllabusMeta }, syllabusMeta);
  const fingerprint =
    String(hit.contentFingerprint || "").trim() ||
    computeContentFingerprint(`${title}\n${snippet}\n${syllabusMeta.circularId || ""}\n${syllabusMeta.effectiveDate || date}`);
  const { bodyTf, tokLen, keywords, numbers } = computeCompactBodyTf(indexBody, options.maxTerms || 60);
  const topicSlug = normalizeCircularSlug(syllabusMeta.circularId || title || domain) || "update";
  const isCircular = Boolean(
    syllabusMeta.circularId ||
      provider === "rbi_rss" ||
      provider === "sebi_rss" ||
      provider === "ibps_notices" ||
      provider === "budget_releases"
  );
  const isDeepPassage = cleanFull.length >= 600;
  const concepts = Array.from(
    new Set(
      [
        syllabusMeta.authorityKind !== "secondary" ? syllabusMeta.authorityKind : "",
        syllabusMeta.stage,
        syllabusMeta.subject,
        ...(syllabusMeta.circularId ? [syllabusMeta.circularId] : []),
      ].filter(Boolean)
    )
  );
  const summarySource = `${title} — ${snippet}${syllabusMeta.circularId ? ` [${syllabusMeta.circularId}]` : ""}`;
  const summary = summarySource.length > 340 ? `${summarySource.slice(0, 337)}...` : summarySource;
  const authorityScore = Number.isFinite(Number(hit.authorityScore))
    ? Number(hit.authorityScore)
    : authorityTier === "primary_authority"
      ? 1.0
      : authorityTier === "official_reference"
        ? 0.85
        : 0.5;
  const kbSize = Math.round(((new TextEncoder().encode(indexBody).length || indexBody.length) / 1024) * 10) / 10;

  const topicKey = `sbi-po/${syllabusMeta.subject}/${topicSlug}`;
  const stageMask = syllabusMeta.stageMask || computeStageMask([syllabusMeta.stage]);
  const syllabusNodes =
    Array.isArray(syllabusMeta.syllabusNodes) && syllabusMeta.syllabusNodes.length
      ? syllabusMeta.syllabusNodes
      : inferSyllabusNodesFromText({
          topicKey,
          subject: syllabusMeta.subject,
          title,
          snippet,
          authorityKind: syllabusMeta.authorityKind === "secondary" ? "" : syllabusMeta.authorityKind,
          stage: syllabusMeta.stage,
        });
  const syllabusMask = syllabusMeta.syllabusMask || computeSyllabusMask(syllabusNodes);
  const examMask = computeExamMask(["sbi-po"]);

  return {
    url: canonicalUrl,
    doc_id: docId,
    session:
      syllabusMeta.authorityKind === "secondary"
        ? `Banking Web Feed (${syllabusMeta.stage})`
        : `${syllabusMeta.authorityKind.toUpperCase()} Live Feed (${syllabusMeta.stage})`,
    kind: isCircular ? "web_circular" : "web_authority",
    doc_type: isDeepPassage ? "l2_digest" : "l1_circular",
    granularity: isDeepPassage ? "L2" : "L1",
    exam: "sbi-po",
    exam_mask: examMask,
    subject: syllabusMeta.subject,
    source_subject: syllabusMeta.subject,
    stage: syllabusMeta.stage,
    stages: [syllabusMeta.stage],
    stage_mask: stageMask,
    syllabus_nodes: syllabusNodes,
    syllabus_mask: syllabusMask,
    topic_key: topicKey,
    title,
    is_kb_pattern: false,
    part_idx: 1,
    total_parts: 1,
    turn_range: "",
    date,
    ...(syllabusMeta.effectiveDate ? { effective_date: syllabusMeta.effectiveDate } : {}),
    ...(syllabusMeta.circularId ? { circular_id: syllabusMeta.circularId } : {}),
    provider,
    domain,
    authority_tier: authorityTier,
    authority_score: authorityScore,
    fingerprint,
    kb: Math.max(0.1, kbSize),
    concepts,
    subtypes: [provider],
    hooks: syllabusMeta.circularId ? [syllabusMeta.circularId] : [],
    shifts: [],
    outcome: "",
    archetypes: [],
    questions: [],
    numbers,
    keywords,
    body_tf: bodyTf,
    tok_len: tokLen,
    sections: [title],
    summary,
    related: [],
    syllabus_meta: {
      ...syllabusMeta,
      stageMask,
      ...(syllabusNodes.length ? { syllabusNodes, syllabusMask } : {}),
    },
  };
}

export function buildLiveBankingGeneralShardDescriptor(
  entriesByDocId: Record<string, BankingIndexStateEntry> = {}
): BankingIndexGeneralShardDescriptor {
  const entries = Object.values(entriesByDocId);
  const subjects = new Set<string>(["general-awareness"]);
  const kwCounts = new Map<string, number>();
  let stageMask = 0;
  let syllabusMask = 0;
  let minDate = "";
  let maxDate = "";

  for (const e of entries) {
    if (e.subject) subjects.add(e.subject);
    if (e.stageMask) stageMask |= e.stageMask;
    else if (e.stage) stageMask |= computeStageMask([e.stage]);
    if (e.syllabusMask) syllabusMask |= e.syllabusMask;
    else if (Array.isArray(e.syllabusNodes)) syllabusMask |= computeSyllabusMask(e.syllabusNodes);
    if (e.date) {
      if (!minDate || e.date < minDate) minDate = e.date;
      if (!maxDate || e.date > maxDate) maxDate = e.date;
    }
    for (const kw of e.keywords || []) {
      kwCounts.set(kw, (kwCounts.get(kw) || 0) + 1);
    }
  }

  const topKeywords = Array.from(kwCounts.entries())
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, 24)
    .map(([k]) => k);

  if (!stageMask) stageMask = computeStageMask(["mains"]);

  return {
    shard_key: LIVE_BANKING_WEB_SHARD_KEY,
    shard_id: LIVE_BANKING_WEB_SHARD_ID,
    title: LIVE_BANKING_WEB_SHARD_TITLE,
    exams: ["sbi-po"],
    exam_mask: computeExamMask(["sbi-po"]),
    subjects: Array.from(subjects),
    stages: decodeStageMask(stageMask),
    stage_mask: stageMask,
    syllabus_nodes: decodeSyllabusMask(syllabusMask),
    syllabus_mask: syllabusMask,
    ...(minDate ? { min_date: minDate } : {}),
    ...(maxDate ? { max_date: maxDate } : {}),
    idx_path: LIVE_BANKING_WEB_SHARD_PATH,
    vecs_path: null,
    units_count: entries.length,
    keywords: topKeywords.length ? topKeywords : ["rbi", "sebi", "pib", "sbi", "banking", "circular"],
  };
}

function compareRevisionPrecedence(
  candidate: BankingIndexShardItem,
  existing: BankingIndexStateEntry
): "newer" | "same" | "older" {
  const candEff = candidate.effective_date || candidate.date || "";
  const prevEff = existing.effectiveDate || existing.date || "";
  if (candEff && prevEff && candEff > prevEff) return "newer";
  if (candEff && prevEff && candEff < prevEff) return "older";
  const candRank = AUTHORITY_TIER_RANK[candidate.authority_tier] ?? 0;
  const prevRank = AUTHORITY_TIER_RANK[existing.authorityTier] ?? 0;
  if (candRank > prevRank) return "newer";
  if (candRank < prevRank) return "older";
  return "same";
}

export function planBankingIndexDelta(
  hits: IngestibleWebHit[] = [],
  existingState: BankingIndexExistingState = {},
  options: BankingIndexIngestOptions = {}
): BankingIndexIngestPlan {
  const nextEntriesByDocId: Record<string, BankingIndexStateEntry> = {
    ...(existingState.entriesByDocId || {}),
  };
  const upsertsByDocId = new Map<string, BankingIndexShardItem>();
  const skipped: BankingIndexSkippedEntry[] = [];
  const rejected: BankingIndexRejectedEntry[] = [];

  for (const hit of Array.isArray(hits) ? hits : []) {
    const elig = checkBankingIndexEligibility(hit, options);
    if (!elig.eligible) {
      rejected.push({
        url: String(hit?.url || ""),
        title: String(hit?.title || ""),
        reason: elig.reason,
      });
      continue;
    }

    const item = buildBankingIndexShardItem(hit, elig.syllabusMeta, elig.authorityTier, options);
    const batchPrev = upsertsByDocId.get(item.doc_id);
    if (batchPrev) {
      const batchPrevEntry: BankingIndexStateEntry = {
        docId: batchPrev.doc_id,
        fingerprint: batchPrev.fingerprint,
        date: batchPrev.date,
        effectiveDate: batchPrev.effective_date,
        subject: batchPrev.subject,
        stage: batchPrev.stage,
        stageMask: batchPrev.stage_mask,
        syllabusNodes: batchPrev.syllabus_nodes,
        syllabusMask: batchPrev.syllabus_mask,
        keywords: batchPrev.keywords,
        authorityTier: batchPrev.authority_tier,
      };
      const prec = compareRevisionPrecedence(item, batchPrevEntry);
      if (prec === "older" || (prec === "same" && batchPrev.tok_len >= item.tok_len)) {
        skipped.push({ docId: item.doc_id, url: item.url, reason: "duplicate_in_batch" });
        continue;
      }
      skipped.push({ docId: batchPrev.doc_id, url: batchPrev.url, reason: "duplicate_in_batch" });
      upsertsByDocId.set(item.doc_id, item);
      nextEntriesByDocId[item.doc_id] = {
        docId: item.doc_id,
        fingerprint: item.fingerprint,
        date: item.date,
        effectiveDate: item.effective_date,
        subject: item.subject,
        stage: item.stage,
        stageMask: item.stage_mask,
        syllabusNodes: item.syllabus_nodes,
        syllabusMask: item.syllabus_mask,
        keywords: item.keywords,
        authorityTier: item.authority_tier,
      };
      continue;
    }

    const existing = nextEntriesByDocId[item.doc_id];
    if (existing) {
      if (existing.fingerprint === item.fingerprint) {
        skipped.push({ docId: item.doc_id, url: item.url, reason: "unchanged_fingerprint" });
        continue;
      }
      const prec = compareRevisionPrecedence(item, existing);
      if (prec === "older") {
        skipped.push({ docId: item.doc_id, url: item.url, reason: "older_revision" });
        continue;
      }
    }

    upsertsByDocId.set(item.doc_id, item);
    nextEntriesByDocId[item.doc_id] = {
      docId: item.doc_id,
      fingerprint: item.fingerprint,
      date: item.date,
      effectiveDate: item.effective_date,
      subject: item.subject,
      stage: item.stage,
      stageMask: item.stage_mask,
      syllabusNodes: item.syllabus_nodes,
      syllabusMask: item.syllabus_mask,
      keywords: item.keywords,
      authorityTier: item.authority_tier,
    };
  }

  const upserts = Array.from(upsertsByDocId.values());
  return {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts,
    skipped,
    rejected,
    nextEntriesByDocId,
    shardDescriptor: buildLiveBankingGeneralShardDescriptor(nextEntriesByDocId),
    reason: String(options.reason || "mcp_banking_web_ingest").slice(0, 120),
  };
}

// ---------------------------------------------------------------------------
// Step 4: Verified Web Passage Promotion (EraRAG arXiv:2506.20963 &
// DeltaMem arXiv:2606.03083) into PermArt MVCC Delta Shards & MUVERA Slabs
// ---------------------------------------------------------------------------

export interface MuveraProjectionTableLike {
  dim: number;
  reps: number;
  ksim: number;
  proj: number;
  nBuckets: number;
  fdeDim: number;
  hMats: Float32Array[][];
  sVecs: Float32Array[];
  pMaps: Uint8Array[];
  meanVec?: Float32Array | null;
}

export interface CatalogTopicLite {
  topic_key?: string;
  title?: string;
  exam?: string;
  subject?: string;
  stage?: string;
  stages?: string[];
  syllabus_nodes?: string[];
  keywords?: string[];
  concepts?: string[];
}

export interface WebPromotionPolicy {
  minAuthorityScore: number;
  minConfidence: number;
  allowedVerdicts: WebClaimVerdictStatus[];
  requireSemanticCiteVerdict: boolean;
  allowOfficialAuthorityPrefetch: boolean;
  consolidateDeltaThreshold: number;
  consolidateDocThreshold: number;
  maxPromotedPerCall: number;
  muveraSparseTopK: number;
}

export const DEFAULT_PROMOTION_POLICY: WebPromotionPolicy = {
  minAuthorityScore: 0.72,
  minConfidence: 0.55,
  allowedVerdicts: ["supported", "partially_supported"],
  requireSemanticCiteVerdict: true,
  allowOfficialAuthorityPrefetch: false,
  consolidateDeltaThreshold: 6,
  consolidateDocThreshold: 12,
  maxPromotedPerCall: 8,
  muveraSparseTopK: 128,
};

export interface HyperplaneLshSignature {
  signature: string;
  buckets: number[];
  reps: number;
  ksim: number;
}

export interface MuveraDeltaProjection {
  unitVec: number[];
  vecDim: number;
  muveraFde: { sf: string; k: number; dim: number } | null;
  lsh: HyperplaneLshSignature;
}

export interface BaseSyllabusConceptLink {
  baseConceptKey: string;
  baseTopicKey: string;
  baseTitle: string;
  matchScore: number;
  matchedTerms: string[];
}

export interface VerifiedPromotionRejectedEntry {
  url: string;
  title: string;
  reason: string;
  verdict?: string;
  authorityScore?: number;
}

export interface VerifiedPromotionSummary {
  ok: boolean;
  idxPath: string;
  shardId: string;
  epoch: number;
  promotedCount: number;
  skippedCount: number;
  rejectedCount: number;
  rejectionReasons: Record<string, number>;
  withEmbeddingsCount: number;
  withMuveraFdeCount: number;
  withLshCount: number;
  baseConceptsLinked: string[];
  pendingDeltaCount: number;
  consolidated: boolean;
  consolidationReason?: string;
  slabVersion?: number;
}

export interface VerifiedWebPromotionPlan {
  idxPath: string;
  shardId: string;
  upserts: BankingIndexShardItem[];
  skipped: BankingIndexSkippedEntry[];
  rejected: VerifiedPromotionRejectedEntry[];
  nextEntriesByDocId: Record<string, BankingIndexStateEntry>;
  shardDescriptor: BankingIndexGeneralShardDescriptor;
  residualLinks: Array<{
    docId: string;
    baseTopicKey: string;
    baseConceptKey: string;
    matchScore: number;
    lshSignature: string;
  }>;
  withEmbeddingsCount: number;
  withMuveraFdeCount: number;
  withLshCount: number;
  reason: string;
}

export interface ConsolidatedDeltaSlabSummary {
  slabVersion: number;
  consolidatedAt: string;
  docCount: number;
  verifiedDocCount: number;
  mrlDim: number;
  embeddedCount: number;
  muveraFdeCount: number;
  lshBucketCount: number;
  lshBuckets: Record<string, string[]>;
  residualTree: Record<string, { baseConceptKey: string; docIds: string[]; updatedAt: string }>;
  pcaSummary: {
    hasCentroid: boolean;
    dim: number;
    sampleCount: number;
    meanNorm: number;
    residualVariance: number;
    centroidPreview: number[];
  };
  shardDescriptor: BankingIndexGeneralShardDescriptor;
}

export interface PlanVerifiedPromotionInput {
  verdicts?: Array<Partial<WebClaimVerdict> & { url?: string }>;
  hits?: IngestibleWebHit[];
  fullTextByUrl?: Record<string, string>;
  vecsByUrl?: Record<string, ArrayLike<number> | null | undefined>;
  fdeTables?: MuveraProjectionTableLike | null;
  catalogTopics?: CatalogTopicLite[];
  existingEntriesByDocId?: Record<string, BankingIndexStateEntry>;
  conflictedUrls?: string[];
  query?: string;
  backend?: string;
  reason?: string;
  nowIso?: string;
  nowMs?: number;
  promptPrfEntities?: string[];
  policy?: Partial<WebPromotionPolicy>;
}

const DEFAULT_FALLBACK_AUTH_SCORES: Record<WebAuthorityTier, number> = {
  primary_authority: 0.96,
  official_reference: 0.84,
  standard: 0.50,
  low_trust_seo: 0.12,
};

function mergePromotionPolicy(overrides?: Partial<WebPromotionPolicy>): WebPromotionPolicy {
  if (!overrides || typeof overrides !== "object") return { ...DEFAULT_PROMOTION_POLICY };
  const allowed = Array.isArray(overrides.allowedVerdicts) && overrides.allowedVerdicts.length
    ? overrides.allowedVerdicts.filter(v => v === "supported" || v === "partially_supported" || v === "contradicted" || v === "unverified")
    : [...DEFAULT_PROMOTION_POLICY.allowedVerdicts];
  return {
    minAuthorityScore: Number.isFinite(Number(overrides.minAuthorityScore))
      ? Math.max(0, Math.min(1, Number(overrides.minAuthorityScore)))
      : DEFAULT_PROMOTION_POLICY.minAuthorityScore,
    minConfidence: Number.isFinite(Number(overrides.minConfidence))
      ? Math.max(0, Math.min(1, Number(overrides.minConfidence)))
      : DEFAULT_PROMOTION_POLICY.minConfidence,
    allowedVerdicts: allowed.length ? allowed : [...DEFAULT_PROMOTION_POLICY.allowedVerdicts],
    requireSemanticCiteVerdict:
      typeof overrides.requireSemanticCiteVerdict === "boolean"
        ? overrides.requireSemanticCiteVerdict
        : DEFAULT_PROMOTION_POLICY.requireSemanticCiteVerdict,
    allowOfficialAuthorityPrefetch:
      typeof overrides.allowOfficialAuthorityPrefetch === "boolean"
        ? overrides.allowOfficialAuthorityPrefetch
        : DEFAULT_PROMOTION_POLICY.allowOfficialAuthorityPrefetch,
    consolidateDeltaThreshold: Math.max(
      1,
      Math.min(100, Math.floor(Number(overrides.consolidateDeltaThreshold) || DEFAULT_PROMOTION_POLICY.consolidateDeltaThreshold))
    ),
    consolidateDocThreshold: Math.max(
      1,
      Math.min(500, Math.floor(Number(overrides.consolidateDocThreshold) || DEFAULT_PROMOTION_POLICY.consolidateDocThreshold))
    ),
    maxPromotedPerCall: Math.max(
      1,
      Math.min(32, Math.floor(Number(overrides.maxPromotedPerCall) || DEFAULT_PROMOTION_POLICY.maxPromotedPerCall))
    ),
    muveraSparseTopK: Math.max(
      16,
      Math.min(512, Math.floor(Number(overrides.muveraSparseTopK) || DEFAULT_PROMOTION_POLICY.muveraSparseTopK))
    ),
  };
}

function l2NormalizeSlicedVec(
  rawVec: ArrayLike<number> | null | undefined,
  targetDim: number,
  meanVec?: Float32Array | null
): Float32Array | null {
  if (!rawVec || rawVec.length < targetDim || targetDim <= 0) return null;
  const out = new Float32Array(targetDim);
  const canCenter = Boolean(meanVec && meanVec.length === targetDim);
  let normSq = 0;
  for (let i = 0; i < targetDim; i++) {
    const raw = Number(rawVec[i]);
    if (!Number.isFinite(raw)) return null;
    const val = canCenter ? raw - (meanVec as Float32Array)[i] : raw;
    out[i] = val;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (!Number.isFinite(norm) || norm <= 1e-10) return null;
  const inv = 1 / norm;
  for (let i = 0; i < targetDim; i++) {
    out[i] *= inv;
  }
  return out;
}

/**
 * EraRAG (arXiv:2506.20963) hyperplane-LSH signature built directly over
 * the shared MUVERA projection tables' random hyperplanes (`hMats`).
 */
export function computeHyperplaneLshSignature(
  vec: ArrayLike<number> | null | undefined,
  tables: MuveraProjectionTableLike | null | undefined
): HyperplaneLshSignature | null {
  if (!vec || !tables || !Array.isArray(tables.hMats) || !tables.reps || !tables.ksim || !tables.dim) {
    return null;
  }
  const centered = l2NormalizeSlicedVec(vec, tables.dim, tables.meanVec || null);
  if (!centered) return null;
  const buckets: number[] = [];
  for (let r = 0; r < tables.reps; r++) {
    const hr = tables.hMats[r];
    if (!hr) {
      buckets.push(0);
      continue;
    }
    let code = 0;
    for (let k = 0; k < tables.ksim; k++) {
      if (hr[k] && dotFloat(hr[k], centered) >= 0) {
        code |= 1 << k;
      }
    }
    buckets.push(code);
  }
  const signature = `lsh:${buckets.map(b => b.toString(16)).join("")}`;
  return {
    signature,
    buckets,
    reps: tables.reps,
    ksim: tables.ksim,
  };
}

/**
 * Reuses existing MUVERA projection tables to produce:
 * - normalized MRL-256 unit vector (for Stage-2 Chamfer / `_liveVecsByDocKey`)
 * - succinct Elias-Fano sparse MUVERA FDE (`sf`)
 * - EraRAG hyperplane-LSH signature + per-rep bucket codes
 */
export function projectVecToMuveraDelta(
  rawVec: ArrayLike<number> | null | undefined,
  tables: MuveraProjectionTableLike | null | undefined,
  sparseTopK = DEFAULT_PROMOTION_POLICY.muveraSparseTopK
): MuveraDeltaProjection | null {
  if (!rawVec || !tables || !tables.dim) return null;
  const unit = l2NormalizeSlicedVec(rawVec, tables.dim, tables.meanVec || null);
  if (!unit) return null;
  const lsh = computeHyperplaneLshSignature(rawVec, tables);
  if (!lsh) return null;

  let muveraFde: { sf: string; k: number; dim: number } | null = null;
  try {
    const denseFde = buildQueryMuveraFDE([unit], tables, null);
    const enc = encodeSuccinctSparseFde(denseFde, sparseTopK);
    if (enc && typeof enc.sf === "string") {
      muveraFde = { sf: enc.sf, k: enc.k, dim: enc.dim };
    }
  } catch (err) {
    void String(err);
    muveraFde = null;
  }

  const unitVec = new Array<number>(unit.length);
  for (let i = 0; i < unit.length; i++) {
    unitVec[i] = Number(unit[i].toFixed(6));
  }
  return {
    unitVec,
    vecDim: unit.length,
    muveraFde,
    lsh,
  };
}

/**
 * DeltaMem (arXiv:2606.03083) residual concept anchor: links a verified web delta
 * to the closest existing base syllabus concept/topic inside the KB catalog.
 */
export function findBaseSyllabusConceptForHit(
  hit: IngestibleWebHit,
  syllabusMeta: BankingSyllabusMeta,
  catalogTopics: CatalogTopicLite[] = []
): BaseSyllabusConceptLink {
  const subject = syllabusMeta.subject || "general-awareness";
  const stage = syllabusMeta.stage || "mains";
  const safeKind = syllabusMeta.authorityKind && syllabusMeta.authorityKind !== "secondary" ? syllabusMeta.authorityKind : "";
  const fallbackTopicKey = `sbi-po/${subject}/${safeKind || "banking"}`;
  const fallbackConceptKey = `concept:${subject}:${syllabusMeta.syllabusNodes?.[0] || safeKind || "general"}`;
  if (!Array.isArray(catalogTopics) || !catalogTopics.length) {
    return {
      baseConceptKey: fallbackConceptKey,
      baseTopicKey: fallbackTopicKey,
      baseTitle: `${subject} (${stage})`,
      matchScore: 0.25,
      matchedTerms: [],
    };
  }

  const hitNodes = new Set((syllabusMeta.syllabusNodes || []).map(n => String(n || "").toLowerCase()));
  const rawTokens = `${hit.title || ""} ${hit.snippet || ""} ${syllabusMeta.circularId || ""}`
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g) || [];
  const hitTokens = new Set(rawTokens.filter(t => !INDEX_STOP_WORDS.has(t)));

  let best: BaseSyllabusConceptLink | null = null;
  for (const topic of catalogTopics) {
    const tk = String(topic?.topic_key || "").trim();
    if (!tk) continue;
    if (topic.exam && normalizeCurriculumExam(topic.exam) !== "sbi-po" && !tk.startsWith("sbi-po/")) continue;

    let score = 0;
    const matchedTerms: string[] = [];
    if (topic.subject && String(topic.subject).toLowerCase() === subject) {
      score += 0.35;
    }
    const topicStages = Array.isArray(topic.stages)
      ? topic.stages.map(s => String(s || "").toLowerCase())
      : topic.stage
        ? [String(topic.stage).toLowerCase()]
        : [];
    if (topicStages.includes(stage)) {
      score += 0.1;
    }
    for (const node of topic.syllabus_nodes || []) {
      const nl = String(node || "").toLowerCase();
      if (nl && hitNodes.has(nl)) {
        score += 0.4;
        matchedTerms.push(`node:${nl}`);
      }
    }
    const bagTokens = new Set<string>();
    const pushTokens = (arr?: string[]) => {
      for (const raw of arr || []) {
        for (const tok of String(raw || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []) {
          if (!INDEX_STOP_WORDS.has(tok)) bagTokens.add(tok);
        }
      }
    };
    pushTokens(topic.keywords);
    pushTokens(topic.concepts);
    if (topic.title) pushTokens([topic.title]);

    let lexOverlap = 0;
    for (const ht of hitTokens) {
      if (bagTokens.has(ht)) {
        lexOverlap += 1;
        if (matchedTerms.length < 6) matchedTerms.push(ht);
      }
    }
    if (lexOverlap > 0) {
      score += Math.min(0.45, lexOverlap * 0.12);
    }

    const cappedScore = Number(Math.min(1, score).toFixed(3));
    if (cappedScore >= 0.35 && (!best || cappedScore > best.matchScore)) {
      best = {
        baseConceptKey: `concept:${tk}`,
        baseTopicKey: tk,
        baseTitle: String(topic.title || tk).slice(0, 120),
        matchScore: cappedScore,
        matchedTerms,
      };
    }
  }

  return (
    best || {
      baseConceptKey: fallbackConceptKey,
      baseTopicKey: fallbackTopicKey,
      baseTitle: `${subject} (${stage})`,
      matchScore: 0.25,
      matchedTerms: [],
    }
  );
}

export function resolveHitAuthGrScore(
  hit: IngestibleWebHit,
  authorityTier: WebAuthorityTier
): number {
  const raw = Number(hit.authorityScore);
  if (Number.isFinite(raw) && raw > 0 && raw <= 1.2) {
    return Number(Math.min(1, Math.max(0, raw)).toFixed(4));
  }
  return DEFAULT_FALLBACK_AUTH_SCORES[authorityTier] ?? 0.5;
}

export function shouldConsolidateWebDeltas({
  pendingDeltaCount = 0,
  indexedCount = 0,
  policy,
}: {
  pendingDeltaCount?: number;
  indexedCount?: number;
  policy?: Partial<WebPromotionPolicy>;
}): { shouldConsolidate: boolean; reason: string } {
  const eff = mergePromotionPolicy(policy);
  if (pendingDeltaCount >= eff.consolidateDeltaThreshold) {
    return { shouldConsolidate: true, reason: `delta_threshold_${pendingDeltaCount}_ge_${eff.consolidateDeltaThreshold}` };
  }
  if (pendingDeltaCount > 0 && indexedCount >= eff.consolidateDocThreshold) {
    return { shouldConsolidate: true, reason: `doc_threshold_${indexedCount}_ge_${eff.consolidateDocThreshold}` };
  }
  return { shouldConsolidate: false, reason: "below_threshold" };
}

/**
 * Evaluates verified web claims/hits against SemanticCite verdict + AuthGR
 * authority score thresholds, then attaches DeltaMem base-concept links,
 * EraRAG hyperplane-LSH signatures, and MUVERA sparse FDEs for PermArt MVCC write-back.
 */
export function planVerifiedWebPassagePromotion(
  input: PlanVerifiedPromotionInput = {}
): VerifiedWebPromotionPlan {
  const policy = mergePromotionPolicy(input.policy);
  const nowIso = normalizeIsoDate(input.nowIso || "", new Date(input.nowMs || Date.now()).toISOString().slice(0, 10));
  const verifiedAtIso = new Date(input.nowMs || Date.now()).toISOString();
  const hits = Array.isArray(input.hits) ? input.hits : [];
  const verdicts = Array.isArray(input.verdicts) ? input.verdicts : [];
  const conflictedSet = new Set(
    (Array.isArray(input.conflictedUrls) ? input.conflictedUrls : [])
      .map(u => canonicalizeWebSearchUrl(u) || String(u || "").trim())
      .filter(Boolean)
  );

  // Map best SemanticCite verdict per citeKey and canonical URL
  interface AggregatedVerdict {
    status: WebClaimVerdictStatus;
    semanticCiteClass: SemanticCiteClass;
    confidence: number;
    claims: string[];
    quoteSpan: string;
    quoteFingerprint: string;
    hasContradiction: boolean;
  }
  const aggByUrl = new Map<string, AggregatedVerdict>();
  const hitByCiteKey = new Map<string, IngestibleWebHit>();
  for (const h of hits) {
    if (h?.citeKey) hitByCiteKey.set(String(h.citeKey).trim(), h);
  }

  const verdictRank: Record<WebClaimVerdictStatus, number> = {
    contradicted: 3,
    supported: 2,
    partially_supported: 1,
    unverified: 0,
  };

  const recordVerdictForUrl = (rawUrl: string, v: Partial<WebClaimVerdict>, quoteSpan = "", quoteFp = "") => {
    const canon = canonicalizeWebSearchUrl(rawUrl) || String(rawUrl || "").trim();
    if (!canon || !v?.verdict) return;
    const status = v.verdict;
    const sClass: SemanticCiteClass =
      v.semanticCiteClass ||
      (status === "supported"
        ? "Supported"
        : status === "partially_supported"
          ? "Partially Supported"
          : status === "contradicted"
            ? "Unsupported"
            : "Uncertain");
    const conf = Number.isFinite(Number(v.confidence)) ? Number(v.confidence) : 0;
    const claimTxt = String(v.claim || "").trim().slice(0, 220);
    const prev = aggByUrl.get(canon);
    if (!prev) {
      aggByUrl.set(canon, {
        status,
        semanticCiteClass: sClass,
        confidence: conf,
        claims: claimTxt ? [claimTxt] : [],
        quoteSpan,
        quoteFingerprint: quoteFp,
        hasContradiction: status === "contradicted",
      });
      return;
    }
    if (status === "contradicted") prev.hasContradiction = true;
    if (claimTxt && !prev.claims.includes(claimTxt) && prev.claims.length < 4) {
      prev.claims.push(claimTxt);
    }
    if (!prev.quoteSpan && quoteSpan) prev.quoteSpan = quoteSpan;
    if (!prev.quoteFingerprint && quoteFp) prev.quoteFingerprint = quoteFp;
    if (status !== "contradicted" && !prev.hasContradiction) {
      if (verdictRank[status] > verdictRank[prev.status] || (status === prev.status && conf > prev.confidence)) {
        prev.status = status;
        prev.semanticCiteClass = sClass;
        prev.confidence = conf;
      }
    } else if (status === "contradicted") {
      prev.status = "contradicted";
      prev.semanticCiteClass = "Unsupported";
      prev.confidence = Math.max(prev.confidence, conf);
    }
  };

  for (const v of verdicts) {
    if (!v || typeof v !== "object") continue;
    const linkedSpans = Array.isArray(v.evidenceSpans) ? v.evidenceSpans : [];
    const seenForVerdict = new Set<string>();
    for (const sp of linkedSpans) {
      if (!sp?.url) continue;
      const canon = canonicalizeWebSearchUrl(sp.url) || String(sp.url).trim();
      seenForVerdict.add(canon);
      recordVerdictForUrl(sp.url, v, String(sp.quoteSpan || "").slice(0, 280), String(sp.quoteFingerprint || ""));
    }
    for (const ck of Array.isArray(v.citeKeys) ? v.citeKeys : []) {
      const h = hitByCiteKey.get(String(ck).trim());
      if (!h?.url) continue;
      const canon = canonicalizeWebSearchUrl(h.canonicalUrl || h.url) || h.url;
      if (seenForVerdict.has(canon)) continue;
      seenForVerdict.add(canon);
      recordVerdictForUrl(canon, v, String(h.quoteSpan || "").slice(0, 280), String(h.quoteFingerprint || ""));
    }
    if (v.url) {
      const canon = canonicalizeWebSearchUrl(v.url) || String(v.url).trim();
      if (!seenForVerdict.has(canon)) {
        seenForVerdict.add(canon);
        recordVerdictForUrl(v.url, v);
      }
    }
  }

  const nextEntriesByDocId: Record<string, BankingIndexStateEntry> = {
    ...(input.existingEntriesByDocId || {}),
  };
  const upsertsByDocId = new Map<string, BankingIndexShardItem>();
  const skipped: BankingIndexSkippedEntry[] = [];
  const rejected: VerifiedPromotionRejectedEntry[] = [];
  const residualLinks: VerifiedWebPromotionPlan["residualLinks"] = [];

  let withEmbeddingsCount = 0;
  let withMuveraFdeCount = 0;
  let withLshCount = 0;

  for (const hit of hits) {
    if (upsertsByDocId.size >= policy.maxPromotedPerCall) break;
    const rawUrl = String(hit?.url || "").trim();
    const canonUrl = canonicalizeWebSearchUrl(String(hit?.canonicalUrl || rawUrl)) || rawUrl;
    const title = String(hit?.title || "").slice(0, 140);

    if (!hit || !/^https?:\/\//i.test(rawUrl)) {
      rejected.push({ url: rawUrl, title, reason: "missing_http_url" });
      continue;
    }
    if (hit.sourceKind === "local_kb" || hit.provider === "kb_hybrid") {
      rejected.push({ url: rawUrl, title, reason: "already_local_kb" });
      continue;
    }
    if (conflictedSet.has(canonUrl) || conflictedSet.has(rawUrl)) {
      rejected.push({ url: rawUrl, title, reason: "cross_source_conflict_gated" });
      continue;
    }

    const aggVerdict = aggByUrl.get(canonUrl) || aggByUrl.get(rawUrl) || null;
    if (aggVerdict?.hasContradiction || aggVerdict?.status === "contradicted") {
      rejected.push({
        url: rawUrl,
        title,
        reason: "semantic_cite_contradicted",
        verdict: "contradicted",
      });
      continue;
    }

    const elig = checkBankingIndexEligibility(hit, {
      query: input.query || "",
      nowIso,
      requireOfficialFeedOrPrimary: false,
      allowStandardWithSyllabusMeta: true,
    });
    if (!elig.eligible) {
      rejected.push({ url: rawUrl, title, reason: elig.reason });
      continue;
    }

    const authScore = resolveHitAuthGrScore(hit, elig.authorityTier);
    if (authScore < policy.minAuthorityScore) {
      rejected.push({
        url: rawUrl,
        title,
        reason: "below_authgr_threshold",
        authorityScore: authScore,
        ...(aggVerdict ? { verdict: aggVerdict.status } : {}),
      });
      continue;
    }

    const isOfficialAuthority =
      elig.authorityTier === "primary_authority" ||
      elig.authorityTier === "official_reference" ||
      Boolean(hit.provider && OFFICIAL_RSS_PROVIDERS.has(hit.provider));
    if (!aggVerdict) {
      if (policy.requireSemanticCiteVerdict && !(policy.allowOfficialAuthorityPrefetch && isOfficialAuthority)) {
        rejected.push({
          url: rawUrl,
          title,
          reason: "unverified_semantic_cite",
          authorityScore: authScore,
        });
        continue;
      }
      if (!isOfficialAuthority) {
        rejected.push({
          url: rawUrl,
          title,
          reason: "non_authoritative_unverified",
          authorityScore: authScore,
        });
        continue;
      }
    } else {
      if (!policy.allowedVerdicts.includes(aggVerdict.status)) {
        rejected.push({
          url: rawUrl,
          title,
          reason: `semantic_cite_${aggVerdict.status}`,
          verdict: aggVerdict.status,
          authorityScore: authScore,
        });
        continue;
      }
      if (aggVerdict.confidence < policy.minConfidence) {
        rejected.push({
          url: rawUrl,
          title,
          reason: "low_verification_confidence",
          verdict: aggVerdict.status,
          authorityScore: authScore,
        });
        continue;
      }
    }

    const baseItem = buildBankingIndexShardItem(hit, elig.syllabusMeta, elig.authorityTier, {
      query: input.query || "",
      nowIso,
      fullTextByUrl: input.fullTextByUrl,
    });

    const baseConcept = findBaseSyllabusConceptForHit(hit, elig.syllabusMeta, input.catalogTopics || []);
    const rawVec =
      input.vecsByUrl?.[rawUrl] ??
      input.vecsByUrl?.[canonUrl] ??
      null;
    const projected = rawVec && input.fdeTables
      ? projectVecToMuveraDelta(rawVec, input.fdeTables, policy.muveraSparseTopK)
      : null;

    const prfEntities = Array.isArray(hit?.promptPrfEntities) && hit.promptPrfEntities.length
      ? hit.promptPrfEntities
      : Array.isArray(hit?.prfFeatures?.entities) && hit.prfFeatures.entities.length
        ? hit.prfFeatures.entities
        : Array.isArray(input.promptPrfEntities) && input.promptPrfEntities.length
          ? input.promptPrfEntities
          : [];

    const item: BankingIndexShardItem = {
      ...baseItem,
      ...(prfEntities.length ? { prfFeatures: { entities: prfEntities } } : {}),
      authority_score: authScore,
      delta_layer: aggVerdict ? "web_verified_delta" : "authority_prefetched",
      base_concept_key: baseConcept.baseConceptKey,
      base_topic_key: baseConcept.baseTopicKey,
      base_title: baseConcept.baseTitle,
      base_match_score: baseConcept.matchScore,
      verified_at: verifiedAtIso,
      ...(input.backend ? { source_backend: String(input.backend).slice(0, 64) } : {}),
      ...(aggVerdict
        ? {
            verification_status: aggVerdict.status,
            semantic_cite_class: aggVerdict.semanticCiteClass,
            verification_confidence: Number(aggVerdict.confidence.toFixed(4)),
            verified_claims: aggVerdict.claims,
            ...(aggVerdict.quoteSpan ? { evidence_quote_span: aggVerdict.quoteSpan } : {}),
            ...(aggVerdict.quoteFingerprint ? { evidence_fingerprint: aggVerdict.quoteFingerprint } : {}),
          }
        : {}),
      ...(projected
        ? {
            vec: projected.unitVec,
            vec_dim: projected.vecDim,
            ...(projected.muveraFde ? { muvera_fde: projected.muveraFde } : {}),
            lsh_signature: projected.lsh.signature,
            lsh_buckets: projected.lsh.buckets,
          }
        : {}),
    };

    const existing = nextEntriesByDocId[item.doc_id];
    if (existing) {
      const sameFp = existing.fingerprint === item.fingerprint;
      const upgradingToVerified = Boolean(aggVerdict && !existing.verified);
      const upgradingWithEmbedding = Boolean(projected && !existing.hasEmbedding);
      if (sameFp && !upgradingToVerified && !upgradingWithEmbedding) {
        skipped.push({ docId: item.doc_id, url: item.url, reason: "unchanged_fingerprint" });
        continue;
      }
      const prec = compareRevisionPrecedence(item, existing);
      if (prec === "older" && !upgradingToVerified) {
        skipped.push({ docId: item.doc_id, url: item.url, reason: "older_revision" });
        continue;
      }
    }

    if (upsertsByDocId.has(item.doc_id)) {
      skipped.push({ docId: item.doc_id, url: item.url, reason: "duplicate_in_batch" });
      continue;
    }

    upsertsByDocId.set(item.doc_id, item);
    if (projected) {
      withEmbeddingsCount += 1;
      withLshCount += 1;
      if (projected.muveraFde) withMuveraFdeCount += 1;
    }
    residualLinks.push({
      docId: item.doc_id,
      baseTopicKey: baseConcept.baseTopicKey,
      baseConceptKey: baseConcept.baseConceptKey,
      matchScore: baseConcept.matchScore,
      lshSignature: projected?.lsh.signature || "",
    });
    nextEntriesByDocId[item.doc_id] = {
      docId: item.doc_id,
      fingerprint: item.fingerprint,
      date: item.date,
      effectiveDate: item.effective_date,
      subject: item.subject,
      stage: item.stage,
      stageMask: item.stage_mask,
      syllabusNodes: item.syllabus_nodes,
      syllabusMask: item.syllabus_mask,
      keywords: item.keywords,
      authorityTier: item.authority_tier,
      verified: Boolean(aggVerdict || (existing && existing.fingerprint === item.fingerprint && existing.verified)),
      hasEmbedding: Boolean(projected || (existing && existing.fingerprint === item.fingerprint && existing.hasEmbedding)),
      hasMuveraFde: Boolean(projected?.muveraFde || (existing && existing.fingerprint === item.fingerprint && existing.hasMuveraFde)),
      hasLsh: Boolean(projected?.lsh || (existing && existing.fingerprint === item.fingerprint && existing.hasLsh)),
    };
  }

  const upserts = Array.from(upsertsByDocId.values());
  const baseDescriptor = buildLiveBankingGeneralShardDescriptor(nextEntriesByDocId);
  const allEntries = Object.values(nextEntriesByDocId);
  const totalVerifiedCount = allEntries.filter(e => e.verified).length;
  const totalEmbeddedCount = allEntries.filter(e => e.hasEmbedding).length;
  const totalMuveraFdeCount = allEntries.filter(e => e.hasMuveraFde).length;
  const totalLshCount = allEntries.filter(e => e.hasLsh).length;
  return {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts,
    skipped,
    rejected,
    nextEntriesByDocId,
    shardDescriptor: {
      ...baseDescriptor,
      delta_layer: "web_verified_delta",
      verified_units_count: totalVerifiedCount,
      embedded_units_count: totalEmbeddedCount,
      muvera_fde_count: totalMuveraFdeCount,
      lsh_bucket_count: totalLshCount,
    },
    residualLinks,
    withEmbeddingsCount,
    withMuveraFdeCount,
    withLshCount,
    reason: String(input.reason || "verified_web_promotion").slice(0, 120),
  };
}

/**
 * Periodically compacts PermArt MVCC delta items into a consolidated
 * EraRAG hyperplane-LSH + DeltaMem residual-tree + PCA-centered MRL-256 slab.
 */
export function buildConsolidatedDeltaSlab({
  items = [],
  existingEntriesByDocId = {},
  prevSlabVersion = 0,
  nowMs = Date.now(),
}: {
  items: BankingIndexShardItem[];
  existingEntriesByDocId?: Record<string, BankingIndexStateEntry>;
  prevSlabVersion?: number;
  nowMs?: number;
}): ConsolidatedDeltaSlabSummary {
  const cleanItems = Array.isArray(items) ? items : [];
  const consolidatedAt = new Date(nowMs).toISOString();
  const lshBuckets: Record<string, string[]> = {};
  const residualTree: Record<string, { baseConceptKey: string; docIds: string[]; updatedAt: string }> = {};

  let verifiedDocCount = 0;
  let embeddedCount = 0;
  let muveraFdeCount = 0;
  let mrlDim = 0;
  const vecs: number[][] = [];

  for (const it of cleanItems) {
    if (!it?.doc_id) continue;
    if (it.delta_layer === "web_verified_delta" || it.verification_status === "supported" || it.verification_status === "partially_supported") {
      verifiedDocCount += 1;
    }
    if (it.muvera_fde?.sf) {
      muveraFdeCount += 1;
    }
    if (Array.isArray(it.vec) && it.vec.length > 0) {
      embeddedCount += 1;
      if (!mrlDim) mrlDim = it.vec.length;
      if (it.vec.length === mrlDim) vecs.push(it.vec);
    }
    if (Array.isArray(it.lsh_buckets)) {
      it.lsh_buckets.forEach((bCode, repIdx) => {
        const key = `r${repIdx}:${bCode}`;
        if (!lshBuckets[key]) lshBuckets[key] = [];
        if (!lshBuckets[key].includes(it.doc_id)) lshBuckets[key].push(it.doc_id);
      });
    }
    if (it.base_topic_key) {
      if (!residualTree[it.base_topic_key]) {
        residualTree[it.base_topic_key] = {
          baseConceptKey: it.base_concept_key || `concept:${it.base_topic_key}`,
          docIds: [],
          updatedAt: consolidatedAt,
        };
      }
      if (!residualTree[it.base_topic_key].docIds.includes(it.doc_id)) {
        residualTree[it.base_topic_key].docIds.push(it.doc_id);
      }
    }
  }

  let hasCentroid = false;
  let meanNorm = 0;
  let residualVariance = 0;
  let centroidPreview: number[] = [];
  if (vecs.length > 0 && mrlDim > 0) {
    const centroid = new Float64Array(mrlDim);
    for (const v of vecs) {
      for (let d = 0; d < mrlDim; d++) centroid[d] += Number(v[d]) || 0;
    }
    const invN = 1 / vecs.length;
    let normSq = 0;
    for (let d = 0; d < mrlDim; d++) {
      centroid[d] *= invN;
      normSq += centroid[d] * centroid[d];
    }
    meanNorm = Number(Math.sqrt(normSq).toFixed(4));
    let varSum = 0;
    for (const v of vecs) {
      let distSq = 0;
      for (let d = 0; d < mrlDim; d++) {
        const diff = (Number(v[d]) || 0) - centroid[d];
        distSq += diff * diff;
      }
      varSum += distSq;
    }
    residualVariance = Number((varSum / vecs.length).toFixed(4));
    centroidPreview = Array.from(centroid.slice(0, Math.min(8, mrlDim)), x => Number(x.toFixed(4)));
    hasCentroid = true;
  }

  const slabVersion = Math.max(1, Math.floor(Number(prevSlabVersion) || 0) + 1);
  const baseDesc = buildLiveBankingGeneralShardDescriptor(existingEntriesByDocId);
  const lshBucketCount = Object.keys(lshBuckets).length;

  return {
    slabVersion,
    consolidatedAt,
    docCount: cleanItems.length,
    verifiedDocCount,
    mrlDim: mrlDim || 256,
    embeddedCount,
    muveraFdeCount,
    lshBucketCount,
    lshBuckets,
    residualTree,
    pcaSummary: {
      hasCentroid,
      dim: mrlDim || 0,
      sampleCount: vecs.length,
      meanNorm,
      residualVariance,
      centroidPreview,
    },
    shardDescriptor: {
      ...baseDesc,
      units_count: cleanItems.length || baseDesc.units_count,
      delta_layer: "web_verified_delta",
      verified_units_count: verifiedDocCount,
      embedded_units_count: embeddedCount,
      muvera_fde_count: muveraFdeCount,
      lsh_bucket_count: lshBucketCount,
      slab_version: slabVersion,
      consolidated_at: consolidatedAt,
    },
  };
}

// =============================================================================
// Bi-Temporal Fact Versioning & Deterministic Stale-Fact Supersession
// (Zep/Graphiti arXiv:2501.13956, MemStrata arXiv:2606.26511,
//  T-GRAG arXiv:2508.01680, TG-RAG arXiv:2510.13590)
// =============================================================================

export type BiTemporalQueryIntent = "current" | "historical_comparison" | "as_of";

export interface BiTemporalFactRecord {
  factId: string;
  factKey: string;
  label: string;
  valueText: string;
  numericValue?: number;
  unit: string;
  valid_from: string;
  valid_to: string | null;
  ingested_at: string;
  supersedes_id?: string;
  superseded_by_id?: string;
  is_current: boolean;
  temporal_status: "current" | "superseded" | "historical";
  url: string;
  canonicalUrl?: string;
  title?: string;
  circularId?: string;
  domain?: string;
  subject?: BankingSyllabusSubject;
  stage?: BankingSyllabusStage;
  snippet?: string;
  fingerprint?: string;
}

export interface BiTemporalSupersessionEdge {
  edgeId: string;
  factKey: string;
  label: string;
  supersedes_id: string;
  new_fact_id: string;
  old_value: string;
  new_value: string;
  unit: string;
  numeric_delta?: number;
  valid_from: string;
  valid_to: string;
  ingested_at: string;
  older_url?: string;
  newer_url?: string;
  older_date?: string;
  newer_date?: string;
  circular_id?: string;
  reason: string;
  isTemporalSupersession: boolean;
}

export interface BiTemporalConflictInput {
  topicLabel?: string;
  unit?: string;
  newerUrl?: string;
  olderUrl?: string;
  newerYear?: number | string;
  olderYear?: number | string;
  claims?: Array<{
    valueText?: string;
    normVal?: number;
    url?: string;
    canonicalUrl?: string;
    title?: string;
    publishedDate?: string;
    year?: number | string;
    snippet?: string;
    isNewer?: boolean;
  }>;
  supersessionEdge?: Partial<BiTemporalSupersessionEdge>;
}

export interface BiTemporalSupersessionPlan {
  upsertedFacts: BiTemporalFactRecord[];
  invalidatedFacts: BiTemporalFactRecord[];
  edges: BiTemporalSupersessionEdge[];
  nextFactsById: Record<string, BiTemporalFactRecord>;
  invalidatedUrls: string[];
  invalidatedFactKeys: string[];
  invalidatedTopicTerms: string[];
  reason: string;
}

export interface BiTemporalQueryFilterResult {
  intent: BiTemporalQueryIntent;
  asOfDate: string | null;
  facts: BiTemporalFactRecord[];
  totalMatched: number;
  currentCount: number;
  supersededCount: number;
  comparisonPairs: Array<{
    factKey: string;
    label: string;
    from: BiTemporalFactRecord;
    to: BiTemporalFactRecord;
    numericDelta?: number;
  }>;
}

const BANKING_FACT_PATTERNS: ReadonlyArray<{
  key: string;
  label: string;
  regex: RegExp;
  unit: string;
  kind: "numeric" | "text";
}> = [
  {
    key: "reverse_repo_rate",
    label: "Reverse Repo Rate",
    regex: /\breverse\s+repo\s+rate\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "repo_rate",
    label: "Repo Rate",
    regex: /(?<!reverse\s)\brepo\s+rate\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "crr",
    label: "CRR",
    regex: /\b(?:crr|cash\s+reserve\s+ratio)\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "slr",
    label: "SLR",
    regex: /\b(?:slr|statutory\s+liquidity\s+ratio)\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "sdf_rate",
    label: "SDF Rate",
    regex: /\b(?:sdf(?:\s+rate)?|standing\s+deposit\s+facility)\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "msf_rate",
    label: "MSF Rate",
    regex: /\b(?:msf(?:\s+rate)?|marginal\s+standing\s+facility)\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "bank_rate",
    label: "Bank Rate",
    regex: /\bbank\s+rate\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent|bps)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "psl_target",
    label: "PSL Target",
    regex: /\b(?:psl|priority\s+sector\s+lending)\s+(?:target|cap|norm|quota|limit)s?\b[^0-9\n]{0,40}(\d+(?:\.\d{1,3})?)\s*(%|percent|per\s*cent)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "gdp_forecast",
    label: "GDP Forecast",
    regex: /\b(?:gdp\s+(?:growth|forecast|projection|estimate)|real\s+gdp)\b[^0-9\n]{0,48}(\d+(?:\.\d{1,2})?)\s*(%|percent|per\s*cent)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "cpi_inflation",
    label: "CPI Inflation Forecast",
    regex: /\b(?:cpi\s+inflation|inflation\s+projection|headline\s+inflation)\b[^0-9\n]{0,48}(\d+(?:\.\d{1,2})?)\s*(%|percent|per\s*cent)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "fiscal_deficit",
    label: "Fiscal Deficit Target",
    regex: /\bfiscal\s+deficit(?:\s+target)?\b[^0-9\n]{0,40}(\d+(?:\.\d{1,2})?)\s*(%|percent|per\s*cent)/gi,
    unit: "pct",
    kind: "numeric",
  },
  {
    key: "rbi_governor",
    label: "RBI Governor",
    regex: /\brbi\s+governor\s+(?:is|:|-|–|—)?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g,
    unit: "person",
    kind: "text",
  },
  {
    key: "committee_head",
    label: "Committee Head",
    regex: /\b([A-Za-z][A-Za-z\s]{3,32}committee)\s+(?:head(?:ed\s+by)?|chair(?:ed\s+by|man|person)?)\s*(?:is|:|-|–|—)?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g,
    unit: "person",
    kind: "text",
  },
];

export function normalizeFactKey(label: string, unit = ""): string {
  const raw = String(label || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s/_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const baseAliases: Array<[RegExp, string]> = [
    [/\breverse\s+repo/, "reverse_repo_rate"],
    [/\brepo\s+rate|\brepo\b/, "repo_rate"],
    [/\bcash\s+reserve\s+ratio|\bcrr\b/, "crr"],
    [/\bstatutory\s+liquidity\s+ratio|\bslr\b/, "slr"],
    [/\bstanding\s+deposit\s+facility|\bsdf\b/, "sdf_rate"],
    [/\bmarginal\s+standing\s+facility|\bmsf\b/, "msf_rate"],
    [/\bbank\s+rate\b/, "bank_rate"],
    [/\bpriority\s+sector\s+lending|\bpsl\b/, "psl_target"],
    [/\bgdp\b/, "gdp_forecast"],
    [/\bcpi\b|\binflation\b/, "cpi_inflation"],
    [/\bfiscal\s+deficit\b/, "fiscal_deficit"],
    [/\brbi\s+governor\b/, "rbi_governor"],
  ];
  let slug = "";
  for (const [re, canonical] of baseAliases) {
    if (re.test(raw)) {
      slug = canonical;
      break;
    }
  }
  if (!slug) {
    slug = raw
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "fact";
  }
  const cleanUnit = String(unit || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .replace(/^percent$|^percent.*$/, "pct");
  return cleanUnit ? `${slug}:${cleanUnit}` : slug;
}

export function normalizeTemporalDateIso(raw: string | number | undefined | null, fallbackIso = ""): string {
  const s = String(raw ?? "").trim();
  if (!s) return fallbackIso;
  const isoMatch = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const ymMatch = s.match(/\b(\d{4})-(\d{2})\b/);
  if (ymMatch) return `${ymMatch[1]}-${ymMatch[2]}-01`;
  const fyMatch = s.match(/\bFY\s*(?:20)?(\d{2})(?:\s*[-–/]\s*(?:20)?(\d{2}))?\b/i);
  if (fyMatch) {
    const startYr = 2000 + Number(fyMatch[1]);
    return `${startYr}-04-01`;
  }
  const parsedMs = Date.parse(s);
  if (Number.isFinite(parsedMs) && /\b20\d{2}\b/.test(s)) {
    return new Date(parsedMs).toISOString().slice(0, 10);
  }
  const yrMatch = s.match(/\b(19\d{2}|20\d{2})\b/);
  if (yrMatch) return `${yrMatch[1]}-01-01`;
  return fallbackIso;
}

function makeFactVersionId(factKey: string, valueText: string, validFrom: string, url = ""): string {
  const fp = computeContentFingerprint(`${factKey}|${valueText.toLowerCase().trim()}|${validFrom}|${canonicalizeWebSearchUrl(url) || url}`);
  const safeKey = factKey.replace(/[^a-z0-9:_-]+/gi, "_").slice(0, 40);
  return `fact:${safeKey}:${validFrom}:${fp.slice(0, 10)}`;
}

function parseNumericToken(valueText: string): number | undefined {
  const m = String(valueText || "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!m) return undefined;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : undefined;
}

export function detectHistoricalComparisonIntent(query: string): {
  intent: BiTemporalQueryIntent;
  asOfDate: string | null;
  includeSuperseded: boolean;
  reason: string;
} {
  const q = String(query || "").trim();
  const low = q.toLowerCase();
  if (!low) {
    return { intent: "current", asOfDate: null, includeSuperseded: false, reason: "empty_query_default_current" };
  }

  const asOfMatch = low.match(/\b(?:as\s+of|on\s+date|in\s+force\s+(?:on|in))\s+(20\d{2}(?:-\d{2}(?:-\d{2})?)?|fy\s*(?:20)?\d{2})\b/i);
  if (asOfMatch) {
    const asOfDate = normalizeTemporalDateIso(asOfMatch[1]);
    if (asOfDate) {
      return { intent: "as_of", asOfDate, includeSuperseded: true, reason: `as_of:${asOfDate}` };
    }
  }

  const fyPair = /\bfy\s*(?:20)?\d{2}\b.*\b(?:to|vs\.?|versus|and|compared\s+with)\b.*\bfy\s*(?:20)?\d{2}\b/i.test(q);
  const yearPair = /\b(20\d{2})\b.*\b(?:to|vs\.?|versus|and|compared\s+with)\b.*\b(20\d{2})\b/i.test(q);
  const histCue =
    /\b(?:what\s+changed|how\s+has\s+.+\s+changed|change\s+from|previous|earlier|prior|former|old\s+rate|historical|history\s+of|timeline|evolution|trend|superseded|over\s+time|compare|comparison|revision|revised\s+from|cut\s+from|hiked?\s+from|before\s+and\s+after)\b/i.test(
      low
    );

  if (fyPair || yearPair || histCue) {
    return {
      intent: "historical_comparison",
      asOfDate: null,
      includeSuperseded: true,
      reason: fyPair ? "fy_comparison" : yearPair ? "year_comparison" : "historical_keyword",
    };
  }

  return { intent: "current", asOfDate: null, includeSuperseded: false, reason: "default_current" };
}

export function extractBiTemporalFactsFromText({
  text,
  url = "",
  title = "",
  publishedDate = "",
  effectiveDate = "",
  ingestedAt = "",
  circularId = "",
  subject,
  stage,
}: {
  text: string;
  url?: string;
  title?: string;
  publishedDate?: string;
  effectiveDate?: string;
  ingestedAt?: string;
  circularId?: string;
  subject?: BankingSyllabusSubject;
  stage?: BankingSyllabusStage;
}): BiTemporalFactRecord[] {
  const body = String(text || "").trim();
  if (!body) return [];
  const ingestIso = ingestedAt ? String(ingestedAt) : new Date().toISOString();
  const fallbackDate = ingestIso.slice(0, 10);
  const docDate = normalizeTemporalDateIso(effectiveDate || publishedDate, "");
  const canonUrl = canonicalizeWebSearchUrl(url) || String(url || "");
  const domain = extractDomainFromUrl(canonUrl);
  const syllabus = extractBankingSyllabusMetadata({ url: canonUrl, title, snippet: body.slice(0, 400) });

  const lines = body
    .slice(0, 16_000)
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map(l => l.trim())
    .filter(l => l.length >= 6);

  const out: BiTemporalFactRecord[] = [];
  const seenKeys = new Set<string>();

  for (const line of lines.slice(0, 120)) {
    const cleanLine = sanitizeWebEvidenceField(line, { maxChars: 280, fieldName: "fact_line" }).cleanText;
    const effMatch = cleanLine.match(
      /\b(?:effective(?:\s+from)?|w\.?e\.?f\.?|with\s+effect\s+from|from|dated?)\s+(\d{4}-\d{2}-\d{2}|[A-Z][a-z]{2,8}\s+\d{1,2},?\s+20\d{2}|20\d{2}-\d{2}|\bFY\s*(?:20)?\d{2}\b|\b20\d{2}\b)/i
    );
    const lineYearMatch = cleanLine.match(/\b(201\d|202\d)\b/);
    const validFrom =
      normalizeTemporalDateIso(effMatch?.[1] || "", "") ||
      docDate ||
      normalizeTemporalDateIso(lineYearMatch?.[1] || "", fallbackDate);

    for (const pat of BANKING_FACT_PATTERNS) {
      pat.regex.lastIndex = 0;
      const m = pat.regex.exec(cleanLine);
      if (!m) continue;

      let factKey = normalizeFactKey(pat.key, pat.unit);
      let label = pat.label;
      let valueText = "";
      let numericValue: number | undefined;

      if (pat.kind === "numeric") {
        const numRaw = m[1];
        const unitRaw = String(m[2] || "%").toLowerCase();
        const isBps = unitRaw === "bps";
        const parsed = Number(numRaw);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > (isBps ? 10000 : 100)) continue;
        numericValue = isBps ? Number((parsed / 100).toFixed(4)) : parsed;
        valueText = isBps ? `${parsed} bps` : `${parsed.toFixed(parsed % 1 === 0 ? 2 : Math.min(3, (numRaw.split(".")[1] || "").length))}%`;
      } else {
        if (pat.key === "committee_head" && m[1] && m[2]) {
          label = `${m[1].trim()} Head`;
          factKey = normalizeFactKey(label, pat.unit);
          valueText = m[2].trim();
        } else {
          valueText = String(m[1] || "").trim();
        }
        if (valueText.length < 3 || /\b(?:the|and|for|was|are|has|new|rbi|sbi)\b/i.test(valueText)) continue;
      }

      const dedupSig = `${factKey}::${valueText.toLowerCase()}::${validFrom}`;
      if (seenKeys.has(dedupSig)) continue;
      seenKeys.add(dedupSig);

      const factId = makeFactVersionId(factKey, valueText, validFrom, canonUrl);
      out.push({
        factId,
        factKey,
        label,
        valueText,
        ...(numericValue !== undefined ? { numericValue } : {}),
        unit: pat.unit,
        valid_from: validFrom,
        valid_to: null,
        ingested_at: ingestIso,
        is_current: true,
        temporal_status: "current",
        url: String(url || canonUrl),
        canonicalUrl: canonUrl,
        title: title || domain,
        ...(circularId || syllabus?.circularId ? { circularId: circularId || syllabus?.circularId } : {}),
        domain,
        subject: subject || syllabus?.subject || "general-awareness",
        stage: stage || syllabus?.stage || "mains",
        snippet: cleanLine.slice(0, 220),
        fingerprint: computeContentFingerprint(`${factKey}:${valueText}:${validFrom}`),
      });
      if (out.length >= 24) return out;
    }
  }
  return out;
}

function factsValuesDiffer(a: BiTemporalFactRecord, b: BiTemporalFactRecord): boolean {
  if (a.numericValue !== undefined && b.numericValue !== undefined) {
    return Math.abs(a.numericValue - b.numericValue) > 1e-4;
  }
  return a.valueText.trim().toLowerCase() !== b.valueText.trim().toLowerCase();
}

function extractTopicTermsFromFactKey(factKey: string, label: string): string[] {
  const base = `${factKey.split(":")[0] || ""} ${label}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return Array.from(new Set(base.split(/\s+/).filter(t => t.length >= 2)));
}

/**
 * Plans non-destructive bi-temporal supersession:
 * - Never deletes old claims.
 * - Marks superseded claims with valid_to, superseded_by_id, is_current: false.
 * - Links newer claims via supersedes_id with valid_from and ingested_at.
 */
export function buildBiTemporalSupersessionPlan({
  facts = [],
  existingFactsById = {},
  conflictEdges = [],
  nowMs = Date.now(),
  nowIso = "",
  reason = "bi_temporal_supersession",
}: {
  facts?: BiTemporalFactRecord[];
  existingFactsById?: Record<string, BiTemporalFactRecord>;
  conflictEdges?: BiTemporalConflictInput[];
  nowMs?: number;
  nowIso?: string;
  reason?: string;
}): BiTemporalSupersessionPlan {
  const ingestIso = nowIso && nowIso.includes("T") ? nowIso : new Date(nowMs).toISOString();
  const fallbackDate = (nowIso || ingestIso).slice(0, 10);

  const nextFactsById: Record<string, BiTemporalFactRecord> = {};
  for (const [k, v] of Object.entries(existingFactsById || {})) {
    if (v && v.factId) nextFactsById[k] = { ...v };
  }

  const incoming: BiTemporalFactRecord[] = [];
  for (const f of Array.isArray(facts) ? facts : []) {
    if (!f?.factKey || !f?.valueText) continue;
    const validFrom = normalizeTemporalDateIso(f.valid_from, fallbackDate);
    const factId = f.factId || makeFactVersionId(f.factKey, f.valueText, validFrom, f.url);
    incoming.push({
      ...f,
      factId,
      valid_from: validFrom,
      valid_to: f.valid_to ?? null,
      ingested_at: f.ingested_at || ingestIso,
      is_current: true,
      temporal_status: "current",
    });
  }

  // Convert contradiction edges with clear temporal ordering into bi-temporal fact pairs
  for (const c of Array.isArray(conflictEdges) ? conflictEdges : []) {
    const claims = Array.isArray(c?.claims) ? c.claims : [];
    if (claims.length < 2) continue;
    const sorted = [...claims].sort((a, b) => {
      const da = normalizeTemporalDateIso(a?.publishedDate || a?.year, "");
      const db = normalizeTemporalDateIso(b?.publishedDate || b?.year, "");
      return db.localeCompare(da);
    });
    const newer = sorted[0];
    const older = sorted[1];
    const newerVal = String(newer?.valueText || "").trim();
    const olderVal = String(older?.valueText || "").trim();
    if (!newerVal || !olderVal || newerVal.toLowerCase() === olderVal.toLowerCase()) continue;

    const newerDate = normalizeTemporalDateIso(newer?.publishedDate || newer?.year || c?.newerYear, "");
    const olderDate = normalizeTemporalDateIso(older?.publishedDate || older?.year || c?.olderYear, "");
    if (!newerDate || !olderDate || newerDate <= olderDate) continue;

    const label = String(c?.topicLabel || "policy_metric").trim();
    const unit = String(c?.unit || "num").trim();
    const factKey = c?.supersessionEdge?.factKey || normalizeFactKey(label, unit);
    const olderUrl = String(older?.url || c?.olderUrl || "");
    const newerUrl = String(newer?.url || c?.newerUrl || "");
    incoming.push({
      factId: makeFactVersionId(factKey, olderVal, olderDate, olderUrl),
      factKey,
      label,
      valueText: olderVal,
      ...(typeof older?.normVal === "number" ? { numericValue: older.normVal } : parseNumericToken(olderVal) !== undefined ? { numericValue: parseNumericToken(olderVal) } : {}),
      unit,
      valid_from: olderDate,
      valid_to: null,
      ingested_at: ingestIso,
      is_current: true,
      temporal_status: "current",
      url: olderUrl,
      canonicalUrl: canonicalizeWebSearchUrl(olderUrl) || olderUrl,
      title: String(older?.title || label),
      domain: extractDomainFromUrl(olderUrl),
      snippet: String(older?.snippet || "").slice(0, 220),
    });
    incoming.push({
      factId: makeFactVersionId(factKey, newerVal, newerDate, newerUrl),
      factKey,
      label,
      valueText: newerVal,
      ...(typeof newer?.normVal === "number" ? { numericValue: newer.normVal } : parseNumericToken(newerVal) !== undefined ? { numericValue: parseNumericToken(newerVal) } : {}),
      unit,
      valid_from: newerDate,
      valid_to: null,
      ingested_at: ingestIso,
      is_current: true,
      temporal_status: "current",
      url: newerUrl,
      canonicalUrl: canonicalizeWebSearchUrl(newerUrl) || newerUrl,
      title: String(newer?.title || label),
      domain: extractDomainFromUrl(newerUrl),
      snippet: String(newer?.snippet || "").slice(0, 220),
    });
  }

  // Group all facts by factKey (existing + incoming) and sort chronologically
  const touchedKeys = new Set<string>(incoming.map(f => f.factKey));
  const upsertedMap = new Map<string, BiTemporalFactRecord>();
  const invalidatedMap = new Map<string, BiTemporalFactRecord>();
  const edges: BiTemporalSupersessionEdge[] = [];
  const invalidatedUrls = new Set<string>();
  const invalidatedFactKeys = new Set<string>();
  const invalidatedTopicTerms = new Set<string>();

  for (const fact of incoming) {
    if (!nextFactsById[fact.factId]) {
      nextFactsById[fact.factId] = fact;
      upsertedMap.set(fact.factId, fact);
    }
  }

  for (const factKey of touchedKeys) {
    const chain = Object.values(nextFactsById)
      .filter(f => f.factKey === factKey)
      .sort((a, b) => {
        const cmpDate = a.valid_from.localeCompare(b.valid_from);
        if (cmpDate !== 0) return cmpDate;
        const cmpIng = a.ingested_at.localeCompare(b.ingested_at);
        if (cmpIng !== 0) return cmpIng;
        return a.factId.localeCompare(b.factId);
      });

    if (chain.length < 2) continue;

    // Deduplicate identical consecutive values so we only supersede when fact actually changed
    const distinctChain: BiTemporalFactRecord[] = [];
    for (const item of chain) {
      const prev = distinctChain[distinctChain.length - 1];
      if (!prev || factsValuesDiffer(prev, item)) {
        distinctChain.push(item);
      } else {
        // Keep earliest valid_from for unchanged value, retain existing
        if (item.valid_from < prev.valid_from) {
          distinctChain[distinctChain.length - 1] = item;
        }
      }
    }
    if (distinctChain.length < 2) continue;

    for (let i = 0; i < distinctChain.length - 1; i += 1) {
      const older = distinctChain[i];
      const newer = distinctChain[i + 1];
      const wasAlreadyLinked =
        older.is_current === false &&
        older.superseded_by_id === newer.factId &&
        older.valid_to === newer.valid_from &&
        newer.supersedes_id === older.factId;
      if (wasAlreadyLinked) continue;

      const updatedOlder: BiTemporalFactRecord = {
        ...older,
        valid_to: newer.valid_from,
        superseded_by_id: newer.factId,
        is_current: false,
        temporal_status: "superseded",
      };
      const updatedNewer: BiTemporalFactRecord = {
        ...newer,
        supersedes_id: older.factId,
        valid_to: i === distinctChain.length - 2 ? null : newer.valid_to,
        is_current: i === distinctChain.length - 2,
        temporal_status: i === distinctChain.length - 2 ? "current" : "superseded",
      };

      nextFactsById[updatedOlder.factId] = updatedOlder;
      nextFactsById[updatedNewer.factId] = updatedNewer;
      invalidatedMap.set(updatedOlder.factId, updatedOlder);
      upsertedMap.set(updatedNewer.factId, updatedNewer);

      const numericDelta =
        updatedNewer.numericValue !== undefined && updatedOlder.numericValue !== undefined
          ? Number((updatedNewer.numericValue - updatedOlder.numericValue).toFixed(4))
          : undefined;

      edges.push({
        edgeId: `edge:${computeContentFingerprint(`${updatedOlder.factId}->${updatedNewer.factId}`).slice(0, 12)}`,
        factKey,
        label: updatedNewer.label || updatedOlder.label || factKey,
        supersedes_id: updatedOlder.factId,
        new_fact_id: updatedNewer.factId,
        old_value: updatedOlder.valueText,
        new_value: updatedNewer.valueText,
        unit: updatedNewer.unit || updatedOlder.unit || "num",
        ...(numericDelta !== undefined ? { numeric_delta: numericDelta } : {}),
        valid_from: updatedNewer.valid_from,
        valid_to: updatedNewer.valid_from,
        ingested_at: ingestIso,
        ...(updatedOlder.url ? { older_url: updatedOlder.url } : {}),
        ...(updatedNewer.url ? { newer_url: updatedNewer.url } : {}),
        older_date: updatedOlder.valid_from,
        newer_date: updatedNewer.valid_from,
        ...(updatedNewer.circularId ? { circular_id: updatedNewer.circularId } : {}),
        reason: String(reason || "bi_temporal_supersession").slice(0, 120),
        isTemporalSupersession: true,
      });

      if (updatedOlder.url) invalidatedUrls.add(updatedOlder.url);
      if (updatedOlder.canonicalUrl) invalidatedUrls.add(updatedOlder.canonicalUrl);
      if (updatedNewer.url) invalidatedUrls.add(updatedNewer.url);
      if (updatedNewer.canonicalUrl) invalidatedUrls.add(updatedNewer.canonicalUrl);
      invalidatedFactKeys.add(factKey);
      for (const term of extractTopicTermsFromFactKey(factKey, updatedNewer.label || updatedOlder.label)) {
        invalidatedTopicTerms.add(term);
      }
    }
  }

  return {
    upsertedFacts: Array.from(upsertedMap.values()),
    invalidatedFacts: Array.from(invalidatedMap.values()),
    edges,
    nextFactsById,
    invalidatedUrls: Array.from(invalidatedUrls).filter(Boolean),
    invalidatedFactKeys: Array.from(invalidatedFactKeys),
    invalidatedTopicTerms: Array.from(invalidatedTopicTerms),
    reason: String(reason || "bi_temporal_supersession").slice(0, 120),
  };
}

export function buildBiTemporalSupersessionShardItems({
  plan,
  nowIso = "",
}: {
  plan: BiTemporalSupersessionPlan;
  nowIso?: string;
}): BankingIndexShardItem[] {
  const allFactsMap = new Map<string, BiTemporalFactRecord>();
  for (const f of plan.invalidatedFacts || []) allFactsMap.set(f.factId, f);
  for (const f of plan.upsertedFacts || []) allFactsMap.set(f.factId, f);

  const items: BankingIndexShardItem[] = [];
  for (const f of allFactsMap.values()) {
    const canonUrl = f.canonicalUrl || canonicalizeWebSearchUrl(f.url) || f.url;
    const domain = f.domain || extractDomainFromUrl(canonUrl);
    const subj: BankingSyllabusSubject = f.subject || "general-awareness";
    const stage: BankingSyllabusStage = f.stage || "mains";
    const stages: BankingSyllabusStage[] = stage === "prelims" ? ["prelims", "mains"] : [stage];
    const stageMask = computeStageMask(stages);
    const syllabusNodes = inferSyllabusNodesFromText({
      title: f.label,
      snippet: f.snippet || "",
      subject: subj,
      stage,
    });
    const syllabusMask = computeSyllabusMask(syllabusNodes);
    const bodyText = `${f.label}: ${f.valueText} (valid ${f.valid_from}${f.valid_to ? ` to ${f.valid_to}` : " onwards"}, ${f.temporal_status})${f.snippet ? `\n${f.snippet}` : ""}`;
    const keywords = Array.from(
      new Set(
        `${f.label} ${f.factKey.split(":")[0]} ${f.valueText} ${f.temporal_status}`
          .toLowerCase()
          .split(/[^a-z0-9.%]+/)
          .filter(t => t.length >= 2)
      )
    );
    const syllabusMeta =
      extractBankingSyllabusMetadata({
        url: canonUrl,
        domain,
        title: `${f.label} (${f.valueText})`,
        snippet: bodyText,
      }) || {
        exam: "sbi-po" as const,
        stage,
        subject: subj,
        authorityKind: "central_bank" as const,
        effectiveDate: f.valid_from,
        ...(f.circularId ? { circularId: f.circularId } : {}),
        syllabusNodes,
      };

    items.push({
      url: f.url || canonUrl,
      doc_id: f.factId,
      session: LIVE_BANKING_WEB_SHARD_ID,
      kind: f.circularId ? "web_circular" : "web_authority",
      doc_type: f.circularId ? "l1_circular" : "l2_digest",
      granularity: f.circularId ? "L1" : "L2",
      exam: "sbi-po",
      exam_mask: computeExamMask(["sbi-po"]),
      subject: subj,
      source_subject: subj,
      stage,
      stages,
      stage_mask: stageMask,
      syllabus_nodes: syllabusNodes,
      syllabus_mask: syllabusMask,
      topic_key: f.factKey,
      title: `${f.label}: ${f.valueText}${f.is_current ? " (Current)" : ` (Superseded ${f.valid_to || ""})`}`,
      is_kb_pattern: false,
      part_idx: 0,
      total_parts: 1,
      turn_range: f.valid_from,
      date: f.valid_from || nowIso.slice(0, 10),
      effective_date: f.valid_from,
      ...(f.circularId ? { circular_id: f.circularId } : {}),
      provider: "direct_fetch",
      domain,
      authority_tier: "primary_authority",
      authority_score: f.is_current ? 0.95 : 0.72,
      fingerprint: f.fingerprint || computeContentFingerprint(bodyText),
      kb: Number((bodyText.length / 1024).toFixed(2)),
      concepts: [f.factKey, f.label],
      subtypes: [f.is_current ? "bitemporal_current" : "bitemporal_superseded"],
      hooks: f.supersedes_id ? [f.supersedes_id] : [],
      shifts: f.superseded_by_id ? [f.superseded_by_id] : [],
      outcome: f.is_current ? "current" : "superseded",
      archetypes: ["banking_fact"],
      questions: [],
      numbers: [f.valueText],
      keywords,
      body_tf: bodyText,
      tok_len: bodyText.split(/\s+/).filter(Boolean).length,
      sections: [f.label],
      summary: bodyText.slice(0, 320),
      related: [f.supersedes_id, f.superseded_by_id].filter((x): x is string => Boolean(x)),
      syllabus_meta: syllabusMeta,
      delta_layer: "web_verified_delta",
      valid_from: f.valid_from,
      valid_to: f.valid_to,
      ingested_at: f.ingested_at,
      ...(f.supersedes_id ? { supersedes_id: f.supersedes_id } : {}),
      ...(f.superseded_by_id ? { superseded_by_id: f.superseded_by_id } : {}),
      fact_key: f.factKey,
      fact_value: f.valueText,
      fact_unit: f.unit,
      is_current: f.is_current,
      temporal_status: f.temporal_status,
    });
  }
  return items;
}

export function filterBiTemporalFactsForQuery({
  facts = [],
  query = "",
  asOfDate = "",
  includeSuperseded,
}: {
  facts?: BiTemporalFactRecord[];
  query?: string;
  asOfDate?: string;
  includeSuperseded?: boolean;
}): BiTemporalQueryFilterResult {
  const list = Array.isArray(facts) ? facts : [];
  const detected = detectHistoricalComparisonIntent(query);
  const explicitAsOf = asOfDate ? normalizeTemporalDateIso(asOfDate, "") : null;
  const effectiveAsOf = explicitAsOf || detected.asOfDate;
  const effectiveIntent: BiTemporalQueryIntent = explicitAsOf
    ? "as_of"
    : includeSuperseded === true
      ? "historical_comparison"
      : detected.intent;
  const allowSuperseded =
    includeSuperseded === true ||
    effectiveIntent === "historical_comparison" ||
    effectiveIntent === "as_of";

  const qTerms = String(query || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      t =>
        t.length >= 2 &&
        ![
          "what", "changed", "from", "to", "vs", "the", "and", "for", "rate",
          "was", "is", "how", "compare", "history", "of", "in", "current",
          "latest", "now", "as", "on", "date", "rbi", "reserve", "bank", "india",
          "policy", "fy25", "fy26", "fy24", "fy27",
        ].includes(t)
    );

  let matched = list.filter(f => {
    if (!f) return false;
    if (effectiveIntent === "as_of" && effectiveAsOf) {
      if (f.valid_from > effectiveAsOf) return false;
      if (f.valid_to && effectiveAsOf >= f.valid_to) return false;
      return true;
    }
    if (!allowSuperseded && f.is_current === false) return false;
    return true;
  });

  if (qTerms.length > 0) {
    const mentionsReverse = qTerms.includes("reverse");
    const mentionsRepo = qTerms.includes("repo");
    const labelMatched = matched.filter(f => {
      if (mentionsRepo && !mentionsReverse && f.factKey.startsWith("reverse_repo")) return false;
      const hay = `${f.factKey.split(":")[0]} ${f.label}`.toLowerCase();
      return qTerms.some(t => hay.includes(t));
    });
    if (labelMatched.length > 0) {
      matched = labelMatched;
    } else {
      const snippetMatched = matched.filter(f => {
        const hay = `${f.snippet || ""} ${f.valueText}`.toLowerCase();
        return qTerms.some(t => hay.includes(t));
      });
      if (snippetMatched.length > 0) matched = snippetMatched;
    }
  }

  matched.sort((a, b) => {
    if (a.factKey !== b.factKey) return a.factKey.localeCompare(b.factKey);
    return b.valid_from.localeCompare(a.valid_from);
  });

  const comparisonPairs: BiTemporalQueryFilterResult["comparisonPairs"] = [];
  if (effectiveIntent === "historical_comparison") {
    const byKey = new Map<string, BiTemporalFactRecord[]>();
    for (const f of matched) {
      const arr = byKey.get(f.factKey) || [];
      arr.push(f);
      byKey.set(f.factKey, arr);
    }
    for (const [fk, arr] of byKey.entries()) {
      if (arr.length < 2) continue;
      const asc = [...arr].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
      const from = asc[0];
      const to = asc[asc.length - 1];
      const delta =
        to.numericValue !== undefined && from.numericValue !== undefined
          ? Number((to.numericValue - from.numericValue).toFixed(4))
          : undefined;
      comparisonPairs.push({
        factKey: fk,
        label: to.label || from.label || fk,
        from,
        to,
        ...(delta !== undefined ? { numericDelta: delta } : {}),
      });
    }
  }

  return {
    intent: effectiveIntent,
    asOfDate: effectiveAsOf,
    facts: matched,
    totalMatched: matched.length,
    currentCount: matched.filter(f => f.is_current !== false).length,
    supersededCount: matched.filter(f => f.is_current === false).length,
    comparisonPairs,
  };
}


