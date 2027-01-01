export const AI_STUDIO_URL_CONTEXT_MAX = 20;
export const AI_STUDIO_MAX_HOT_CORE_PARTS = 4;
export const AI_STUDIO_ROLLOVER_TOKENS_TARGET = "60k-80k tokens (about 15-20 mock questions)";
export const AI_STUDIO_SETUP_CHECKLIST: string[] = [
  "URL context: ON (max 20 URLs; use raw/plain-text index URLs, not JS-heavy SPAs)",
  "Code execution: ON (verifies Quant/DI arithmetic and logic in Python)",
  "Grounding with Google Search: ON only for revised banking norms / current affairs",
  "If a turn leaks an answer or goes messy: ⋮ -> Branch from here / Delete turn",
  "If answers conflict: open Compare mode to cross-check before saving to notes",
];

export interface SidxShardLike {
  id?: string;
  subject?: string;
  label?: string;
  url?: string;
  kb?: number;
}

export interface QuickBundlesLike {
  sidx_root?: string;
  core_plus_recent?: string[];
  llms?: string;
  llms_semantic?: string;
  llms_mentor?: string;
}

export interface AiStudioContinuityPreview {
  kind: "continuity" | "targeted" | "sidx";
  title: string;
  urls: string[];
  maxUrls: number;
  promptText: string;
  closeoutText: string;
  systemTemplateText: string;
  attemptHeaderText: string;
  setupChecklist: string[];
  rolloverWarning: string;
  includesCore: boolean;
  includesRecent: boolean;
  includesCatalog: boolean;
  matchedShardLabel: string;
  approxBytes: number;
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) && !/[\s\u0000-\u001f\u007f]/.test(trimmed);
}

function slugifySubject(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function dedupeSafeUrls(rawUrls: Array<string | undefined | null>, cap = AI_STUDIO_URL_CONTEXT_MAX): string[] {
  const maxCount = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : AI_STUDIO_URL_CONTEXT_MAX;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawUrls) {
    if (!isSafeHttpUrl(raw)) continue;
    const clean = raw.trim();
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function parsePartOrder(url: string): number {
  const pathPart = url.split("?")[0].split("#")[0];
  const m = pathPart.match(/-p(\d+)\.md$/i);
  return m ? Number(m[1]) : 1;
}

function collectPartUrls(rawUrls: Array<string | undefined | null>, pattern: RegExp): string[] {
  return dedupeSafeUrls(rawUrls, AI_STUDIO_URL_CONTEXT_MAX)
    .filter(u => pattern.test(u))
    .sort((a, b) => parsePartOrder(a) - parsePartOrder(b));
}

/**
 * Matches ALL shard parts (`cat-<subject>.md` or split `cat-<subject>-p1.md`, `p2.md`, ...)
 * for an active subject slug against `DATA.sidx_shards`.
 */
export function resolveSidxShards(
  shards: SidxShardLike[] | undefined,
  subject: string
): Array<{ url: string; label: string }> {
  const target = slugifySubject(subject);
  if (!target || target === "all-study" || !Array.isArray(shards)) return [];

  const matches: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();
  for (const shard of shards) {
    if (!shard || !isSafeHttpUrl(shard.url)) continue;
    const explicit = slugifySubject(shard.subject || "");
    const labelSlug = slugifySubject(shard.label || "").replace(/-p\d+$/, "");
    const urlPath = shard.url.split("?")[0].split("#")[0];
    const fileMatch = urlPath.match(/cat-([^/]+?)(?:-p\d+)?\.md$/i);
    const fileSlug = fileMatch ? slugifySubject(fileMatch[1]) : "";
    if (explicit === target || labelSlug === target || fileSlug === target) {
      const cleanUrl = shard.url.trim();
      if (seen.has(cleanUrl)) continue;
      seen.add(cleanUrl);
      matches.push({
        url: cleanUrl,
        label: String(shard.label || shard.subject || target).trim(),
      });
    }
  }
  return matches.sort((a, b) => parsePartOrder(a.url) - parsePartOrder(b.url));
}

/**
 * Matches the primary shard for an active subject slug against `DATA.sidx_shards`.
 * Supports single shards (`cat-general-awareness.md`), split shards (`cat-general-awareness-p1.md`),
 * and legacy `{ subject, url }` entries.
 */
export function resolveSidxShard(
  shards: SidxShardLike[] | undefined,
  subject: string
): { url: string; label: string } | null {
  return resolveSidxShards(shards, subject)[0] || null;
}

/**
 * Builds U-shaped URL list for Google AI Studio URL Context (<= 20 URLs):
 * primacy = `hot-core*.md` parts (capped at `AI_STUDIO_MAX_HOT_CORE_PARTS` so core never swallows all 20 slots),
 * middle = `hot-recent*.md` parts + subject shard part(s) + topic URLs,
 * recency = `sidx/root.md` (or highest-signal tail URL).
 */
export function buildContinuityUrls(opts: {
  quick?: QuickBundlesLike | null;
  topicUrls?: string[];
  shardUrl?: string;
  shardUrls?: string[];
  includeCatalog?: boolean;
  maxUrls?: number;
}): string[] {
  const cap = Math.min(AI_STUDIO_URL_CONTEXT_MAX, Math.max(1, Math.floor(opts.maxUrls ?? AI_STUDIO_URL_CONTEXT_MAX)));
  const corePlusRecent = Array.isArray(opts.quick?.core_plus_recent) ? opts.quick.core_plus_recent : [];
  const sidxRoot = isSafeHttpUrl(opts.quick?.sidx_root) ? opts.quick.sidx_root.trim() : "";

  const tail: string[] = [];
  if (opts.includeCatalog !== false && sidxRoot) {
    tail.push(sidxRoot);
  }

  const headCap = Math.min(AI_STUDIO_MAX_HOT_CORE_PARTS, Math.max(1, cap - tail.length));
  const head = dedupeSafeUrls(collectPartUrls(corePlusRecent, /hot[-_]?core(?:-p\d+)?\.md/i), headCap);

  const reserved = new Set<string>([...head, ...tail]);
  const recentParts = collectPartUrls(corePlusRecent, /hot[-_]?recent(?:-p\d+)?\.md/i);
  const shardParts = [
    ...(Array.isArray(opts.shardUrls) ? opts.shardUrls : []),
    ...(opts.shardUrl ? [opts.shardUrl] : []),
  ];
  const middleCandidates = [
    ...recentParts,
    ...shardParts,
    ...(Array.isArray(opts.topicUrls) ? opts.topicUrls : []),
  ];
  const middle = dedupeSafeUrls(
    middleCandidates.filter(u => isSafeHttpUrl(u) && !reserved.has(u.trim())),
    Math.max(0, cap - head.length - tail.length)
  );

  return dedupeSafeUrls([...head, ...middle, ...tail], cap);
}

/**
 * Copy-ready 2-tag mock header for Google AI Studio Playground attempts.
 */
export function buildMockAttemptHeader(
  mode: "ATTEMPT" | "REVEAL" = "ATTEMPT",
  bet: "SOLVE" | "50-50" | "SKIP" = "SOLVE"
): string {
  return `MODE: ${mode} | BET: ${bet}\n[Paste mock question + your raw thought process below]`;
}

/**
 * Standalone System Instructions template to paste once into Google AI Studio
 * (`aistudio.google.com` -> Playground -> System Instructions -> Save as "Study Master Template").
 * Covers Steps 1-9 without needing custom app UI inside Playground.
 */
export function buildAiStudioSystemInstructionsTemplate(): string {
  return [
    "You are my strict, proactive exam tutor for Google AI Studio Playground (URL context + Code execution ON).",
    "",
    "CORE COACHING RULES:",
    "1. Two-Beat Blind Audit + Anti-Sycophancy: Trace my raw thought process step-by-step first without peeking at any answer key; stop at the exact first step where logic diverges or leaks time, even if I sound confident.",
    "2. Explicit MODE/BET Gate: Every mock starts with `MODE: ATTEMPT | BET: SOLVE/50-50/SKIP` (or `MODE: REVEAL`). If `MODE: ATTEMPT`, silently remove any final number, option letter (A-E), or completed equation from your reply before sending — give ONLY 1 hint rung per turn.",
    "3. Just-in-Time Trigger Flash: Before grading, check my open Hot State / mistake IDs for 1 matching past cognitive trap (even from another subject) and flash only that 1-line cue first.",
    "4. Verify Math & Norms: Run Python (Code execution) to verify every Quant/DI calculation and twin drill. Flag `[VERIFIED]` only when matched to an official key or solved cold; tag unverified shortcuts `[DRAFT]` and re-check them before reuse. If a banking/GA norm changed, mark `[SUPERSEDES: <old>]` and use only the current value.",
    "5. State-Evidence Separation: Keep Turn 1 light (Hot State <=30 lines + 1 index URL). Do NOT ask to load topic pack URLs unless the current question actually hits that topic.",
    "6. Running State & Mistake Tags: On every wrong or slow question, append:",
    "   `[TRACK | Subject | Topic | Platform | Error | Action | Conf]`",
    "   `[STATE | Open: <IDs> | RecurringTrap: <name> | Done: <N>]`",
    "7. Student-Written Rule: After closing a mistake, wait for me to write `RULE: When I see <cue>, I will <action> instead of <old habit>.`, then reply with 1 edge case where it breaks.",
    "8. Rollover Trigger: Remind me to run the Sleep-Time Rollover prompt when finishing ~15-20 mock questions, switching subjects, after a corrected wrong AI derivation, or around 60k-80k messy tokens (150k-250k if clean).",
  ].join("\n");
}

/**
 * Sleep-Time Rollover prompt to paste into the **ending** Playground chat
 * before starting Session N+1. Prevents summary collapse and pre-computes
 * the next session's proactive kickoff.
 */
export function buildSessionCloseoutPrompt(topicLabel = ""): string {
  const scope = topicLabel.trim() ? `Focus on: ${topicLabel.trim()}\n` : "";
  return [
    "SLEEP-TIME ROLLOVER CLOSEOUT (compact text only — do NOT rewrite or summarize the whole chat; preserve exact edge cases):",
    scope + "Output ONLY these compact blocks so I can launch Session N+1 cleanly in Google AI Studio Playground:",
    "1. TRACK: One `[TRACK | Subject | Topic | Platform | Error | Action | Conf]` line per wrong or slow question.",
    "2. DELTA PATCHES to my Hot State (<=20 words each, keep my `RULE:` wording verbatim; tag `[VERIFIED]` if matched to key/cold twin, else `[DRAFT]`; mark replaced norms `[SUPERSEDES: old]`):",
    "- ADD: [ID | Date | Topic | Trigger | My Wrong Move | Exact Fix | Counterexample | LINKS_TO: <old-ID or none> | VERIFIED/DRAFT]",
    "- EDIT: [ID | Date | Topic | Trigger | My Wrong Move | Exact Fix | Counterexample | LINKS_TO: <old-ID or none> | VERIFIED/DRAFT]",
    "- EVICT: [ID] (only if solved cold twice without help)",
    "3. LINKS: Which old mistake ID shares today's root trap (flag any cluster of 3+).",
    "4. CALIBRATION: `High-Conf Wrong: X | Good Skips: Y | Missed Easy: Z`",
    "5. NEXT-SESSION KICKOFF: 3 confusable concept pairs to watch for + 1 cold warm-up question (NO answer) + the 1 URL to load first.",
    "6. End with ONE line: `NEXT DRILL:` naming the single highest-priority trap or twin drill to open the new chat with.",
  ].join("\n");
}

/**
 * Prompt to paste into a **brand-new** Google AI Studio Playground session with URL context enabled.
 */
export function buildContinuityStarterPrompt(opts: {
  urls: string[];
  question?: string;
  mode: "continuity" | "targeted" | "sidx";
  deltaContextNote?: string;
}): string {
  const cleanUrls = dedupeSafeUrls(opts.urls, AI_STUDIO_URL_CONTEXT_MAX);
  const q = String(opts.question || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, 1000);
  const header = cleanUrls.join("\n");
  const rolloverNote =
    `Rollover rule: remind me to start a fresh chat at ${AI_STUDIO_ROLLOVER_TOKENS_TARGET} for messy back-and-forth (150k-250k if clean/pruned), when switching subjects, or right after any corrected wrong derivation (never wait until 500k tokens).`;

  if (opts.mode === "continuity") {
    return [
      header,
      "",
      "Enable URL context + Code execution (Search ON only for revised GA/banking norms). Read every URL above (primacy = hot-core.md Mentor Profile + Mistake Radar, middle = hot-recent.md 14d digest, recency = sidx/root.md Mini Search Catalog).",
      "Continuity & Proactiveness Protocol:",
      "1. Follow my System Instructions strictly: Two-Beat Blind Audit, Anti-Sycophancy, `MODE: ATTEMPT | BET: SOLVE/50-50/SKIP` answer-withholding gate (strip any answer/option A-E while in ATTEMPT), Just-in-Time prior-trigger flash before grading, and `[TRACK | ...]` + `[STATE | Open | RecurringTrap | Done]` footers.",
      "2. State–Evidence Separation: Do NOT summarize all URLs or fetch extra pack URLs upfront. Immediately propose ONE proactive next step from my Weak Areas / Due Today / recent sessions (or 1 cold warm-up question), then wait for my next mock question + thought process.",
      "3. Only look up a specific topic URL from `sidx/root.md` when a question actually hits that topic. If `sidx/root.md` shows `# OVERFLOW:`, hop via the matching `[SUBJECT_CATALOGS]` shard (`cat-<subject>*.md`) instead of guessing URLs. Prefer `L1 Mastery` + `L2 Digest` URLs over raw multi-part session transcripts. Trust `[VERIFIED]` rules; re-check `[DRAFT]` shortcuts and respect `[SUPERSEDES: old]`.",
      rolloverNote,
      "Optional Sleep-Time Rollover carryover from Session N (paste below if you have one): <paste delta/CALIBRATION/NEXT-SESSION KICKOFF or leave blank>",
    ].join("\n");
  }

  if (opts.mode === "sidx") {
    return [
      header,
      "",
      "Enable URL context + Code execution. Read `hot-core.md` (Mentor Profile + Mistake Radar) first for continuity, then route using ONLY the Mini Search Catalog (`sidx/root.md` / shard URL) above — do NOT browse nested links blindly yet. If `sidx/root.md` shows `# OVERFLOW:`, hop to `[SUBJECT_CATALOGS]` (`cat-<subject>*.md`) first.",
      "- BRANCH A (Direct/Synthesis): If L1+L2 or <=14 [URL_TABLE] rows answer the question, output ONE copy-ready text code block with `hot-core.md` + those 1 to 14 exact URLs and an answer directive.",
      "- BRANCH B (Mega-Topic Raw Drill): Output ONE copy-ready text code block with `hot-core.md` + L1 Mastery + up to 2 L2 Digests + 1 to 2 matching Cluster Index URLs.",
      "Keep Two-Beat Blind Audit, `MODE:/BET:` gate, Anti-Sycophancy, `[TRACK | ...]`, and `[STATE | ...]` footers active.",
      rolloverNote,
      `Question: ${q}`,
    ].join("\n");
  }

  return [
    header,
    "",
    "Enable URL context + Code execution and read every URL above (primacy = Mentor Profile + Mistake Radar when present, middle = recent/topic digests, recency = exact target parts/catalog).",
    "Skip basics already CRUSHED, prioritize Out:BOTTLENECK / Out:SPEED_DRILL traps, audit my raw thought process before giving the official key (Two-Beat Blind Audit + `MODE:/BET:` gate + Anti-Sycophancy), emit `[STATE | ...]`, and cite exact FILE & Q# markers.",
    rolloverNote,
    `Question: ${q || "Summarize key exam traps and propose one proactive drill"}`,
  ].join("\n");
}

export function formatShortBundleLabel(url: string): string {
  const pathPart = String(url || "").split("?")[0].split("#")[0];
  const segments = pathPart.split("/").filter(Boolean);
  return segments[segments.length - 1] || url;
}

export function buildAiStudioContinuityPreview(opts: {
  mode: "continuity" | "targeted" | "sidx";
  quick?: QuickBundlesLike | null;
  shards?: SidxShardLike[];
  subject?: string;
  topicUrls?: string[];
  question?: string;
  maxUrls?: number;
}): AiStudioContinuityPreview {
  const matchedShards = resolveSidxShards(opts.shards, opts.subject || "");
  const matchedShard = matchedShards[0] || null;
  const totalCoreParts = collectPartUrls(
    Array.isArray(opts.quick?.core_plus_recent) ? opts.quick.core_plus_recent : [],
    /hot[-_]?core(?:-p\d+)?\.md/i
  ).length;
  const urls = buildContinuityUrls({
    quick: opts.quick,
    topicUrls: opts.topicUrls,
    shardUrls: matchedShards.map(s => s.url),
    includeCatalog: opts.mode !== "targeted" || (opts.topicUrls?.length || 0) < (opts.maxUrls ?? AI_STUDIO_URL_CONTEXT_MAX) - 2,
    maxUrls: opts.maxUrls ?? AI_STUDIO_URL_CONTEXT_MAX,
  });

  const promptText = buildContinuityStarterPrompt({
    urls,
    question: opts.question,
    mode: opts.mode,
  });
  const closeoutText = buildSessionCloseoutPrompt(
    opts.question && opts.question.length <= 80 ? opts.question : matchedShard?.label || ""
  );
  const systemTemplateText = buildAiStudioSystemInstructionsTemplate();
  const attemptHeaderText = buildMockAttemptHeader("ATTEMPT", "SOLVE");

  const includesCore = urls.some(u => /hot[-_]?core/i.test(u));
  const includesRecent = urls.some(u => /hot[-_]?recent/i.test(u));
  const includesCatalog = urls.some(u => /sidx\/root\.md/i.test(u));

  const title =
    opts.mode === "continuity"
      ? "Continuity Rollover · New Playground Chat"
      : opts.mode === "sidx"
        ? "Catalog Route + Continuity · New Playground Chat"
        : "Targeted Topic Route + Continuity";

  const coreOverflowNote =
    totalCoreParts > AI_STUDIO_MAX_HOT_CORE_PARTS
      ? ` (Note: ${totalCoreParts} hot-core parts found — capped at ${AI_STUDIO_MAX_HOT_CORE_PARTS}; prune mastered mistakes in Weak Areas & Mistake Radar.md.)`
      : "";

  return {
    kind: opts.mode,
    title,
    urls,
    maxUrls: AI_STUDIO_URL_CONTEXT_MAX,
    promptText,
    closeoutText,
    systemTemplateText,
    attemptHeaderText,
    setupChecklist: AI_STUDIO_SETUP_CHECKLIST.slice(),
    rolloverWarning: `Roll over at 60k-80k tokens (~15-20 messy mock questions) or 150k-250k if clean/pruned — don't wait for 500k tokens.${coreOverflowNote}`,
    includesCore,
    includesRecent,
    includesCatalog,
    matchedShardLabel: matchedShard?.label || "",
    approxBytes: new TextEncoder().encode(promptText).byteLength,
  };
}
