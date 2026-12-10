import {
  escapeHtml,
  formatStudyRichText,
  parseDailyBriefMarkdown,
  buildFlashcardDeck,
  scheduleCardSM2,
  previewSM2Intervals,
  isCardDue,
  sortStudyQueue,
  computeDeckStats,
  formatTrackLog,
  evaluateQuizAttempt,
} from "./lib/studio-core.mjs";
import {
  FINAL_FILTER_MODEL,
  FINAL_FILTER_LEVEL,
  tokenizeQuery,
  prepItemBm25,
  bm25fScore,
  decomposeQueryClauses,
  dotFloat,
  ballCarving,
  decodeInt8B64,
  buildMuveraProjectionTables,
  buildQueryMuveraFDE,
  rrfFuseCandidates,
  selectCandidatesForFinalFilter,
  buildFinalFilterPayload,
  applyFinalFilterVerdicts,
  sliceAnchorBlock,
  normalizeCommaNumsJs,
  AI_STUDIO_ANSWER_PROMPT,
  AI_STUDIO_SIDX_PROMPT,
  buildAiStudioPromptExport,
  extractUrlsFromRouterOutput,
  buildStep1AiStudioRouterPrompt,
} from "./lib/search-core.mjs";
import {
  cleanMentorProfileInstructions,
  assembleProjectContext,
  parseArtifactsFromResponse,
  parseMemoryNotesFromResponse,
  mergeProjectMemory,
  extractTrackTags,
  parseTrackTagFields,
  renderMarkdownSafe,
  buildSeedArtifacts,
  buildGroundedPromptExport,
  getArtifactDownloadInfo,
  THREAD_STATUS_META,
  makeThreadUid,
  ensureThreadSchema,
  ensureCoordinatorThread,
  getActiveThreadNodes,
  appendTurnPairToThread,
  branchFromUserNode,
  retryFromModelNode,
  switchNodeBranch,
  forkThreadFromNode,
  organizeThreadOverview,
  parseSlashCommand,
  parseMultiTaskInput,
} from "./lib/project-core.mjs";
import {
  BROWSER_KEYS_STORAGE_KEY,
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  parseBrowserApiKeys,
  maskApiKey,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  formatGeminiError,
  isModelUnavailableError,
  isModelWideOverloadError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  buildBrowserAttemptSequence,
  findNextCascadeIndex,
  extractNonThoughtText,
  buildBrowserGeminiUrl,
  buildBrowserLiveWsUrl,
} from "./lib/browser-keys.mjs";
const DATA = JSON.parse(document.getElementById("kb-data").textContent);
const SITE_ROOT = document.documentElement.dataset.root || "./";
const MAX_URLS = DATA.max_urls || 20;

const PROMPT_LINE = AI_STUDIO_ANSWER_PROMPT;
const RESUME_LINE = "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (L1), and final solved turns from my previous session. Skip CRUSHED basics, watch for my BOTTLENECK / SPEED_DRILL blind spots, and get ready for my next question + thought process.";
const SMART_BUNDLE_LINE = "Read every URL above via URL context (L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Skip CRUSHED basics, prioritize BOTTLENECK/SPEED_DRILL shifts, and answer with exact FILE & Q-MAP citations for my question:";
const REF_BUNDLE_LINE = "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations for my question:";
const TOPIC_INDEX_LINE = "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context (prioritize [BOTTLENECK]/[SPEED_DRILL]/[Trap] parts) and output ONE text code block containing ONLY the 1 to 14 most relevant Part URLs for my question, followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";
const SIDX_LINE = AI_STUDIO_SIDX_PROMPT;

function resolveSiteUrl(relPath) {
  if (!relPath) return "";
  if (/^https?:\/\//i.test(relPath)) return relPath;
  try {
    return new URL(relPath.replace(/^\/+/, ""), new URL(SITE_ROOT, window.location.href)).href;
  } catch {
    return SITE_ROOT + relPath.replace(/^\/+/, "");
  }
}

function extractRepoRelPath(rawUrl, b2BaseUrl = "") {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  const rawMatch = raw.match(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/(.+)$/i);
  if (rawMatch) return rawMatch[1].replace(/^\/+/, "");
  const cleanB2 = String(b2BaseUrl || "").trim().replace(/\/+$/, "");
  if (cleanB2 && raw.startsWith(cleanB2 + "/")) {
    return raw.slice(cleanB2.length + 1).replace(/^\/+/, "");
  }
  if (!/^https?:\/\//i.test(raw)) {
    return raw.replace(/^\/+/, "");
  }
  return "";
}

function buildPackFetchUrls(rawUrl, opts = {}) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return [];
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const proto = String(opts.locationProtocol || "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const rel = extractRepoRelPath(raw, b2Base);
  const localUrl = rel ? resolver(rel) : "";
  const b2Url = rel && b2Base ? `${b2Base}/${rel}` : "";
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const isCold = rel.startsWith("_ai_bundles/cold/");

  const candidates = [];
  if (proto === "file:") {
    candidates.push(raw, b2Url, localUrl);
  } else if (isLocal) {
    candidates.push(localUrl, raw, b2Url);
  } else if (isCold && b2Url) {
    candidates.push(b2Url, raw, localUrl);
  } else {
    candidates.push(localUrl, raw, b2Url);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

function resolveAudioTrackUrl(tr, opts = {}) {
  if (!tr || typeof tr !== "object") return "";
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const b2Url = tr.b2_url || (b2Base && rel ? `${b2Base}/${rel}` : "");
  if (isLocal && rel) {
    return resolver(rel);
  }
  const chosen = b2Url || tr.pages_path || tr.raw_url || rel;
  return chosen ? resolver(chosen) : "";
}

function resolveAudioFallbackUrl(tr, primarySrc, resolver = resolveSiteUrl) {
  if (!tr || typeof tr !== "object") return "";
  const fn = typeof resolver === "function" ? resolver : resolveSiteUrl;
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const cands = [
    tr.b2_url || "",
    tr.raw_url || "",
    tr.pages_path ? fn(tr.pages_path) : "",
    rel ? fn(rel) : "",
  ].filter(Boolean);
  return cands.find(u => u !== primarySrc) || "";
}

const memStore = {};
let lsBlocked = false;
function safeGet(k, defVal = "") {
  try {
    const v = localStorage.getItem(k);
    return v !== null ? v : (k in memStore ? memStore[k] : defVal);
  } catch {
    lsBlocked = true;
    return k in memStore ? memStore[k] : defVal;
  }
}
function safeSet(k, v) {
  memStore[k] = v;
  try {
    localStorage.setItem(k, v);
    lsBlocked = false;
    return true;
  } catch {
    lsBlocked = true;
    return false;
  }
}
function safeDel(k) {
  delete memStore[k];
  try {
    localStorage.removeItem(k);
  } catch {}
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

let activeMode = "packs";
let activeExam = (DATA.exams && DATA.exams[0]) || "sbi-po";
let activeSubject = "all";
let activeQuery = "";
let activeSemQuery = "";
let activeDocQuery = "";
let activeSearchSubj = "all-study";
let activeSearchTopicKey = "";
const selectedPacks = new Set();
const selectedExtraUrls = new Set();

const shardCache = {};
const ACTIVE_CACHE_NAME = "ai-kb-v7-" + (DATA.build_id || DATA.built);
let cacheCleaned = false;
let catalogObj = null;
let fdeRouterObj = null;
let muveraTables = null;
let lastDeepPhotoVecs = null;
let lastSmartBundlePayload = null;
let lastSearchCandidates = [];
let searchSeq = 0;
let searchDebounce = null;
let aiStudioRouteInFlight = false;

// Storage Keys
const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
const COACH_MODE_STORE = "ai_kb_coach_mode_v2";
const G4_RATE_STORE = "ai_kb_g4_sample_rate";
const PHONIC_TOKEN_STORE = "ai_kb_phonic_session_token";
const PHONIC_MINTER_STORE = "ai_kb_phonic_minter_url";
const SM2_STORE_KEY = "ai_kb_sm2_v1";
const PROJECT_INST_KEY = "ai_kb_project_inst_v1";
const PROJECT_MEMORY_KEY = "ai_kb_project_memory_v1";
const PROJECT_THREADS_KEY = "ai_kb_project_threads_v1";
const PROJECT_PINS_KEY = "ai_kb_project_pins_v1";
const PROJECT_ARTIFACTS_KEY = "ai_kb_project_artifacts_v1";
const SAVED_TRACKS_KEY = "ai_kb_saved_tracks_v1";

let browserPreferredKeyIndex = 0;
const browserUnavailableModels = new Map();
const browserOverloadedFallbacks = new Map();
const browserPairCooldowns = new Map();
const browserDisabledKeyCooldowns = new Map();
let browserDisabledPoolSig = "";
const BROWSER_UNAVAIL_TTL_MS = 10 * 60 * 1000;
const BROWSER_OVERLOAD_TTL_MS = 90 * 1000;
const BROWSER_PAIR_TTL_MS = 2 * 60 * 1000;
const BROWSER_DISABLED_TTL_MS = 60 * 60 * 1000;

function loadBrowserKeyPool() {
  return parseBrowserApiKeys(safeGet(BROWSER_KEYS_STORAGE_KEY, ""));
}

function getOrderedBrowserKeyEntries(keys) {
  const n = keys.length;
  if (!n) return [];
  const start = ((browserPreferredKeyIndex % n) + n) % n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    out.push({ idx, apiKey: keys[idx] });
  }
  return out;
}

function pruneBrowserTtlMap(map, ttl) {
  const now = Date.now();
  const active = [];
  for (const [k, ts] of map.entries()) {
    if (now - ts < ttl) active.push(k);
    else map.delete(k);
  }
  return active;
}

function getBrowserPoolSig(keys) {
  return keys.join("\n");
}

function getBrowserDisabledKeySet(keys) {
  const sig = getBrowserPoolSig(keys);
  if (sig !== browserDisabledPoolSig) {
    browserDisabledKeyCooldowns.clear();
    browserDisabledPoolSig = sig;
    return new Set();
  }
  const now = Date.now();
  const out = new Set();
  for (const [idx, ts] of browserDisabledKeyCooldowns.entries()) {
    if (now - ts < BROWSER_DISABLED_TTL_MS) out.add(idx);
    else browserDisabledKeyCooldowns.delete(idx);
  }
  return out;
}

function resetBrowserKeyHealthState() {
  browserPreferredKeyIndex = 0;
  browserUnavailableModels.clear();
  browserOverloadedFallbacks.clear();
  browserPairCooldowns.clear();
  browserDisabledKeyCooldowns.clear();
}

function syncKeysNavBadge() {
  const keys = loadBrowserKeyPool();
  const navBtn = document.getElementById("navKeysBtn");
  if (navBtn) {
    navBtn.textContent = keys.length > 0 ? `Keys (${keys.length})` : "Keys";
  }
  const countTag = document.getElementById("keysPoolCountTag");
  if (countTag) {
    countTag.textContent = `${keys.length} saved`;
  }
}

function renderKeysTab() {
  syncKeysNavBadge();
  const keys = loadBrowserKeyPool();
  const inp = document.getElementById("browserKeysInput");
  if (inp && document.activeElement !== inp && inp.dataset.dirty !== "1") {
    inp.value = safeGet(BROWSER_KEYS_STORAGE_KEY, "");
  }

  const nextIdx = keys.length ? ((browserPreferredKeyIndex % keys.length) + keys.length) % keys.length : -1;
  const nextTag = document.getElementById("keysActiveNextTag");
  if (nextTag) {
    nextTag.textContent = nextIdx >= 0 ? `Next key: #${nextIdx + 1} (${maskApiKey(keys[nextIdx])})` : "Next key: —";
  }

  const listEl = document.getElementById("browserKeysList");
  if (!listEl) return;
  if (!keys.length) {
    listEl.innerHTML = `<div class="meta">No browser API keys saved yet. Add 1 or more Gemini keys above to rotate automatically across Project, Search, and Audio${serverProjectHealth.serverAiAvailable ? " (currently falling back to server AI when available)" : ""}.</div>`;
    return;
  }

  const disabledSet = getBrowserDisabledKeySet(keys);
  const coolingPairs = pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS);
  listEl.innerHTML = "";
  keys.forEach((k, idx) => {
    const row = document.createElement("div");
    row.className = "key-vault-item" + (idx === nextIdx ? " next" : "");
    const isDisabled = disabledSet.has(idx);
    const hasCooling = coolingPairs.some(p => p.endsWith(`:${idx}`));
    const statusTag = isDisabled
      ? `<span class="meta-tag err">Auth Cooldown</span>`
      : hasCooling
      ? `<span class="meta-tag warn">Quota Cooldown</span>`
      : idx === nextIdx
      ? `<span class="meta-tag hit">Active Next</span>`
      : `<span class="meta-tag accent">Standby</span>`;
    row.innerHTML = `
      <div>
        <strong>Key #${idx + 1}</strong>
        <code class="inline-code" style="margin-left:6px;">${escapeHtml(maskApiKey(k))}</code>
        ${isVertexExpressKey(k) ? `<span class="meta-tag" style="margin-left:6px;">Vertex Express</span>` : ""}
      </div>
      <div>${statusTag}</div>`;
    listEl.appendChild(row);
  });
}

let keysUiInited = false;
function initKeysUI() {
  if (!keysUiInited) {
    keysUiInited = true;
    const inp = document.getElementById("browserKeysInput");
    if (inp) {
      inp.addEventListener("input", () => {
        inp.dataset.dirty = "1";
      });
    }

    const maskBtn = document.getElementById("toggleKeysMaskBtn");
    if (maskBtn && inp) {
      maskBtn.onclick = () => {
        const masked = inp.classList.toggle("masked");
        maskBtn.textContent = masked ? "Show Keys" : "Hide Keys";
        maskBtn.setAttribute("aria-pressed", masked ? "true" : "false");
      };
    }

    const saveBtn = document.getElementById("saveBrowserKeysBtn");
    if (saveBtn && inp) {
      saveBtn.onclick = () => {
        const raw = inp.value.trim();
        const parsed = parseBrowserApiKeys(raw);
        if (parsed.length) {
          safeSet(BROWSER_KEYS_STORAGE_KEY, parsed.join("\n"));
          inp.value = parsed.join("\n");
        } else {
          safeDel(BROWSER_KEYS_STORAGE_KEY);
          inp.value = "";
        }
        inp.dataset.dirty = "0";
        resetBrowserKeyHealthState();
        flashBtn(saveBtn, `Saved (${parsed.length}) ✓`);
        const st = document.getElementById("keysStatusMsg");
        if (st) {
          st.className = parsed.length ? "meta ok-txt" : "meta warn-txt";
          st.textContent = parsed.length
            ? `Saved ${parsed.length} key(s) in browser localStorage. All AI functions will rotate Keys 1..${parsed.length}.`
            : "Cleared all browser keys.";
        }
        renderKeysTab();
        refreshTutorStatusSummary();
        refreshLiveCoachVisibility();
      };
    }

    const resetBtn = document.getElementById("resetKeyRotationBtn");
    if (resetBtn) {
      resetBtn.onclick = () => {
        resetBrowserKeyHealthState();
        flashBtn(resetBtn, "Reset ✓");
        renderKeysTab();
      };
    }

    const clearBtn = document.getElementById("clearBrowserKeysBtn");
    if (clearBtn && inp) {
      clearBtn.onclick = () => {
        safeDel(BROWSER_KEYS_STORAGE_KEY);
        inp.value = "";
        inp.dataset.dirty = "0";
        resetBrowserKeyHealthState();
        const st = document.getElementById("keysStatusMsg");
        if (st) {
          st.className = "meta";
          st.textContent = "All browser keys removed from localStorage.";
        }
        renderKeysTab();
        refreshTutorStatusSummary();
        refreshLiveCoachVisibility();
      };
    }
  }
  renderKeysTab();
}

function refreshTutorStatusSummary() {
  const st = document.getElementById("tutorStatusSummary");
  if (!st) return;
  const browserKeys = loadBrowserKeyPool();
  if (browserKeys.length > 0) {
    st.textContent = `Browser Key Pool (${browserKeys.length} key${browserKeys.length === 1 ? "" : "s"}) active · Rotating Keys 1..${browserKeys.length}`;
    return;
  }
  if (serverProjectHealth.serverAiAvailable) {
    st.textContent = `Server Gemini (${serverProjectHealth.model}) active · Or add personal keys in Keys tab`;
    return;
  }
  if (!serverProjectHealth.checked) {
    st.textContent = "Checking AI availability...";
    return;
  }
  st.textContent = "No browser keys saved · Add Gemini keys in the Keys tab (or Copy Grounded Prompt & Paste Reply)";
}

let serverProjectHealth = { checked: false, serverAiAvailable: false, model: "gemini-4-hydrogen" };
async function checkServerProjectHealth(force = false) {
  if (serverProjectHealth.checked && !force) return serverProjectHealth;
  if (window.location.protocol === "file:") {
    serverProjectHealth = { checked: true, serverAiAvailable: false, model: "gemini-4-hydrogen" };
    return serverProjectHealth;
  }
  try {
    const resp = await fetch(resolveSiteUrl("api/project/health"), { cache: "no-store" });
    if (resp.ok) {
      const j = await resp.json();
      serverProjectHealth = {
        checked: true,
        serverAiAvailable: Boolean(j.serverAiAvailable),
        model: j.model || "gemini-4-hydrogen",
      };
      return serverProjectHealth;
    }
  } catch {}
  serverProjectHealth = { checked: true, serverAiAvailable: false, model: "gemini-4-hydrogen" };
  return serverProjectHealth;
}

// Studio State
const parsedBrief = DATA.daily_brief_md
  ? parseDailyBriefMarkdown(DATA.daily_brief_md)
  : (DATA.daily_brief || { date: "", items: [] });
const flashcardDeck = buildFlashcardDeck({
  journalRecords: DATA.journal_records || [],
  masteryDocs: DATA.mastery_docs || [],
});
const QUIZ_STORE_KEY = `ai_kb_quiz_v1::${parsedBrief.date || "latest"}`;

let studioSubMode = "flashcards"; // "flashcards" | "quiz"
let fcSubjectFilter = "all";
let fcTypeFilter = "all";
let fcDueOnly = true;
let fcQueue = [];
let fcCurrentId = "";
let fcFlipped = false;
let fcHintShown = false;
let fcStartMs = 0;
let fcTimerHandle = null;

let quizSectionFilter = "all";
let quizCurrentId = "";
let quizShowSummary = false;
let quizTimerHandle = null;
let quizActiveStartMs = 0;
let quizState = loadQuizState();

function loadSm2Progress() {
  try {
    const raw = JSON.parse(safeGet(SM2_STORE_KEY, "{}"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveSm2Progress(map) {
  safeSet(SM2_STORE_KEY, JSON.stringify(map));
}

function loadQuizState() {
  try {
    const raw = JSON.parse(safeGet(QUIZ_STORE_KEY, "{}"));
    return {
      answers: raw?.answers || {},
      checked: raw?.checked || {},
      timings: raw?.timings || {},
    };
  } catch {
    return { answers: {}, checked: {}, timings: {} };
  }
}

function saveQuizState() {
  safeSet(QUIZ_STORE_KEY, JSON.stringify(quizState));
}

// Header info
document.getElementById("subInfo").textContent =
  `${(DATA.topics || []).length} topics · ${DATA.packs.length} packs · ${flashcardDeck.length} recall cards · Prelims ${DATA.journey.prelims_days}d`;

const quickStudioBtn = document.getElementById("quickStudioBtn");
if (quickStudioBtn && parsedBrief.items.length) {
  quickStudioBtn.textContent = `Daily Brief (${parsedBrief.items.length})`;
}

function flashBtn(btn, label) {
  if (!btn) return;
  const prev = btn.dataset.origLabel || btn.textContent;
  btn.dataset.origLabel = prev;
  btn.classList.add("copied");
  btn.textContent = label;
  setTimeout(() => {
    btn.classList.remove("copied");
    btn.textContent = btn.dataset.origLabel;
  }, 1500);
}

async function copyText(txt, btn) {
  try {
    await navigator.clipboard.writeText(txt);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  flashBtn(btn, "Copied ✓");
}

async function fetchJsonCached(relPath) {
  if (!relPath) return null;
  if (shardCache[relPath]) return shardCache[relPath];
  const fullUrl = resolveSiteUrl(relPath);
  const verUrl = `${fullUrl}?v=${encodeURIComponent(DATA.build_id || DATA.built)}`;
  try {
    if ("caches" in window) {
      if (!cacheCleaned) {
        cacheCleaned = true;
        caches.keys().then(keys =>
          keys.forEach(k => {
            if (k.startsWith("ai-kb-") && k !== ACTIVE_CACHE_NAME) caches.delete(k).catch(() => {});
          })
        ).catch(() => {});
      }
      const cache = await caches.open(ACTIVE_CACHE_NAME);
      const hit = await cache.match(verUrl);
      if (hit) {
        const j = await hit.json();
        shardCache[relPath] = j;
        return j;
      }
      const resp = await fetch(verUrl);
      if (resp.ok) {
        cache.put(verUrl, resp.clone()).catch(() => {});
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    } else {
      const resp = await fetch(verUrl);
      if (resp.ok) {
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    }
  } catch {}
  return null;
}

function getGeneralShardList() {
  if (Array.isArray(catalogObj?.general_shards) && catalogObj.general_shards.length) {
    return catalogObj.general_shards;
  }
  if (catalogObj?.general_idx) {
    return [{ idx_path: catalogObj.general_idx, vecs_path: catalogObj.general_vecs || null }];
  }
  return [];
}

async function ensureSearchBootstrap() {
  if (!catalogObj) catalogObj = await fetchJsonCached("_ai_bundles/idx/catalog.json");
  const generalShards = getGeneralShardList();
  await Promise.all(
    generalShards
      .filter(s => s?.idx_path && !shardCache[s.idx_path])
      .map(s => fetchJsonCached(s.idx_path))
  );
  if (!fdeRouterObj && catalogObj?.fde_router) fdeRouterObj = await fetchJsonCached(catalogObj.fde_router);
}

function speakLocal(text, onEnd, cancelPrev = true) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (onEnd) onEnd();
  };
  const clean = String(text || "").trim();
  if (!clean || !("speechSynthesis" in window)) {
    finish();
    return;
  }
  const guard = setTimeout(finish, Math.min(9000, Math.max(1600, clean.length * 75)));
  try {
    if (cancelPrev) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices() || [];
    const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
    if (enIn) u.voice = enIn;
    u.lang = enIn ? enIn.lang : "en-IN";
    u.rate = 1.06;
    u.onend = () => { clearTimeout(guard); finish(); };
    u.onerror = () => { clearTimeout(guard); finish(); };
    window.speechSynthesis.speak(u);
  } catch {
    clearTimeout(guard);
    finish();
  }
}

function stopStudioTimers() {
  if (fcTimerHandle) {
    clearInterval(fcTimerHandle);
    fcTimerHandle = null;
  }
  if (quizTimerHandle) {
    clearInterval(quizTimerHandle);
    quizTimerHandle = null;
  }
}

function switchMode(mode) {
  activeMode = mode;
  document.querySelectorAll(".mode-btn").forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
  ["packs", "tutor", "studio", "search", "semantic", "journey", "audio", "keys"].forEach(m => {
    const el = document.getElementById("view-" + m);
    if (el) el.classList.toggle("hidden", m !== mode);
  });
  const wrapEl = document.querySelector("main.wrap");
  if (wrapEl) {
    wrapEl.classList.toggle("tutor-wide", mode === "tutor");
  }
  const wsBar = document.querySelector(".workspace-bar");
  if (wsBar) {
    wsBar.classList.toggle(
      "hidden",
      mode === "tutor" || mode === "studio" || mode === "journey" || mode === "audio" || mode === "keys"
    );
  }
  if (mode !== "studio") stopStudioTimers();
  if (mode === "tutor") initAndRenderTutor();
  if (mode === "studio") initAndRenderStudio();
  if (mode === "search") openSearchTab();
  if (mode === "journey") renderJourney();
  if (mode === "audio") initAudioAndSpeakingUI();
  if (mode === "keys") initKeysUI();
}

document.querySelectorAll(".mode-btn").forEach(btn => {
  btn.onclick = () => switchMode(btn.dataset.mode);
});

quickStudioBtn.onclick = () => {
  studioSubMode = "quiz";
  switchMode("studio");
};

// =========================================================================
// Studio: Active Recall Flashcards (SM-2) + Daily Practice Brief Timed Quiz
// =========================================================================
let studioInited = false;

function refreshStudioNavBadge() {
  const stats = computeDeckStats(flashcardDeck, loadSm2Progress(), todayIso());
  const navBtn = document.getElementById("navStudioBtn");
  if (navBtn) {
    navBtn.textContent = stats.due > 0 ? `Studio (${stats.due})` : "Studio";
  }
}

function renderStudioStats() {
  const progress = loadSm2Progress();
  const stats = computeDeckStats(flashcardDeck, progress, todayIso());
  const checkedItems = parsedBrief.items.filter(it => quizState.checked[it.id]);
  const quizEval = evaluateQuizAttempt(checkedItems, quizState.answers, quizState.timings);
  const quizSummaryLabel = checkedItems.length
    ? `${quizEval.correct}/${parsedBrief.items.length} (${quizEval.accuracyPct}%)`
    : `0/${parsedBrief.items.length} done`;

  document.getElementById("studioStats").innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Flashcards Due</div>
      <div class="stat-num">${stats.due} <span class="meta" style="font-size:0.78rem;">/ ${stats.total}</span></div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Mastered (≥6d)</div>
      <div class="stat-num">${stats.mastered}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Daily Brief Score</div>
      <div class="stat-num">${escapeHtml(quizSummaryLabel)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Reviewed Today</div>
      <div class="stat-num">${stats.reviewedToday}</div>
    </div>`;
  refreshStudioNavBadge();
}

function rebuildFlashcardQueue(preserveCurrent = false) {
  const progress = loadSm2Progress();
  const today = todayIso();
  const filtered = flashcardDeck.filter(c => {
    if (fcSubjectFilter !== "all" && c.subject !== fcSubjectFilter) return false;
    if (fcTypeFilter !== "all" && c.type !== fcTypeFilter) return false;
    if (fcDueOnly && !isCardDue(progress[c.id], today)) return false;
    return true;
  });
  fcQueue = sortStudyQueue(filtered, progress, today);
  if (preserveCurrent && fcCurrentId && fcQueue.some(c => c.id === fcCurrentId)) return;
  fcCurrentId = fcQueue[0]?.id || "";
  fcFlipped = false;
  fcHintShown = false;
  fcStartMs = Date.now();
}

function startFlashcardTimer() {
  if (fcTimerHandle) clearInterval(fcTimerHandle);
  if (activeMode !== "studio" || studioSubMode !== "flashcards" || !fcCurrentId || fcFlipped) return;
  fcTimerHandle = setInterval(() => {
    const el = document.getElementById("fcTimerReadout");
    if (!el || fcFlipped) return;
    const sec = (Date.now() - fcStartMs) / 1000;
    el.textContent = `${sec.toFixed(1)}s / 5s goal`;
    el.className = "timer-readout" + (sec > 5.0 ? " warn" : "");
  }, 100);
}

function renderFlashcardsPane() {
  const stage = document.getElementById("fcStageCard");
  const panel = document.getElementById("fcQueuePanel");
  const progress = loadSm2Progress();
  const today = todayIso();

  if (!fcQueue.length) {
    stopStudioTimers();
    const totalCount = flashcardDeck.length;
    stage.innerHTML = `
      <div class="card-face">
        <div class="title">${totalCount ? "All due flashcards cleared for today" : "No flashcards available yet"}</div>
        <div class="meta">
          ${totalCount
            ? "Every card in this filter is scheduled for a future interval. Uncheck 'Due Only' to review ahead or switch to Daily Brief Timed Quiz."
            : "Add topic-mastery profiles or journal entries to populate active recall cards."}
        </div>
        <div class="btns" style="margin-top:8px;">
          ${totalCount ? `<button type="button" class="primary-btn" id="fcShowAllBtn">Review All (${totalCount})</button>` : ""}
          <button type="button" class="good-btn" id="fcGoQuizBtn">Open Daily Brief Quiz (${parsedBrief.items.length})</button>
        </div>
      </div>`;
    panel.innerHTML = `
      <div class="title">Queue Summary</div>
      <div class="meta">0 cards currently due in this filter.</div>`;
    const showAllBtn = document.getElementById("fcShowAllBtn");
    if (showAllBtn) {
      showAllBtn.onclick = () => {
        fcDueOnly = false;
        document.getElementById("fcDueOnlyCheck").checked = false;
        rebuildFlashcardQueue(false);
        renderFlashcardsPane();
      };
    }
    const goQuizBtn = document.getElementById("fcGoQuizBtn");
    if (goQuizBtn) {
      goQuizBtn.onclick = () => switchStudioSubMode("quiz");
    }
    return;
  }

  let cardIdx = fcQueue.findIndex(c => c.id === fcCurrentId);
  if (cardIdx < 0) {
    cardIdx = 0;
    fcCurrentId = fcQueue[0].id;
  }
  const card = fcQueue[cardIdx];
  const cardState = progress[card.id] || null;
  const intervals = previewSM2Intervals(cardState, today);
  const elapsedSec = ((Date.now() - fcStartMs) / 1000).toFixed(1);
  const statusLabel = cardState?.requeue
    ? "RE-QUEUED"
    : isCardDue(cardState, today)
      ? "DUE NOW"
      : `NEXT ${cardState.intervalDays}D`;

  stage.innerHTML = `
    <div class="stage-head">
      <div class="meta" style="margin:0;">
        <span class="meta-tag accent">${escapeHtml(card.subjectLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.topic)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.typeLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag ${cardState?.requeue ? "err" : "hit"}">${escapeHtml(statusLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.provenance || "[S1]")}</span>
      </div>
      <div class="timer-readout ${Number(elapsedSec) > 5 ? "warn" : ""}" id="fcTimerReadout">${elapsedSec}s / 5s goal</div>
    </div>

    <div class="card-face">
      <div class="prompt-lead">${formatStudyRichText(card.front)}</div>

      ${card.hint && !fcFlipped ? `
        <div class="${fcHintShown ? "hint-box" : "hidden"}" id="fcHintBox">
          <strong>Cue:</strong> ${formatStudyRichText(card.hint)}
        </div>` : ""}

      <div class="btns" style="margin-top:6px;">
        ${!fcFlipped
          ? `<button type="button" class="primary-btn" id="fcFlipBtn" style="min-height:44px;padding:10px 20px;">Reveal 5s Trigger &amp; Answer (Space)</button>
             ${card.hint ? `<button type="button" id="fcHintBtn" style="min-height:44px;">${fcHintShown ? "Hide Hint" : "Show Hint (H)"}</button>` : ""}`
          : `<button type="button" id="fcNextSkipBtn">Skip to Next</button>`}
      </div>

      ${fcFlipped ? `
        <div class="answer-reveal" id="fcBackPanel">
          <div class="meta-tag hit" style="margin-bottom:6px;">Optimal Trigger / Rule</div>
          <div style="font-size:0.96rem;line-height:1.55;">${formatStudyRichText(card.back)}</div>
          <div class="btns" style="margin-top:12px;">
            <button type="button" class="batch-btn" id="fcCopyTrackOneBtn">Copy [TRACK] for This Card</button>
          </div>
          <div class="sm2-grid" role="group" aria-label="Spaced repetition confidence rating">
            <button type="button" class="sm2-btn sm2-again" data-rate="again"><span>1 · Again</span><span class="sm2-sub">${intervals.again}</span></button>
            <button type="button" class="sm2-btn sm2-hard" data-rate="hard"><span>2 · Hard</span><span class="sm2-sub">${intervals.hard}</span></button>
            <button type="button" class="sm2-btn sm2-good" data-rate="good"><span>3 · Good</span><span class="sm2-sub">${intervals.good}</span></button>
            <button type="button" class="sm2-btn sm2-easy" data-rate="easy"><span>4 · Easy</span><span class="sm2-sub">${intervals.easy}</span></button>
          </div>
        </div>` : ""}
    </div>`;

  // Wire card controls
  const flipBtn = document.getElementById("fcFlipBtn");
  if (flipBtn) {
    flipBtn.onclick = () => {
      fcFlipped = true;
      stopStudioTimers();
      renderFlashcardsPane();
    };
  }
  const hintBtn = document.getElementById("fcHintBtn");
  if (hintBtn) {
    hintBtn.onclick = () => {
      fcHintShown = !fcHintShown;
      renderFlashcardsPane();
    };
  }
  const skipBtn = document.getElementById("fcNextSkipBtn");
  if (skipBtn) {
    skipBtn.onclick = () => {
      const next = fcQueue[(cardIdx + 1) % fcQueue.length];
      fcCurrentId = next.id;
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
  }
  const trackOneBtn = document.getElementById("fcCopyTrackOneBtn");
  if (trackOneBtn) {
    trackOneBtn.onclick = () => {
      const line = formatTrackLog({
        subject: card.subjectLabel,
        topic: card.topic,
        platform: "Studio Recall",
        error: card.front.slice(0, 90),
        action: card.trigger || card.back.slice(0, 110),
      });
      copyText(line, trackOneBtn);
    };
  }
  stage.querySelectorAll(".sm2-btn").forEach(btn => {
    btn.onclick = () => rateCurrentFlashcard(btn.dataset.rate);
  });

  // Render Right-hand Queue Panel
  panel.innerHTML = `
    <div class="row" style="align-items:center;">
      <div class="title">Deck Queue</div>
      <span class="meta-tag tabular">${cardIdx + 1} / ${fcQueue.length}</span>
    </div>
    <div class="meta">Shortcuts: Space = Flip · 1–4 = Rate</div>
    <div class="queue-list" id="fcQueueList"></div>`;
  const qList = document.getElementById("fcQueueList");
  fcQueue.slice(0, 40).forEach((qCard, i) => {
    const qSt = progress[qCard.id];
    const tag = qSt?.requeue ? "Re-queue" : isCardDue(qSt, today) ? "Due" : `${qSt.intervalDays}d`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "queue-item" + (qCard.id === card.id ? " active" : "");
    const cleanFront = qCard.front.replace(/`/g, "");
    btn.innerHTML = `
      <span class="queue-item-title">${i + 1}. ${escapeHtml(cleanFront.slice(0, 74))}${cleanFront.length > 74 ? "…" : ""}</span>
      <span class="queue-item-meta">${escapeHtml(qCard.typeLabel)} · ${escapeHtml(tag)}</span>`;
    btn.onclick = () => {
      fcCurrentId = qCard.id;
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
    qList.appendChild(btn);
  });

  startFlashcardTimer();
}

function rateCurrentFlashcard(rating) {
  if (!fcCurrentId) return;
  const today = todayIso();
  const progress = loadSm2Progress();
  const nextState = scheduleCardSM2(progress[fcCurrentId], rating, today);
  progress[fcCurrentId] = nextState;
  saveSm2Progress(progress);

  const prevIdx = fcQueue.findIndex(c => c.id === fcCurrentId);
  rebuildFlashcardQueue(false);
  if (fcQueue.length && nextState.requeue && fcQueue.length > 1 && fcQueue[0].id === fcCurrentId) {
    // Move re-queued card one slot later when possible so learner sees another card first
    fcCurrentId = fcQueue[Math.min(1, fcQueue.length - 1)].id;
  } else if (fcQueue.length && prevIdx >= 0 && !fcDueOnly) {
    fcCurrentId = fcQueue[(prevIdx + 1) % fcQueue.length].id;
  }
  fcFlipped = false;
  fcHintShown = false;
  fcStartMs = Date.now();
  renderStudioStats();
  renderFlashcardsPane();
}

// =========================================================================
// Studio: Daily Practice Brief Timed Quiz Runner
// =========================================================================
function getFilteredQuizItems() {
  return (parsedBrief.items || []).filter(it => {
    if (quizSectionFilter === "all") return true;
    return it.kind === quizSectionFilter;
  });
}

function currentElapsedForQuizItem(itemId) {
  const saved = Number(quizState.timings[itemId] || 0);
  if (itemId === quizCurrentId && !quizState.checked[itemId] && quizActiveStartMs > 0) {
    return saved + (Date.now() - quizActiveStartMs) / 1000;
  }
  return saved;
}

function flushActiveQuizTiming() {
  if (quizCurrentId && !quizState.checked[quizCurrentId] && quizActiveStartMs > 0) {
    const delta = (Date.now() - quizActiveStartMs) / 1000;
    quizState.timings[quizCurrentId] = Number((Number(quizState.timings[quizCurrentId] || 0) + delta).toFixed(2));
    quizActiveStartMs = Date.now();
    saveQuizState();
  }
}

function startQuizTimer() {
  if (quizTimerHandle) clearInterval(quizTimerHandle);
  if (activeMode !== "studio" || studioSubMode !== "quiz" || !quizCurrentId || quizState.checked[quizCurrentId]) {
    return;
  }
  quizActiveStartMs = Date.now();
  quizTimerHandle = setInterval(() => {
    const el = document.getElementById("quizTimerReadout");
    if (!el || quizState.checked[quizCurrentId]) return;
    const sec = currentElapsedForQuizItem(quizCurrentId);
    el.textContent = `${sec.toFixed(1)}s elapsed`;
    el.className = "timer-readout" + (sec > 45.0 ? " warn" : "");
  }, 150);
}

function renderQuizPane() {
  const stage = document.getElementById("quizStageCard");
  const sidebar = document.getElementById("quizSidebarPanel");
  const summaryEl = document.getElementById("quizSummaryContainer");
  const items = getFilteredQuizItems();

  if (!items.length) {
    stopStudioTimers();
    stage.innerHTML = `<div class="title">No Daily Practice Brief drills found</div><div class="meta">Check <code>core/Daily Practice Brief.md</code> and rebuild.</div>`;
    sidebar.innerHTML = "";
    summaryEl.classList.add("hidden");
    return;
  }

  let curIdx = items.findIndex(it => it.id === quizCurrentId);
  if (curIdx < 0) {
    curIdx = 0;
    quizCurrentId = items[0].id;
  }
  const item = items[curIdx];
  const picked = quizState.answers[item.id] || "";
  const isChecked = Boolean(quizState.checked[item.id]);
  const isCorrect = isChecked && picked === item.correctKey;
  const elapsedSec = currentElapsedForQuizItem(item.id);

  stage.innerHTML = `
    <div class="stage-head">
      <div class="meta" style="margin:0;">
        <span class="meta-tag accent">${escapeHtml(item.label)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(item.subjectLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(parsedBrief.date || "Daily Brief")}</span>
      </div>
      <div class="timer-readout ${elapsedSec > 45 ? "warn" : ""}" id="quizTimerReadout">${elapsedSec.toFixed(1)}s elapsed</div>
    </div>

    <div class="title" style="margin-bottom:10px;">${escapeHtml(item.title)}</div>
    <div class="prompt-lead" style="font-size:0.96rem;">${formatStudyRichText(item.promptMarkdown).replace(/\n/g, "<br>")}</div>

    <div class="options-stack" id="quizOptionsStack">
      ${item.options.map(opt => {
        let cls = "opt-btn";
        let stateGlyph = "";
        if (isChecked) {
          if (opt.key === item.correctKey) {
            cls += " correct";
            stateGlyph = "✓ ";
          } else if (opt.key === picked) {
            cls += " wrong";
            stateGlyph = "✕ ";
          }
        } else if (opt.key === picked) {
          cls += " selected";
        }
        return `
          <button type="button" class="${cls}" data-opt="${opt.key}" ${isChecked ? "disabled" : ""}>
            <span class="opt-key">${stateGlyph}(${opt.key})</span>
            <span>${formatStudyRichText(opt.text)}</span>
          </button>`;
      }).join("")}
    </div>

    <div class="btns" style="margin-top:14px;">
      ${!isChecked
        ? `<button type="button" class="primary-btn" id="quizCheckBtn" ${picked ? "" : "disabled"} style="min-height:44px;padding:10px 20px;">Check Answer (Enter)</button>`
        : `<button type="button" class="primary-btn" id="quizNextBtn" style="min-height:44px;">${curIdx + 1 < items.length ? "Next Question →" : "Finish & Open Summary"}</button>
           <button type="button" class="batch-btn" id="quizTrackItemBtn">Copy [TRACK]</button>`}
    </div>

    ${isChecked ? `
      <div class="answer-reveal" id="quizSolutionBox">
        <div class="meta-tag ${isCorrect ? "hit" : "err"}" style="margin-bottom:6px;">
          ${isCorrect ? `✓ CORRECT · ${elapsedSec.toFixed(1)}s` : `✕ MISSED — EXPECTED (${escapeHtml(item.correctKey)}) · ${elapsedSec.toFixed(1)}s`}
        </div>
        ${item.thoughtProcess ? `<div style="font-size:0.88rem;line-height:1.55;white-space:pre-wrap;">${formatStudyRichText(item.thoughtProcess)}</div>` : ""}
        ${item.trigger ? `
          <div class="trigger-box ${isCorrect ? "" : "missed"}">
            <strong>5-Second Trigger:</strong> ${formatStudyRichText(item.trigger)}
          </div>` : ""}
      </div>` : ""}`;

  // Option selection
  stage.querySelectorAll(".opt-btn").forEach(btn => {
    btn.onclick = () => {
      if (quizState.checked[item.id]) return;
      quizState.answers[item.id] = btn.dataset.opt;
      saveQuizState();
      flushActiveQuizTiming();
      renderQuizPane();
    };
  });

  const checkBtn = document.getElementById("quizCheckBtn");
  if (checkBtn) {
    checkBtn.onclick = () => submitCurrentQuizQuestion(item.id);
  }

  const nextBtn = document.getElementById("quizNextBtn");
  if (nextBtn) {
    nextBtn.onclick = () => {
      if (curIdx + 1 < items.length) {
        quizCurrentId = items[curIdx + 1].id;
        renderQuizPane();
      } else {
        quizShowSummary = true;
        renderQuizPane();
        summaryEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    };
  }

  const trackItemBtn = document.getElementById("quizTrackItemBtn");
  if (trackItemBtn) {
    trackItemBtn.onclick = () => {
      const log = formatTrackLog({
        subject: item.subjectLabel,
        topic: item.title,
        platform: "Daily Practice Brief",
        error: isCorrect ? `Solved in ${elapsedSec.toFixed(1)}s` : `Picked (${picked}), expected (${item.correctKey}) in ${elapsedSec.toFixed(1)}s`,
        action: item.trigger || `Review ${item.label}`,
      });
      copyText(log, trackItemBtn);
    };
  }

  // Right-hand navigator sidebar
  const checkedCount = items.filter(it => quizState.checked[it.id]).length;
  sidebar.innerHTML = `
    <div class="row" style="align-items:center;">
      <div class="title">Drill Navigator</div>
      <span class="meta-tag tabular">${checkedCount} / ${items.length} done</span>
    </div>
    <div class="meta">Unspoiled until you click Check Answer.</div>
    <div class="quiz-nav-grid" id="quizNavGrid"></div>`;
  const navGrid = document.getElementById("quizNavGrid");
  items.forEach((it, idx) => {
    const ch = Boolean(quizState.checked[it.id]);
    const ok = ch && quizState.answers[it.id] === it.correctKey;
    const cls = "quiz-dot" + (it.id === item.id ? " current" : "") + (ch ? (ok ? " right" : " wrong") : "");
    const glyph = ch ? (ok ? "✓" : "✕") : "•";
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = `${glyph} ${idx + 1}`;
    b.title = `${it.label}: ${it.title}`;
    b.onclick = () => {
      flushActiveQuizTiming();
      quizCurrentId = it.id;
      renderQuizPane();
    };
    navGrid.appendChild(b);
  });

  // Render summary panel when toggled or all checked
  const checkedItems = items.filter(it => quizState.checked[it.id]);
  if (quizShowSummary || (checkedItems.length === items.length && items.length > 0)) {
    const evalRes = evaluateQuizAttempt(checkedItems, quizState.answers, quizState.timings);
    summaryEl.classList.remove("hidden");
    summaryEl.innerHTML = `
      <div class="card">
        <div class="row" style="align-items:center;">
          <div>
            <div class="title">Daily Brief Performance Summary</div>
            <div class="meta tabular">
              Score: <strong>${evalRes.correct}/${items.length}</strong> (${evalRes.accuracyPct}%) · Total Time: <strong>${evalRes.totalSec}s</strong> · Avg/Q: <strong>${evalRes.avgSec}s</strong>
            </div>
          </div>
          <div class="btns">
            <button type="button" class="good-btn" id="copyQuizTrackAllBtn" ${evalRes.trackLogs.length ? "" : "disabled"}>
              Copy Weak/Slow [TRACK] (${evalRes.trackLogs.length})
            </button>
          </div>
        </div>
        <div style="overflow-x:auto;margin-top:10px;">
          <table>
            <thead><tr><th>Item</th><th>Picked</th><th>Expected</th><th>Time</th><th>Verdict</th></tr></thead>
            <tbody>
              ${items.map(it => {
                const det = evalRes.details.find(d => d.id === it.id);
                if (!det) {
                  return `<tr><td>${escapeHtml(it.label)} · ${escapeHtml(it.title)}</td><td>—</td><td>—</td><td>—</td><td class="meta">Unattempted</td></tr>`;
                }
                const verdict = det.isCorrect
                  ? (det.isSlow ? `<span class="meta-tag warn">✓ Slow (&gt;45s)</span>` : `<span class="meta-tag hit">✓ Clean</span>`)
                  : `<span class="meta-tag err">✕ Missed</span>`;
                return `<tr>
                  <td><strong>${escapeHtml(it.label)}</strong> · ${escapeHtml(it.title)}</td>
                  <td class="tabular">(${escapeHtml(det.picked)})</td>
                  <td class="tabular">(${escapeHtml(det.expected)})</td>
                  <td class="tabular">${det.elapsedSec.toFixed(1)}s</td>
                  <td>${verdict}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
    const copyAllBtn = document.getElementById("copyQuizTrackAllBtn");
    if (copyAllBtn && evalRes.trackLogs.length) {
      copyAllBtn.onclick = () => copyText(evalRes.trackLogs.join("\n"), copyAllBtn);
    }
  } else {
    summaryEl.classList.add("hidden");
  }

  startQuizTimer();
}

function submitCurrentQuizQuestion(itemId) {
  if (!quizState.answers[itemId]) return;
  flushActiveQuizTiming();
  quizState.checked[itemId] = true;
  saveQuizState();
  stopStudioTimers();
  renderStudioStats();
  renderQuizPane();
}

function switchStudioSubMode(sub) {
  flushActiveQuizTiming();
  stopStudioTimers();
  studioSubMode = sub;
  document.getElementById("tabFlashcardsBtn").classList.toggle("active", sub === "flashcards");
  document.getElementById("tabFlashcardsBtn").setAttribute("aria-selected", String(sub === "flashcards"));
  document.getElementById("tabQuizBtn").classList.toggle("active", sub === "quiz");
  document.getElementById("tabQuizBtn").setAttribute("aria-selected", String(sub === "quiz"));
  document.getElementById("studioFlashcardsPane").classList.toggle("hidden", sub !== "flashcards");
  document.getElementById("studioQuizPane").classList.toggle("hidden", sub !== "quiz");
  if (sub === "flashcards") {
    fcStartMs = Date.now();
    renderFlashcardsPane();
  } else {
    renderQuizPane();
  }
}

function initAndRenderStudio() {
  if (!studioInited) {
    studioInited = true;

    const subjSel = document.getElementById("fcSubjectFilter");
    const uniqueSubjs = Array.from(new Set(flashcardDeck.map(c => c.subject))).sort();
    uniqueSubjs.forEach(s => {
      const cardSample = flashcardDeck.find(c => c.subject === s);
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = cardSample?.subjectLabel || s;
      subjSel.appendChild(opt);
    });

    subjSel.onchange = () => {
      fcSubjectFilter = subjSel.value;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcTypeFilter").onchange = e => {
      fcTypeFilter = e.target.value;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcDueOnlyCheck").onchange = e => {
      fcDueOnly = e.target.checked;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcShuffleBtn").onclick = () => {
      for (let i = fcQueue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [fcQueue[i], fcQueue[j]] = [fcQueue[j], fcQueue[i]];
      }
      fcCurrentId = fcQueue[0]?.id || "";
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
    document.getElementById("fcResetBtn").onclick = () => {
      safeDel(SM2_STORE_KEY);
      rebuildFlashcardQueue(false);
      renderStudioStats();
      renderFlashcardsPane();
    };

    document.getElementById("studioCopyWeakBtn").onclick = () => {
      const prog = loadSm2Progress();
      const weakCards = flashcardDeck.filter(c => {
        const st = prog[c.id];
        return st && (st.lapses > 0 || st.lastRating === "again" || st.lastRating === "hard");
      });
      const evalQuiz = evaluateQuizAttempt(
        parsedBrief.items.filter(it => quizState.checked[it.id]),
        quizState.answers,
        quizState.timings
      );
      const lines = [
        ...weakCards.map(c => formatTrackLog({
          subject: c.subjectLabel,
          topic: c.topic,
          platform: "Studio Recall",
          error: `Lapsed/Hard card: ${c.front.slice(0, 75)}`,
          action: c.trigger || c.back.slice(0, 100),
        })),
        ...evalQuiz.trackLogs,
      ];
      const btn = document.getElementById("studioCopyWeakBtn");
      if (!lines.length) {
        flashBtn(btn, "0 Weak Items");
        return;
      }
      copyText(lines.join("\n"), btn);
    };

    document.getElementById("tabFlashcardsBtn").onclick = () => switchStudioSubMode("flashcards");
    document.getElementById("tabQuizBtn").onclick = () => switchStudioSubMode("quiz");

    document.getElementById("quizSectionFilter").onchange = e => {
      flushActiveQuizTiming();
      quizSectionFilter = e.target.value;
      const items = getFilteredQuizItems();
      quizCurrentId = items[0]?.id || "";
      renderQuizPane();
    };
    document.getElementById("quizSummaryToggleBtn").onclick = () => {
      quizShowSummary = !quizShowSummary;
      renderQuizPane();
    };
    document.getElementById("quizResetBtn").onclick = () => {
      stopStudioTimers();
      quizState = { answers: {}, checked: {}, timings: {} };
      saveQuizState();
      quizShowSummary = false;
      const items = getFilteredQuizItems();
      quizCurrentId = items[0]?.id || "";
      renderStudioStats();
      renderQuizPane();
    };

    document.addEventListener("keydown", e => {
      if (activeMode !== "studio") return;
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (studioSubMode === "flashcards" && fcCurrentId) {
        if (e.code === "Space" && !fcFlipped) {
          e.preventDefault();
          fcFlipped = true;
          stopStudioTimers();
          renderFlashcardsPane();
        } else if (e.key.toLowerCase() === "h" && !fcFlipped) {
          fcHintShown = !fcHintShown;
          renderFlashcardsPane();
        } else if (fcFlipped && ["1", "2", "3", "4"].includes(e.key)) {
          const map = { 1: "again", 2: "hard", 3: "good", 4: "easy" };
          rateCurrentFlashcard(map[e.key]);
        }
      } else if (studioSubMode === "quiz" && quizCurrentId && e.key === "Enter") {
        if (!quizState.checked[quizCurrentId] && quizState.answers[quizCurrentId]) {
          submitCurrentQuizQuestion(quizCurrentId);
        }
      }
    });

    rebuildFlashcardQueue(false);
  }

  renderStudioStats();
  switchStudioSubMode(studioSubMode);
}

// =========================================================================
// Subject Packs & Topic Continuity
// =========================================================================
function renderQuick() {
  const root = document.getElementById("quickBar");
  root.innerHTML = "";
  const items = [
    {
      label: "Copy Mini Search Catalog",
      cls: "chip ok",
      fn: b => copyText(buildAiStudioPromptExport({ urls: [DATA.quick.sidx_root], mode: "sidx", question: activeDocQuery.trim() }), b),
    },
    { label: "Copy Core + Recent", cls: "chip", fn: b => copyText(DATA.quick.core_plus_recent.join("\n") + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Semantic Map", cls: "chip", fn: b => copyText(DATA.quick.llms_semantic + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Master llms.txt", cls: "chip", fn: b => copyText(DATA.quick.llms + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Mentor Pack", cls: "chip", fn: b => copyText(DATA.quick.llms_mentor + "\n\n" + PROMPT_LINE, b) },
  ];
  items.forEach(it => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = it.cls;
    btn.textContent = it.label;
    btn.onclick = () => it.fn(btn);
    root.appendChild(btn);
  });
}

function renderExamTabs() {
  const box = document.getElementById("examTabs");
  const exams = DATA.exams || [];
  if (exams.length <= 1) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = "";
  exams.forEach(ex => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeExam === ex ? " active" : "");
    b.textContent = "Exam: " + ex.toUpperCase();
    b.onclick = () => {
      activeExam = ex;
      renderExamTabs();
      renderList();
      if (catalogObj) {
        renderSearchTopicTabs();
        runHybridSearch(false);
      }
    };
    box.appendChild(b);
  });
}

function renderTabs() {
  const tabs = document.getElementById("subjectTabs");
  tabs.innerHTML = "";
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "chip" + (activeSubject === "all" ? " active" : "");
  allBtn.textContent = "All";
  allBtn.onclick = () => { activeSubject = "all"; renderTabs(); renderList(); };
  tabs.appendChild(allBtn);

  DATA.subjects.forEach(s => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSubject === s.slug ? " active" : "");
    b.textContent = s.label;
    b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
    tabs.appendChild(b);
  });
}

function buildTopicCard(tc) {
  const card = document.createElement("div");
  card.className = "card";
  const sessList = (DATA.packs || []).filter(p => p.topic_key === tc.topic_key && p.kind === "subtopic");
  const l1l2 = [...(tc.l1_url ? [tc.l1_url] : []), ...(tc.l2_urls || [])].slice(0, 6);

  const row = document.createElement("div");
  row.className = "row";
  const left = document.createElement("div");
  left.innerHTML = `
    <div class="title">${escapeHtml(tc.title)}</div>
    <div class="meta tabular">
      <span class="meta-tag accent">${escapeHtml(tc.subject_label)}</span>
      <span class="meta-sep">·</span>
      ${tc.sessions_count} session(s) · ${tc.parts_count} raw part(s) · ~${tc.est_tokens_k}K tokens
    </div>`;

  const btns = document.createElement("div");
  btns.className = "btns";
  if (tc.resume_urls && tc.resume_urls.length) {
    const rb = document.createElement("button");
    rb.type = "button";
    rb.className = "good-btn";
    rb.textContent = `Resume (${tc.resume_urls.length})`;
    rb.onclick = () => copyText(tc.resume_urls.join("\n") + "\n\n" + RESUME_LINE, rb);
    btns.appendChild(rb);
  }
  if (l1l2.length) {
    const lb = document.createElement("button");
    lb.type = "button";
    lb.className = "copy-btn";
    lb.textContent = `L1+L2 (${l1l2.length})`;
    lb.onclick = () => copyText(l1l2.join("\n") + "\n\n" + PROMPT_LINE, lb);
    btns.appendChild(lb);
  }
  const sb = document.createElement("button");
  sb.type = "button";
  sb.className = "idx-btn copy-btn";
  sb.textContent = "Search";
  sb.onclick = () => {
    activeSearchSubj = tc.subject;
    activeSearchTopicKey = tc.topic_key;
    switchMode("search");
  };
  btns.appendChild(sb);

  row.appendChild(left);
  row.appendChild(btns);
  card.appendChild(row);

  if (sessList.length || (tc.raw_index_urls && tc.raw_index_urls.length)) {
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = `Sessions (${sessList.length}) & Topic Raw Index`;
    det.appendChild(sum);

    if (tc.raw_index_urls && tc.raw_index_urls.length) {
      const idxDiv = document.createElement("div");
      idxDiv.className = "parts";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "batch-btn";
      b.textContent = `Copy Topic Raw Index (${tc.raw_index_urls.length} URL)`;
      b.onclick = () => copyText(tc.raw_index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, b);
      idxDiv.appendChild(b);
      det.appendChild(idxDiv);
    }

    sessList.forEach((sp, i) => {
      const sRow = document.createElement("div");
      sRow.className = "row";
      sRow.style.marginTop = "8px";
      sRow.style.paddingTop = "8px";
      sRow.style.borderTop = "1px solid var(--border)";
      sRow.innerHTML = `<div><div class="meta tabular"><strong>S${i + 1}:</strong> ${escapeHtml(sp.title)} (${sp.urls.length} parts · ${sp.kb.toFixed(0)} KB)</div></div>`;
      const sBtns = document.createElement("div");
      sBtns.className = "btns";
      if (sp.urls.length > MAX_URLS && sp.index_urls?.length) {
        const bi = document.createElement("button");
        bi.type = "button";
        bi.className = "batch-btn";
        bi.textContent = "Index";
        bi.onclick = () => copyText(sp.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, bi);
        sBtns.appendChild(bi);
      } else {
        const bc = document.createElement("button");
        bc.type = "button";
        bc.className = "batch-btn";
        bc.textContent = `Copy (${sp.urls.length})`;
        bc.onclick = () => copyText(sp.urls.join("\n") + "\n\n" + PROMPT_LINE, bc);
        sBtns.appendChild(bc);
      }
      const bTail = document.createElement("button");
      bTail.type = "button";
      bTail.className = "part-btn";
      bTail.textContent = "Tail";
      bTail.onclick = () => copyText(sp.urls.slice(-2).join("\n") + "\n\n" + PROMPT_LINE, bTail);
      sBtns.appendChild(bTail);
      sRow.appendChild(sBtns);
      det.appendChild(sRow);
    });
    card.appendChild(det);
  }
  return card;
}

function buildCard(pack) {
  const card = document.createElement("div");
  const overLimit = pack.urls.length > MAX_URLS;
  const hasIndex = pack.index_urls && pack.index_urls.length > 0;
  const isSel = selectedPacks.has(pack.name);
  card.className = "card" + (isSel ? " selected" : "");

  const row = document.createElement("div");
  row.className = "row";
  const left = document.createElement("div");
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = pack.title;

  const meta = document.createElement("div");
  meta.className = "meta tabular";
  const subjTag = `<span class="meta-tag accent">${escapeHtml(pack.subject_label)}</span>`;
  const idxTag = overLimit && hasIndex ? ` <span class="meta-sep">·</span> <span class="meta-tag">Index: ${pack.index_urls.length} URL</span>` : "";
  const fTitles = pack.file_titles || [];
  const topicPreview = fTitles.length
    ? `<br><strong>Topics:</strong> ${escapeHtml(fTitles.slice(0, 5).join(", "))}${fTitles.length > 5 ? ` (+${fTitles.length - 5} more)` : ""}`
    : "";
  meta.innerHTML = `${subjTag}${idxTag} <span class="meta-sep">·</span> ${pack.urls.length} URL(s) · ${pack.kb.toFixed(1)} KB · ${pack.files.length} file(s)${topicPreview}`;
  left.appendChild(title);
  left.appendChild(meta);

  const btns = document.createElement("div");
  btns.className = "btns";
  if (pack.resume_urls && pack.resume_urls.length > 0) {
    const resBtn = document.createElement("button");
    resBtn.type = "button";
    resBtn.className = "good-btn";
    resBtn.textContent = `Resume (${pack.resume_urls.length})`;
    resBtn.onclick = () => copyText(pack.resume_urls.join("\n") + "\n\n" + RESUME_LINE, resBtn);
    btns.appendChild(resBtn);
  }
  if (overLimit && hasIndex) {
    const idxBtn = document.createElement("button");
    idxBtn.type = "button";
    idxBtn.className = "copy-btn idx-btn";
    idxBtn.textContent = "Copy Index";
    idxBtn.onclick = () => copyText(pack.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, idxBtn);
    btns.appendChild(idxBtn);
  } else {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => copyText(pack.urls.join("\n") + "\n\n" + PROMPT_LINE, copyBtn);
    btns.appendChild(copyBtn);
  }
  if (pack.related && pack.related.length > 0) {
    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.textContent = "+Links";
    linkBtn.onclick = () => {
      const combined = Array.from(new Set([...pack.urls.slice(0, 15), ...pack.related.map(r => r.url)])).slice(0, MAX_URLS);
      copyText(combined.join("\n") + "\n\n" + PROMPT_LINE, linkBtn);
    };
    btns.appendChild(linkBtn);
  }
  const selBtn = document.createElement("button");
  selBtn.type = "button";
  selBtn.className = "sel-btn" + (isSel ? " on" : "");
  selBtn.textContent = isSel ? "✓ Added" : "+ Mix";
  selBtn.onclick = () => {
    if (selectedPacks.has(pack.name)) selectedPacks.delete(pack.name);
    else selectedPacks.add(pack.name);
    renderList();
    updateMixBar();
  };
  btns.appendChild(selBtn);

  row.appendChild(left);
  row.appendChild(btns);
  card.appendChild(row);

  if (pack.urls.length > 1 || fTitles.length > 0 || (pack.related && pack.related.length)) {
    const det = document.createElement("details");
    if (overLimit) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = overLimit
      ? `Parts (${pack.urls.length} URLs — use Copy Index or 20-URL batch)`
      : `Files/Topics (${fTitles.length || pack.files.length}) · ${pack.urls.length} URL(s)`;
    det.appendChild(sum);
    if (fTitles.length) {
      const fList = document.createElement("div");
      fList.className = "meta";
      fList.innerHTML = `<strong>Included:</strong> ${escapeHtml(fTitles.join(" · "))}`;
      det.appendChild(fList);
    }
    if (overLimit) {
      const batchWrap = document.createElement("div");
      batchWrap.className = "parts";
      for (let start = 0; start < pack.urls.length; start += MAX_URLS) {
        const slice = pack.urls.slice(start, start + MAX_URLS);
        const b = document.createElement("button");
        b.type = "button";
        b.className = "batch-btn";
        b.textContent = `Batch P${start + 1}–P${start + slice.length}`;
        b.onclick = () => copyText(slice.join("\n") + "\n\n" + PROMPT_LINE, b);
        batchWrap.appendChild(b);
      }
      det.appendChild(batchWrap);
    }
    if (pack.urls.length > 1) {
      const partsDiv = document.createElement("div");
      partsDiv.className = "parts";
      pack.urls.forEach((u, i) => {
        const pb = document.createElement("button");
        pb.type = "button";
        pb.className = "part-btn";
        pb.textContent = `P${i + 1}`;
        pb.onclick = () => copyText(u + "\n\n" + PROMPT_LINE, pb);
        partsDiv.appendChild(pb);
      });
      det.appendChild(partsDiv);
    }
    if (pack.related && pack.related.length) {
      const ul = document.createElement("ul");
      ul.className = "rel-list";
      pack.related.forEach(r => {
        const li = document.createElement("li");
        li.innerHTML = `[${escapeHtml(r.subject)}] <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a> (sim ${r.score.toFixed(2)})`;
        ul.appendChild(li);
      });
      det.appendChild(ul);
    }
    card.appendChild(det);
  }
  return card;
}

function renderList() {
  const root = document.getElementById("listRoot");
  root.innerHTML = "";
  const q = activeQuery.trim().toLowerCase();

  const topics = (DATA.topics || []).filter(tc => {
    if (tc.exam && tc.exam !== activeExam) return false;
    if (activeSubject !== "all" && tc.subject !== activeSubject) return false;
    if (!q) return true;
    return tc.title.toLowerCase().includes(q) || tc.subject_label.toLowerCase().includes(q);
  });
  if (topics.length) {
    const h = document.createElement("div");
    h.className = "section-title";
    h.textContent = `Study Topics (${topics.length} · 2-Level Continuity)`;
    root.appendChild(h);
    topics.forEach(tc => root.appendChild(buildTopicCard(tc)));
  }

  const topicOwnedKeys = new Set((DATA.topics || []).map(t => t.topic_key));
  const filtered = DATA.packs.filter(p => {
    if (p.exam && p.exam !== activeExam && p.subject !== "distilled" && p.subject !== "miscellaneous") return false;
    if (p.kind === "subtopic" && p.topic_key && topicOwnedKeys.has(p.topic_key) && !q) return false;
    if (activeSubject !== "all" && p.subject !== activeSubject && p.source_subject !== activeSubject) return false;
    if (!q) return true;
    return p.title.toLowerCase().includes(q) ||
      p.subject_label.toLowerCase().includes(q) ||
      (p.file_titles || []).some(t => t.toLowerCase().includes(q)) ||
      p.files.some(f => f.toLowerCase().includes(q));
  });

  const sections = [
    ["distilled", "Distilled Digests & KB Examiner Patterns"],
    ["subject", "Subject Bundles (Compact & Short Chats)"],
    ["subtopic", "Compendium Chapters & Standalone Packs"],
    ["custom", "Custom Combos (packs.json)"],
  ];
  sections.forEach(([kind, heading]) => {
    const items = filtered.filter(p => p.kind === kind);
    if (!items.length) return;
    const h = document.createElement("div");
    h.className = "section-title";
    h.textContent = `${heading} (${items.length})`;
    root.appendChild(h);
    items.forEach(p => root.appendChild(buildCard(p)));
  });

  if (!topics.length && !filtered.length) {
    root.innerHTML = `<div class="card"><div class="meta">No matching topics or packs found.</div></div>`;
  }
}

// =========================================================================
// Mini Search (MUVERA FDE + Multi-Vector Chamfer + BM25F + RRF)
// =========================================================================
function highlightTermsHtml(text, toks) {
  const s = String(text || "");
  const cleanToks = (toks || []).filter(t => t.length >= 2).sort((a, b) => b.length - a.length);
  if (!cleanToks.length) return escapeHtml(s);
  const pat = cleanToks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(${pat})`, "gi");
  return s.split(re).map((seg, i) => (i % 2 === 1 ? `<mark class="qhl">${escapeHtml(seg)}</mark>` : escapeHtml(seg))).join("");
}

function getMuveraTables() {
  if (muveraTables) return muveraTables;
  muveraTables = buildMuveraProjectionTables(fdeRouterObj || {});
  return muveraTables;
}

function getDecodedFde(entry) {
  if (!entry._decoded) entry._decoded = decodeInt8B64(entry.b, entry.s);
  return entry._decoded;
}

function getDecodedShardVecs(vecData) {
  if (!vecData || !vecData.vecs) return null;
  if (!vecData._decoded) {
    vecData._decoded = vecData.vecs.map(v => ({ f: v.f, d: decodeInt8B64(v.b, v.s) }));
  }
  return vecData._decoded;
}

async function embedQueryFanOut(qText, photoObj) {
  const browserKeys = loadBrowserKeyPool();
  if (browserKeys.length > 0) {
    const orderedKeys = getOrderedBrowserKeyEntries(browserKeys);
    let lastErr = null;
    for (let pos = 0; pos < orderedKeys.length; pos++) {
      const { idx, apiKey } = orderedKeys[pos];
      const runEmbed = async useVertex => {
        if (photoObj) {
          const url = buildBrowserGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
          const resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: {
                role: "user",
                parts: [
                  { text: "task: search result | query: match banking exam question concept and trap" },
                  { inlineData: { mimeType: photoObj.mime || "image/jpeg", data: photoObj.b64 } },
                ],
              },
              outputDimensionality: 256,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
          const vals = data?.embedding?.values || [];
          return vals.length === 256 ? [vals] : [];
        }

        const clauses = decomposeQueryClauses(qText);
        const vectors = await Promise.all(
          clauses.map(async c => {
            const url = buildBrowserGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
            const resp = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                content: { parts: [{ text: `task: search result | query: ${c}` }] },
                outputDimensionality: 256,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
            return data?.embedding?.values || [];
          })
        );
        return vectors.filter(v => v.length === 256);
      };

      try {
        let vecArrays;
        try {
          vecArrays = await runEmbed(false);
        } catch (primaryErr) {
          if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
            vecArrays = await runEmbed(true);
          } else {
            throw primaryErr;
          }
        }
        browserDisabledKeyCooldowns.delete(idx);
        browserPreferredKeyIndex = idx;
        const rawVecs = vecArrays.map(v => {
          const nrm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1.0;
          return new Float32Array(v.map(x => x / nrm));
        });
        if (!rawVecs.length) return null;
        return photoObj ? rawVecs : ballCarving(rawVecs, 0.85);
      } catch (err) {
        lastErr = err;
        if (isKeyAuthOrDisabledError(err)) browserDisabledKeyCooldowns.set(idx, Date.now());
        if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
          browserPreferredKeyIndex = orderedKeys[pos + 1].idx;
          continue;
        }
        throw new Error(formatGeminiError(err, "Embedding failed"));
      }
    }
    throw new Error(formatGeminiError(lastErr, "Embedding failed"));
  }

  const payload = photoObj
    ? { photo: photoObj }
    : { clauses: decomposeQueryClauses(qText) };
  const resp = await fetch(resolveSiteUrl("api/project/embed"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `HTTP ${resp.status}`);
  }
  const rawVecs = (data.vectors || [])
    .map(v => {
      const nrm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1.0;
      return new Float32Array(v.map(x => x / nrm));
    })
    .filter(v => v.length === 256);
  if (!rawVecs.length) return null;
  return photoObj ? rawVecs : ballCarving(rawVecs, 0.85);
}

function renderSearchSubjTabs() {
  const box = document.getElementById("docSearchSubjTabs");
  box.innerHTML = "";
  const opts = [["all-study", "All Study (No Misc)"], ["all", "Everything"]];
  DATA.subjects.forEach(s => {
    if (s.slug !== "custom" && s.slug !== "distilled") opts.push([s.slug, s.label]);
  });
  opts.forEach(([key, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSearchSubj === key ? " active" : "");
    b.textContent = label;
    b.onclick = () => {
      activeSearchSubj = key;
      activeSearchTopicKey = "";
      renderSearchSubjTabs();
      renderSearchTopicTabs();
      runHybridSearch(false);
    };
    box.appendChild(b);
  });
}

function renderSearchTopicTabs() {
  const box = document.getElementById("docSearchTopicTabs");
  box.innerHTML = "";
  const topics = (catalogObj?.topics || DATA.topics || []).filter(t => {
    if (t.exam && t.exam !== activeExam) return false;
    if (activeSearchSubj === "all" || activeSearchSubj === "all-study") return true;
    return t.subject === activeSearchSubj;
  });
  if (!topics.length) return;
  const allT = document.createElement("button");
  allT.type = "button";
  allT.className = "chip" + (!activeSearchTopicKey ? " active" : "");
  allT.textContent = "All Topics";
  allT.onclick = () => { activeSearchTopicKey = ""; renderSearchTopicTabs(); runHybridSearch(false); };
  box.appendChild(allT);

  topics.forEach(tc => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSearchTopicKey === tc.topic_key ? " active" : "");
    b.textContent = tc.title;
    b.onclick = async () => {
      activeSearchTopicKey = tc.topic_key;
      renderSearchTopicTabs();
      await fetchJsonCached(tc.idx_path);
      if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
      runHybridSearch(false);
    };
    box.appendChild(b);
  });
}

async function openSearchTab() {
  const entrySeq = searchSeq;
  const st = document.getElementById("searchStatusLine");
  if (!aiStudioRouteInFlight) st.textContent = "Loading search catalog...";
  await ensureSearchBootstrap();
  if (activeSearchTopicKey) {
    const tc = (catalogObj?.topics || []).find(t => t.topic_key === activeSearchTopicKey);
    if (tc) {
      await fetchJsonCached(tc.idx_path);
      if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
    }
  }
  renderSearchSubjTabs();
  renderSearchTopicTabs();
  if (entrySeq === searchSeq && !aiStudioRouteInFlight) {
    runHybridSearch(false);
  }
}

async function runHybridSearch(useDeepVectors, photoObj = null) {
  if (searchDebounce) {
    clearTimeout(searchDebounce);
    searchDebounce = null;
  }
  const mySeq = ++searchSeq;
  await ensureSearchBootstrap();
  if (mySeq !== searchSeq) return;

  const qRaw = activeDocQuery.trim();
  const qLow = normalizeCommaNumsJs(qRaw.toLowerCase());
  const qTokObj = tokenizeQuery(qLow);
  const tokens = qTokObj.allTokens;
  const st = document.getElementById("searchStatusLine");
  const root = document.getElementById("docSearchRoot");
  const banner = document.getElementById("smartBundleBanner");

  let queryVecs = photoObj ? lastDeepPhotoVecs : null;
  let embedErrMsg = "";
  if (useDeepVectors && (qRaw || photoObj)) {
    const hasBrowserKeys = loadBrowserKeyPool().length > 0;
    const health = hasBrowserKeys ? { serverAiAvailable: true } : await checkServerProjectHealth();
    if (!hasBrowserKeys && !health.serverAiAvailable) {
      embedErrMsg = "Add Gemini API keys in the Keys tab for MUVERA Deep Search (offline BM25F active).";
    } else {
      st.textContent = photoObj ? "Embedding question photo..." : "Running Query Fan-Out + MUVERA FDE...";
      try {
        queryVecs = await embedQueryFanOut(qRaw, photoObj);
        if (mySeq !== searchSeq) return;
        if (photoObj) lastDeepPhotoVecs = queryVecs;
      } catch (e) {
        if (mySeq !== searchSeq) return;
        embedErrMsg = "Embedding error (" + e.message + ") — showing offline BM25F results.";
      }
    }
  }

  let targetTopics = [];
  const allTopics = (catalogObj?.topics || DATA.topics || []).filter(t => {
    if (t.exam && t.exam !== activeExam) return false;
    if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && t.subject !== activeSearchSubj) return false;
    return true;
  });

  const sessLexByTopic = {};
  if (tokens.length && catalogObj?.sessions?.length) {
    for (const s of catalogObj.sessions) {
      const hay = `${s.title} ${(s.keywords || []).join(" ")}`.toLowerCase();
      let hits = 0;
      for (const tok of qTokObj.origTokens) {
        if (hay.includes(tok)) hits++;
      }
      if (hits > (sessLexByTopic[s.topic_key] || 0)) sessLexByTopic[s.topic_key] = hits;
    }
  }

  if (activeSearchTopicKey) {
    targetTopics = allTopics.filter(t => t.topic_key === activeSearchTopicKey);
  } else if (queryVecs && fdeRouterObj?.entries?.length) {
    const fq = buildQueryMuveraFDE(queryVecs, getMuveraTables());
    const fdeScores = {};
    for (const e of fdeRouterObj.entries) {
      if (e.topic_key === "__general__") continue;
      if (e.exam && e.exam !== activeExam) continue;
      if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj) continue;
      const sim = dotFloat(fq, getDecodedFde(e));
      fdeScores[e.topic_key] = e.topic_key in fdeScores ? Math.max(fdeScores[e.topic_key], sim) : sim;
    }
    targetTopics = [...allTopics]
      .map(t => {
        const fSc = t.topic_key in fdeScores ? Math.max(0, fdeScores[t.topic_key]) : 0.0;
        const hay = `${t.title} ${t.subject} ${(t.keywords || []).join(" ")}`.toLowerCase();
        let lexHits = sessLexByTopic[t.topic_key] || 0;
        qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) lexHits++; });
        qTokObj.synTokens.forEach(tok => { if (hay.includes(tok)) lexHits += 0.5; });
        return { t, sc: fSc + lexHits * 0.08 };
      })
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 4)
      .map(x => x.t);
  } else if (tokens.length) {
    targetTopics = [...allTopics]
      .map(t => {
        const hay = `${t.title} ${t.subject} ${(t.keywords || []).join(" ")}`.toLowerCase();
        let hits = sessLexByTopic[t.topic_key] || 0;
        qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) hits += 2; });
        qTokObj.synTokens.forEach(tok => { if (hay.includes(tok)) hits += 0.5; });
        return { t, sc: hits };
      })
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 4)
      .map(x => x.t);
  } else {
    targetTopics = allTopics.slice(0, 2);
  }

  const generalShards = !activeSearchTopicKey ? getGeneralShardList() : [];
  await Promise.all(
    targetTopics.map(async t => {
      await fetchJsonCached(t.idx_path);
      if (queryVecs && t.vecs_path) await fetchJsonCached(t.vecs_path);
    }).concat(
      generalShards.map(async s => {
        if (s?.idx_path) await fetchJsonCached(s.idx_path);
        if (queryVecs && s?.vecs_path) await fetchJsonCached(s.vecs_path);
      })
    )
  );
  if (mySeq !== searchSeq) return;

  const activePools = [];
  targetTopics.forEach(t => activePools.push([t.idx_path, t.vecs_path]));
  generalShards.forEach(s => {
    if (s?.idx_path) activePools.push([s.idx_path, s.vecs_path || null]);
  });

  const rawItems = [];
  activePools.forEach(([idxPath, vecsPath]) => {
    const idxData = shardCache[idxPath];
    if (!idxData?.items) return;
    const vecData = vecsPath ? shardCache[vecsPath] : null;
    const decodedVecs = queryVecs ? getDecodedShardVecs(vecData) : null;
    idxData.items.forEach((it, idx) => {
      if (activeSearchSubj === "all-study" && (it.subject === "miscellaneous" || (it.subject === "distilled" && it.source_subject === "miscellaneous"))) return;
      if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && it.subject !== activeSearchSubj && it.source_subject !== activeSearchSubj) return;
      rawItems.push({ it, idx, vecData, decodedVecs });
    });
  });

  const idfMap = {};
  let avgDocLen = 280;
  if (rawItems.length) {
    let sumLen = 0;
    const df = {};
    const nItems = Math.max(catalogObj?.total_units || 0, rawItems.length);
    const globalDf = catalogObj?.global_df || {};
    rawItems.forEach(({ it }) => {
      const bm = prepItemBm25(it);
      sumLen += bm.docLen;
      if (tokens.length) {
        tokens.forEach(t => {
          if (bm.titleWords.has(t) || bm.qWords.has(t) || bm.metaWords.has(t) || bm.bodyWords.has(t)) {
            df[t] = (df[t] || 0) + 1;
          }
        });
      }
    });
    avgDocLen = sumLen / rawItems.length;
    tokens.forEach(t => {
      const effDf = Math.max(globalDf[t] || 0, df[t] || 0);
      idfMap[t] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
    });
  }

  const rawCandidates = [];
  rawItems.forEach(({ it, idx, vecData, decodedVecs }) => {
    const bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen);
    const { chamfer, vecReason } = scoreItemChamferFromShard(queryVecs, vecData, decodedVecs, idx);
    if (tokens.length === 0 && !queryVecs && it.kind !== "topic_rollup" && it.kind !== "core" && !it.is_kb_pattern) {
      if (!activeSearchTopicKey && idx > 8) return;
    }
    if (!tokens.length || bm.score > 0 || chamfer > 0.24) {
      rawCandidates.push({ it, bm: bm.score, chamfer, hits: bm.hits, matchedQs: bm.matchedQs || [], vecReason });
    }
  });

  let candidates = rrfFuseCandidates(rawCandidates, Boolean(queryVecs), { intent: "search" });
  let filterInfo = { used: false, reason: "offline_bm25f" };
  if (useDeepVectors && (qRaw || photoObj) && candidates.length >= 2) {
    const ff = await maybeApplyBrowserFinalFilter(qRaw || "question photo", candidates, {
      useVectors: Boolean(queryVecs),
      intent: "search",
    });
    if (mySeq !== searchSeq) return;
    candidates = ff.candidates;
    filterInfo = ff;
  }

  lastSearchCandidates = candidates;
  const topTopicKey = candidates[0]?.it?.topic_key || "";
  const preferredTopicKey = activeSearchTopicKey || topTopicKey;
  const leadTopic = preferredTopicKey ? (allTopics.find(t => t.topic_key === preferredTopicKey) || null) : null;

  if (leadTopic && (candidates.length > 0 || activeSearchTopicKey)) {
    const l1 = leadTopic.l1_url ? [leadTopic.l1_url] : [];
    const l2 = (leadTopic.l2_urls || []).slice(0, 3);
    const maxL3 = Math.max(6, MAX_URLS - l1.length - l2.length);
    const sessCounts = {};
    const l3Picked = [];
    const seenL3Urls = new Set([...l1, ...l2]);

    const pool = candidates.filter(
      c => (c.it.kind === "subtopic" || c.it.kind === "subject") && c.it.topic_key === leadTopic.topic_key && !seenL3Urls.has(c.it.url)
    );

    while (l3Picked.length < maxL3 && pool.length) {
      let bestIdx = -1;
      let bestVal = -1;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (seenL3Urls.has(c.it.url)) continue;
        const sc = c.rrf * Math.pow(0.75, sessCounts[c.it.session] || 0);
        if (sc > bestVal) { bestVal = sc; bestIdx = i; }
      }
      if (bestIdx === -1) break;
      const [best] = pool.splice(bestIdx, 1);
      seenL3Urls.add(best.it.url);
      l3Picked.push(best);
      sessCounts[best.it.session] = (sessCounts[best.it.session] || 0) + 1;
    }

    const l3Urls = l3Picked.reverse().map(x => x.it.url);
    const allSmart = Array.from(new Set([...l1, ...l2, ...l3Urls])).slice(0, MAX_URLS);
    const cogOutcomes = Array.from(new Set(l3Picked.map(x => x.it?.outcome).filter(Boolean))).join(", ");
    lastSmartBundlePayload = buildAiStudioPromptExport({
      urls: allSmart,
      mode: "smart_bundle",
      question: qRaw || `Analyze ${leadTopic.title}`,
      topicTitle: leadTopic.title,
      outcomesSummary: cogOutcomes,
    });

    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">Smart L1+L2+L3 Bundle — ${escapeHtml(leadTopic.title)} (${allSmart.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${l1.length}</strong> L1 Mastery + <strong>${l2.length}</strong> L2 Digest(s) + <strong>${l3Urls.length}</strong> Exact Raw Parts${cogOutcomes ? ` · Outcomes: ${escapeHtml(cogOutcomes)}` : ""}
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${allSmart.length} URLs</button>
        </div>
      </div>`;
    document.getElementById("copySmartBundleBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
  } else if (candidates.length > 0 && (tokens.length > 0 || queryVecs)) {
    const patUrls = [];
    const refParts = [];
    const docCounts = {};
    for (const c of candidates) {
      if (c.it.is_kb_pattern && patUrls.length < 3 && !patUrls.includes(c.it.url)) patUrls.push(c.it.url);
      for (const rel of c.it.related || []) {
        if (rel.title && rel.title.includes("Examiner Pattern") && patUrls.length < 3 && !patUrls.includes(rel.url)) {
          patUrls.push(rel.url);
        }
      }
    }
    const maxRefParts = Math.max(8, MAX_URLS - patUrls.length);
    const pool = candidates.filter(c => !patUrls.includes(c.it.url));
    for (const c of pool) {
      if (refParts.length >= maxRefParts) break;
      const dk = c.it.doc_id || c.it.url;
      if ((docCounts[dk] || 0) >= 6) continue;
      if (!refParts.some(x => x.it.url === c.it.url)) {
        refParts.push(c);
        docCounts[dk] = (docCounts[dk] || 0) + 1;
      }
    }
    const refUrls = Array.from(new Set([...patUrls, ...refParts.reverse().map(x => x.it.url)])).slice(0, MAX_URLS);
    lastSmartBundlePayload = buildAiStudioPromptExport({
      urls: refUrls,
      mode: "ref_bundle",
      question: qRaw || "Summarize top matching items",
    });

    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">Smart Reference Bundle (${refUrls.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${patUrls.length}</strong> Pattern Analysis + <strong>${refUrls.length - patUrls.length}</strong> Matching Parts
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${refUrls.length} URLs</button>
        </div>
      </div>`;
    document.getElementById("copySmartBundleBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
  } else {
    banner.classList.add("hidden");
  }

  st.textContent = embedErrMsg || (
    queryVecs
      ? `MUVERA Stage 1 (${targetTopics.length} topic shards) + Exact Chamfer MaxSim + BM25F RRF (${candidates.length} matches)${filterInfo.used ? ` · Final filter: ${filterInfo.model}@HIGH` : ""}`
      : `BM25F (IDF + Body Vocab + Questions) across ${targetTopics.length} topic shard(s) (${candidates.length} matches) — tap Deep Search for vector Chamfer`
  );

  root.innerHTML = "";
  if (!qRaw && !queryVecs && (DATA.sidx_shards || []).length) {
    const shBox = document.createElement("div");
    shBox.className = "card";
    shBox.innerHTML = `<div class="title">AI-Side Catalogs (&lt;=28 KB, Direct URLs)</div><div class="meta">Let external AI models select URLs in Turn 1 (2-Branch Cognitive Routing):</div><div class="parts"></div>`;
    const pWrap = shBox.querySelector(".parts");
    DATA.sidx_shards.forEach(sh => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "batch-btn";
      b.textContent = `${sh.label} (${sh.range}, ${sh.kb}KB)`;
      b.onclick = () => copyText(buildAiStudioPromptExport({ urls: [sh.url], mode: "sidx", question: qRaw }), b);
      pWrap.appendChild(b);
    });
    root.appendChild(shBox);
  }

  if (!candidates.length) {
    root.innerHTML += `<div class="card"><div class="meta">No matching parts or chapters found.</div></div>`;
    return;
  }

  const packTextCache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  async function loadPackText(rawUrl) {
    if (packTextCache[rawUrl]) return packTextCache[rawUrl];
    const tryUrls = buildPackFetchUrls(rawUrl, {
      b2BaseUrl: DATA.b2_base_url || "",
      locationProtocol: window.location.protocol,
      hostname: window.location.hostname,
      resolveSiteUrl,
    });
    for (const u of tryUrls) {
      try {
        const resp = await fetch(u);
        if (resp.ok) {
          const txt = await resp.text();
          packTextCache[rawUrl] = txt;
          return txt;
        }
      } catch {}
    }
    return "";
  }

  function extractPackExcerpts(mdText, qToks) {
    const lines = String(mdText || "").split(/\r?\n/);
    const blocks = [];
    const cleanToks = (qToks || []).filter(t => t.length >= 2);
    const isHeadingOrQ = ln => /^(?:\d{1,4}[.)]\s+|Q\d{1,4}[.):]\s+|#{1,3}\s+)/.test(ln.trim());
    const seenRanges = [];
    for (let i = 0; i < lines.length; i++) {
      const low = lines[i].toLowerCase();
      if (!cleanToks.length) {
        if (isHeadingOrQ(lines[i])) {
          blocks.push(lines.slice(i, Math.min(lines.length, i + 5)).join("\n"));
          if (blocks.length >= 4) break;
        }
        continue;
      }
      const hitCnt = cleanToks.filter(t => low.includes(t)).length;
      if (!hitCnt) continue;
      let start = i;
      while (start > Math.max(0, i - 6) && lines[start].trim() !== "" && !isHeadingOrQ(lines[start])) start--;
      if (start > 0 && !isHeadingOrQ(lines[start])) start = Math.max(0, i - 2);
      let end = i + 1;
      while (end < Math.min(lines.length, i + 7)) {
        const s = lines[end].trim();
        if (s === "---" || (end > i + 1 && isHeadingOrQ(lines[end]))) break;
        end++;
      }
      if (seenRanges.some(([a, b]) => !(end <= a || start >= b))) continue;
      seenRanges.push([start, end]);
      const snippet = lines.slice(start, end).join("\n").trim();
      if (snippet) blocks.push({ hitCnt, snippet });
      if (blocks.length >= 12) break;
    }
    if (cleanToks.length && blocks.length && typeof blocks[0] === "object") {
      blocks.sort((a, b) => b.hitCnt - a.hitCnt);
      return blocks.slice(0, 5).map(b => b.snippet);
    }
    return typeof blocks[0] === "string" ? blocks : [];
  }

  if (qTokObj.origTokens.length) {
    const topDirectQs = [];
    const seenDirect = new Set();
    candidates.slice(0, 12).forEach(({ it, matchedQs }) => {
      (matchedQs || []).slice(0, 4).forEach(mq => {
        if (seenDirect.has(mq.q)) return;
        seenDirect.add(mq.q);
        topDirectQs.push({ mq, it });
      });
    });
    topDirectQs.sort((a, b) => b.mq.sc - a.mq.sc || b.mq.matched - a.mq.matched);
    if (topDirectQs.length) {
      const qPanel = document.createElement("div");
      qPanel.className = "card";
      qPanel.style.borderColor = "var(--ok)";
      qPanel.innerHTML = `<div class="title">Exact Question Matches (${Math.min(8, topDirectQs.length)})</div><div class="q-hit-box"></div>`;
      const qBox = qPanel.querySelector(".q-hit-box");
      topDirectQs.slice(0, 8).forEach(({ mq, it }) => {
        const row = document.createElement("div");
        row.className = "q-hit-item";
        row.innerHTML = `<div><div>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</div><div class="meta" style="margin-top:2px;">${escapeHtml(it.title)}</div></div><div class="btns"><button type="button" class="q-copy-btn">Copy Q</button><button type="button" class="q-copy-btn copy-btn">Copy URL</button></div>`;
        const [cqBtn, cuBtn] = row.querySelectorAll("button");
        cqBtn.onclick = () => copyText(mq.q, cqBtn);
        cuBtn.onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE + "\nQuestion: " + mq.q, cuBtn);
        qBox.appendChild(row);
      });
      root.appendChild(qPanel);
    }
  }

  candidates.slice(0, 30).forEach(({ it, chamfer, hits, matchedQs, vecReason, llmVerified }, candIdx) => {
    const isSel = selectedExtraUrls.has(it.url);
    const card = document.createElement("div");
    card.className = "card" + (isSel ? " selected" : "");
    const kbStr = it.kb ? ` · ${it.kb} KB` : "";
    const trStr = it.turn_range ? ` · ${it.turn_range}` : "";
    const metaParts = [
      `<span class="meta-tag accent">${escapeHtml(it.subject)}</span>`,
      `<span class="meta-tag">${escapeHtml(it.kind)}</span>`,
      it.outcome ? `<span class="meta-tag">${escapeHtml(it.outcome)}</span>` : "",
      llmVerified ? `<span class="meta-tag hit">Flash-Lite Verified</span>` : "",
      vecReason ? `<span class="meta-tag hit">${escapeHtml(vecReason)} (${chamfer.toFixed(2)})</span>` : "",
      ...(hits || []).slice(0, 2).map(h => `<span class="meta-tag hit">${escapeHtml(h)}</span>`),
    ].filter(Boolean).join(`<span class="meta-sep">·</span>`);

    const previewLine = it.hooks && it.hooks.length
      ? it.hooks.slice(0, 2).join(" | ")
      : it.sections && it.sections.length
        ? it.sections.slice(0, 3).join(" · ")
        : (it.summary || "").slice(0, 170);

    card.innerHTML = `
      <div class="row">
        <div style="min-width:0;flex:1;">
          <div class="title">${escapeHtml(it.title)}</div>
          <div class="meta tabular">${metaParts}${it.date ? ` · ${escapeHtml(it.date)}` : ""}${trStr}${kbStr}</div>
          <div class="meta">${escapeHtml(previewLine)}</div>
        </div>
        <div class="btns">
          <button type="button" class="copy-btn">Copy</button>
          <button type="button" class="idx-btn copy-btn">+Related</button>
          <button type="button">Context</button>
          <button type="button" class="sel-btn ${isSel ? "on" : ""}">${isSel ? "✓ Added" : "+ Mix"}</button>
        </div>
      </div>`;

    if (matchedQs && matchedQs.length) {
      const qBox = document.createElement("div");
      qBox.className = "q-hit-box";
      matchedQs.slice(0, 3).forEach(mq => {
        const qi = document.createElement("div");
        qi.className = "q-hit-item";
        qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><button type="button" class="q-copy-btn">Copy Q</button>`;
        qi.querySelector("button").onclick = ev => copyText(mq.q, ev.target);
        qBox.appendChild(qi);
      });
      if (matchedQs.length > 3) {
        const det = document.createElement("details");
        det.innerHTML = `<summary>Show +${matchedQs.length - 3} more matched question(s)</summary>`;
        matchedQs.slice(3).forEach(mq => {
          const qi = document.createElement("div");
          qi.className = "q-hit-item";
          qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><button type="button" class="q-copy-btn">Copy Q</button>`;
          qi.querySelector("button").onclick = ev => copyText(mq.q, ev.target);
          det.appendChild(qi);
        });
        qBox.appendChild(det);
      }
      card.appendChild(qBox);
    }

    const ctxBox = document.createElement("div");
    ctxBox.className = "ctx-box hidden";
    card.appendChild(ctxBox);

    async function showLiveContext(autoTrigger = false) {
      if (!autoTrigger && !ctxBox.classList.contains("hidden")) {
        ctxBox.classList.add("hidden");
        return;
      }
      ctxBox.classList.remove("hidden");
      ctxBox.textContent = "Loading exact passage...";
      const md = await loadPackText(it.url);
      if (mySeq !== searchSeq) return;
      if (!md) {
        if (autoTrigger) ctxBox.classList.add("hidden");
        else ctxBox.textContent = "Unable to load pack text (open via HTTP/GitHub Pages or copy URL above).";
        return;
      }
      const excerpts = extractPackExcerpts(md, qTokObj.origTokens);
      if (!excerpts.length) {
        if (autoTrigger) ctxBox.classList.add("hidden");
        else ctxBox.textContent = md.slice(0, 1400);
        return;
      }
      ctxBox.innerHTML = excerpts
        .map(ex => `<div style="margin-bottom:8px;padding-bottom:6px;border-bottom:1px dashed var(--border);">${highlightTermsHtml(ex, qTokObj.origTokens)}</div>`)
        .join("");
    }

    const btns = card.querySelectorAll(".btns button");
    btns[0].onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE, btns[0]);
    btns[1].onclick = () => {
      const urls = Array.from(new Set([it.url, ...(it.related || []).map(r => r.url)])).slice(0, MAX_URLS);
      copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
    };
    btns[2].onclick = () => showLiveContext(false);
    btns[3].onclick = () => {
      if (selectedExtraUrls.has(it.url)) selectedExtraUrls.delete(it.url);
      else selectedExtraUrls.add(it.url);
      runHybridSearch(false);
      updateMixBar();
    };
    if (candIdx < 2 && (!matchedQs || !matchedQs.length) && (tokens.length > 0 || queryVecs)) {
      showLiveContext(true);
    }
    root.appendChild(card);
  });
}

async function fetchCatalogMarkdown(rawUrl) {
  const cache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  if (cache[rawUrl]) return cache[rawUrl];
  const tryUrls = buildPackFetchUrls(rawUrl, {
    b2BaseUrl: DATA.b2_base_url || "",
    locationProtocol: window.location.protocol,
    hostname: window.location.hostname,
    resolveSiteUrl,
  });
  for (const u of tryUrls) {
    try {
      const r = await fetch(u);
      if (r.ok) {
        const txt = await r.text();
        cache[rawUrl] = txt;
        return txt;
      }
    } catch {}
  }
  return "";
}

async function runAiStudioRouter() {
  if (searchDebounce) {
    clearTimeout(searchDebounce);
    searchDebounce = null;
  }
  const qRaw = activeDocQuery.trim();
  const st = document.getElementById("searchStatusLine");
  const banner = document.getElementById("smartBundleBanner");
  const btn = document.getElementById("aiStudioRouteBtn");
  if (btn) btn.disabled = true;
  aiStudioRouteInFlight = true;

  try {
    st.textContent = "Step 1: Running BM25F + MUVERA hybrid scan before AI Studio routing...";
    const browserKeys = loadBrowserKeyPool();
    await runHybridSearch(browserKeys.length > 0 && Boolean(qRaw));

    const allTopics = catalogObj?.topics || DATA.topics || [];
    const topTopicKey = activeSearchTopicKey || lastSearchCandidates[0]?.it?.topic_key || "";
    const leadTopic = topTopicKey ? (allTopics.find(t => t.topic_key === topTopicKey) || null) : null;

    if (!qRaw) {
      const sidxPayload = buildAiStudioPromptExport({ urls: [DATA.quick.sidx_root], mode: "sidx", question: "" });
      lastSmartBundlePayload = sidxPayload;
      banner.classList.remove("hidden");
      banner.className = "bundle-banner";
      banner.innerHTML = `
        <div class="row">
          <div>
            <div class="title">AI Studio 2-Branch Mini Search Catalog Ready</div>
            <div class="meta" style="color:var(--ok-text);">
              Type a question above for auto-routed URLs, or copy the 2-Branch Cognitive Catalog now to paste into Google AI Studio.
            </div>
          </div>
          <div class="btns">
            <button type="button" class="good-btn" id="copyAiStudioRouteBtn">Copy Catalog + Prompt</button>
          </div>
        </div>`;
      document.getElementById("copyAiStudioRouteBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
      st.textContent = "Ready for Google AI Studio (enter a question for targeted Flash-Lite @ HIGH URL selection).";
      return;
    }

    if (!browserKeys.length) {
      if (lastSmartBundlePayload) {
        const copyBtn = document.getElementById("copySmartBundleBtn");
        if (copyBtn) copyBtn.textContent = copyBtn.textContent.replace(/^Copy (\d+ URLs)$/, "Copy $1 for AI Studio");
      }
      st.textContent = "Add Gemini keys in Keys tab for Step-1 Flash-Lite @ HIGH catalog routing — offline BM25F AI Studio bundle ready above.";
      return;
    }

    st.textContent = `Step 1: Routing sidx/root.md via ${FINAL_FILTER_MODEL}@${FINAL_FILTER_LEVEL}...`;
    const rootText = await fetchCatalogMarkdown(DATA.quick.sidx_root);
    const subjHits = Array.from(
      new Set(lastSearchCandidates.slice(0, 6).map(c => c.it?.subject).filter(Boolean))
    );
    const matchedShards = (DATA.sidx_shards || [])
      .filter(sh => !subjHits.length || subjHits.includes(sh.subject))
      .slice(0, 2);
    const shardTexts = await Promise.all(
      matchedShards.map(async sh => ({
        label: sh.label,
        url: sh.url,
        text: await fetchCatalogMarkdown(sh.url),
      }))
    );

    const { prompt, responseSchema } = buildStep1AiStudioRouterPrompt({
      question: qRaw,
      rootCatalogText: rootText,
      shardTexts,
      candidateFallback: lastSearchCandidates,
      maxUrls: Math.min(14, MAX_URLS),
    });

    const res = await callBrowserGeminiGenerate({
      keys: browserKeys,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      requestedLevel: FINAL_FILTER_LEVEL,
      primaryModel: FINAL_FILTER_MODEL,
      fallbackModels: [],
      responseMimeType: "application/json",
      responseSchema,
    });

    let parsed = {};
    try {
      parsed = JSON.parse(res.text);
    } catch {
      parsed = { branch: "A", urls: extractUrlsFromRouterOutput(res.text, [], 14), reason: "Parsed router URLs" };
    }

    const validUrls = extractUrlsFromRouterOutput((parsed.urls || []).join("\n"), [], Math.min(14, MAX_URLS));
    if (!validUrls.length) {
      throw new Error("Router returned no valid catalog URLs");
    }

    const branch = String(parsed.branch || "A").toUpperCase().startsWith("B") ? "B" : "A";
    const mergedUrls = Array.from(
      new Set([
        ...(leadTopic?.l1_url ? [leadTopic.l1_url] : []),
        ...validUrls,
      ])
    ).slice(0, MAX_URLS);

    const cogOutcomes = Array.from(
      new Set(lastSearchCandidates.slice(0, 6).map(c => c.it?.outcome).filter(Boolean))
    ).join(", ");

    const routerMode = branch === "B" ? "drill" : (leadTopic ? "smart_bundle" : "ref_bundle");
    const exportTxt = branch === "B"
      ? mergedUrls.join("\n") + "\n\n" + TOPIC_INDEX_LINE + qRaw
      : buildAiStudioPromptExport({
          urls: mergedUrls,
          mode: routerMode,
          question: qRaw,
          topicTitle: leadTopic?.title || "",
          outcomesSummary: cogOutcomes,
        });

    lastSmartBundlePayload = exportTxt;
    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">AI Studio Step-1 Route · Branch ${escapeHtml(branch)} (${mergedUrls.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${escapeHtml(res.model || FINAL_FILTER_MODEL)}@${escapeHtml(res.thinkingLevel || FINAL_FILTER_LEVEL)}</strong>${parsed.reason ? ` · ${escapeHtml(parsed.reason)}` : ""}
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copyAiStudioRouteBtn">Copy ${mergedUrls.length} URLs for AI Studio</button>
        </div>
      </div>`;
    document.getElementById("copyAiStudioRouteBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
    st.textContent = `AI Studio Step-1 routed ${mergedUrls.length} URLs via ${res.model || FINAL_FILTER_MODEL}@${res.thinkingLevel || FINAL_FILTER_LEVEL} (Branch ${branch}).`;
  } catch (err) {
    st.textContent = `Step-1 Flash-Lite route fallback (${err?.message || "using offline BM25F"}): offline Smart Bundle ready above.`;
  } finally {
    aiStudioRouteInFlight = false;
    if (btn) btn.disabled = false;
  }
}

// =========================================================================
// Semantic Clusters & Journey
// =========================================================================
function renderSemantic() {
  const root = document.getElementById("semanticRoot");
  root.innerHTML = "";
  const q = activeSemQuery.trim().toLowerCase();
  const clusters = (DATA.semantic_clusters || []).filter(c => {
    if (!q) return true;
    return c.label.toLowerCase().includes(q) ||
      c.subjects.join(" ").toLowerCase().includes(q) ||
      c.concepts.join(" ").toLowerCase().includes(q);
  });
  if (!clusters.length) {
    root.innerHTML = `<div class="card"><div class="title">No Cross-Topic Clusters Yet</div><div class="meta">Cross-URL clusters appear automatically once 2+ distinct study topics share semantic concepts or problem patterns.</div></div>`;
    return;
  }
  clusters.forEach(c => {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="row">
        <div>
          <div class="title">${escapeHtml(c.label)}</div>
          <div class="meta tabular"><span class="meta-tag accent">${c.size} docs</span><span class="meta-sep">·</span>Folders: ${escapeHtml(c.subjects.join(", "))}<br>Concepts: ${escapeHtml(c.concepts.slice(0, 6).join(", "))}</div>
        </div>
        <div class="btns">
          <button type="button" class="copy-btn">Copy Cluster</button>
          <button type="button" class="idx-btn copy-btn">Copy Cluster+Sources</button>
        </div>
      </div>`;
    const btns = card.querySelectorAll("button");
    btns[0].onclick = () => copyText(c.url + "\n\n" + PROMPT_LINE, btns[0]);
    btns[1].onclick = () => {
      const cUrls = c.urls && c.urls.length ? c.urls : [c.url];
      const all = Array.from(new Set([...cUrls, ...(c.source_pack_urls || [])])).slice(0, MAX_URLS);
      copyText(all.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
    };
    root.appendChild(card);
  });
}

function loadSavedTrackEntries() {
  try {
    const arr = JSON.parse(safeGet(SAVED_TRACKS_KEY, "[]"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveTrackEntryToLocal(tagStr) {
  const fields = parseTrackTagFields(tagStr);
  const existing = loadSavedTrackEntries();
  if (existing.some(e => e.raw === tagStr)) return false;
  existing.unshift({
    raw: tagStr,
    date: todayIso(),
    subject: fields.subject,
    topic: fields.topic,
    platform: fields.platform || "Tutor",
    error: fields.error,
    action: fields.action,
    local: true,
  });
  safeSet(SAVED_TRACKS_KEY, JSON.stringify(existing.slice(0, 80)));
  return true;
}

function renderJourney() {
  const j = DATA.journey;
  const localTracks = loadSavedTrackEntries();
  const allMistakes = [...localTracks, ...(j.mistakes || [])];
  const topicCounts = {};
  (j.top_topics || []).forEach(([k, v]) => { topicCounts[k] = v; });
  localTracks.forEach(t => {
    const k = `${t.subject} -> ${t.topic}`;
    topicCounts[k] = (topicCounts[k] || 0) + 1;
  });
  const mergedTopTopics = Object.entries(topicCounts).sort((a, b) => b[1] - a[1]).slice(0, 14);

  document.getElementById("journeyStats").innerHTML = `
    <div class="stat-card"><div class="stat-label">SBI PO Prelims (~Aug 2027)</div><div class="stat-num">${j.prelims_days}d</div></div>
    <div class="stat-card"><div class="stat-label">SBI PO Mains (~Sep 2027)</div><div class="stat-num">${j.mains_days}d</div></div>
    <div class="stat-card"><div class="stat-label">Distilled Chats</div><div class="stat-num">${j.total_distilled}</div></div>
    <div class="stat-card"><div class="stat-label">Tracked Mistakes</div><div class="stat-num">${allMistakes.length}</div></div>`;

  const wt = document.getElementById("weakTopicsBox");
  wt.innerHTML = mergedTopTopics.length
    ? mergedTopTopics.map(([k, v]) => `<span class="meta-tag">${escapeHtml(k)} (${v}x)</span>`).join(`<span class="meta-sep">·</span>`)
    : `<div class="meta">No [TRACK | ...] or implicit cognitive traps logged yet. Use Project Tutor, Studio Flashcards, or Daily Brief Quiz to capture [TRACK] entries.</div>`;

  const mt = document.getElementById("mistakesTable");
  mt.innerHTML = "<tr><th>Date</th><th>Subject / Topic</th><th>Error</th><th>Drill</th></tr>" +
    (allMistakes.length
      ? allMistakes.slice(0, 45).map(m =>
          `<tr><td class="tabular">${escapeHtml(m.date)}${m.local ? ' <span class="meta-tag hit">LOCAL</span>' : ""}</td><td><strong>${escapeHtml(m.subject)}</strong> · ${escapeHtml(m.topic)}</td><td>${escapeHtml(m.error)}</td><td>${escapeHtml(m.action)}</td></tr>`
        ).join("")
      : "<tr><td colspan='4' class='meta'>Pending first tracked mistake.</td></tr>");

  const mkt = document.getElementById("mocksTable");
  mkt.innerHTML = "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>%ile</th><th>Weakest</th></tr>" +
    (j.mocks.length
      ? j.mocks.slice(0, 30).map(m =>
          `<tr><td class="tabular">${escapeHtml(m.date)}</td><td>${escapeHtml(m.platform)}</td><td>${escapeHtml(m.exam)}</td><td class="tabular">${escapeHtml(m.score)}</td><td class="tabular">${escapeHtml(m.percentile)}</td><td>${escapeHtml(m.weakest_area)}</td></tr>`
        ).join("")
      : "<tr><td colspan='6' class='meta'>No mock scorecards logged yet.</td></tr>");
}

// =========================================================================
// Claude-Style Project Tutor, Instructions, Context & Artifacts Workspace
// =========================================================================
const DEFAULT_PROJECT_INST = cleanMentorProfileInstructions(DATA.mentor_profile_md || "");
const SEED_ARTIFACTS = buildSeedArtifacts({
  masteryDocs: DATA.mastery_docs || [],
  dailyBriefMd: DATA.daily_brief_md || "",
});

let tutorInited = false;
let tutorThreadsCache = null;
const tutorThreadAbortMap = new Map();
const tutorSideAbortMap = new Map();
let tutorActiveSources = [];
let tutorActiveArtifactId = "";
let tutorArtifactMode = "preview"; // "preview" | "source"
let tutorMobilePane = "chat";
let tutorOverviewFilter = "all"; // "all" | "active" | "resolved"
let tutorEditingNodeId = "";
let tutorPastingNodeId = "";
let tutorSideOpen = false;
let tutorBatchOpen = false;

function loadProjectInstructions() {
  return safeGet(PROJECT_INST_KEY, DEFAULT_PROJECT_INST) || DEFAULT_PROJECT_INST;
}

function loadProjectMemory() {
  return safeGet(PROJECT_MEMORY_KEY, "") || "";
}

function saveProjectMemory(memText) {
  safeSet(PROJECT_MEMORY_KEY, String(memText || "").slice(0, 6000));
}

function loadPinnedSourceIds() {
  try {
    const saved = JSON.parse(safeGet(PROJECT_PINS_KEY, "null"));
    if (Array.isArray(saved)) return new Set(saved);
  } catch {}
  const defaults = new Set();
  (DATA.mastery_docs || []).forEach(d => defaults.add(`pin-mastery-${d.topic_key}`));
  if (DATA.daily_brief_md) defaults.add("pin-daily-brief");
  if ((DATA.journey?.top_topics || []).length || (DATA.journey?.mistakes || []).length) defaults.add("pin-weak-radar");
  return defaults;
}

function savePinnedSourceIds(pinSet) {
  safeSet(PROJECT_PINS_KEY, JSON.stringify(Array.from(pinSet)));
}

function loadProjectThreads() {
  if (Array.isArray(tutorThreadsCache) && tutorThreadsCache.length) {
    return tutorThreadsCache;
  }
  let parsed = [];
  try {
    const arr = JSON.parse(safeGet(PROJECT_THREADS_KEY, "[]"));
    if (Array.isArray(arr)) parsed = arr;
  } catch {}
  tutorThreadsCache = ensureCoordinatorThread(parsed, todayIso(), { normalizeInterrupted: true });
  return tutorThreadsCache;
}

function saveProjectThreads(threads, activeId) {
  tutorThreadsCache = ensureCoordinatorThread(threads, todayIso()).slice(0, 24);
  safeSet(PROJECT_THREADS_KEY, JSON.stringify(tutorThreadsCache));
  if (activeId) safeSet("ai_kb_project_active_thread", activeId);
}

function replaceThreadInCache(updatedThread) {
  const threads = loadProjectThreads();
  const idx = threads.findIndex(t => t.id === updatedThread.id);
  if (idx >= 0) threads[idx] = updatedThread;
  else threads.push(updatedThread);
  saveProjectThreads(threads);
  return updatedThread;
}

function loadCustomArtifacts() {
  try {
    const arr = JSON.parse(safeGet(PROJECT_ARTIFACTS_KEY, "[]"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveCustomArtifacts(list) {
  safeSet(PROJECT_ARTIFACTS_KEY, JSON.stringify(list.slice(0, 30)));
}

function getAllWorkspaceArtifacts() {
  const custom = loadCustomArtifacts();
  const seen = new Set();
  const merged = [];
  for (const a of [...custom, ...SEED_ARTIFACTS]) {
    if (!a || !a.id || seen.has(a.id)) continue;
    seen.add(a.id);
    merged.push(a);
  }
  return merged;
}

function getBuiltInPinnedCatalog() {
  const list = [];
  (DATA.mastery_docs || []).forEach(d => {
    list.push({
      id: `pin-mastery-${d.topic_key}`,
      title: `L1 Mastery: ${d.topic_label}`,
      category: "L1 Mastery",
      text: d.markdown || "",
      score: 100,
    });
  });
  if (DATA.daily_brief_md) {
    const unspoiled = String(DATA.daily_brief_md).split(/^##\s+3\.\s+/m)[0].trim();
    if (unspoiled) {
      list.push({
        id: "pin-daily-brief",
        title: "Daily Practice Brief (Questions)",
        category: "Daily Brief",
        text: unspoiled,
        score: 95,
      });
    }
  }
  const j = DATA.journey || {};
  if ((j.top_topics || []).length || (j.mistakes || []).length) {
    const lines = [
      "# Recurring Weak Topics & Mistake Radar",
      ...(j.top_topics || []).slice(0, 8).map(([k, v]) => `- ${k}: ${v} logged`),
      "",
      "## Recent Mistakes",
      ...(j.mistakes || []).slice(0, 10).map(m => `- [${m.subject} / ${m.topic}] ${m.error}: ${m.action}`),
    ];
    list.push({
      id: "pin-weak-radar",
      title: "Weak Areas & Mistake Radar",
      category: "Tracker",
      text: lines.join("\n"),
      score: 90,
    });
  }
  return list;
}

async function loadPackTextSafe(rawUrl) {
  if (!rawUrl) return "";
  const cache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  if (cache[rawUrl]) return cache[rawUrl];
  const tryUrls = buildPackFetchUrls(rawUrl, {
    b2BaseUrl: DATA.b2_base_url || "",
    locationProtocol: window.location.protocol,
    hostname: window.location.hostname,
    resolveSiteUrl,
  });
  for (const u of tryUrls) {
    try {
      const resp = await fetch(u);
      if (resp.ok) {
        const txt = await resp.text();
        cache[rawUrl] = txt;
        return txt;
      }
    } catch {}
  }
  return "";
}

function scoreItemChamferFromShard(qvList, vecData, decodedVecs, itemIdx) {
  if (!qvList || !decodedVecs || !vecData?.p2v?.[itemIdx]?.length) {
    return { chamfer: 0, vecReason: "" };
  }
  const pIdxs = vecData.p2v[itemIdx];
  let bestFacet = "";
  let bestFacetSim = -1;
  let chamferSum = 0;
  let peakSim = 0;
  for (const qv of qvList) {
    let maxP = 0;
    for (const vi of pIdxs) {
      const dv = decodedVecs[vi];
      if (!dv) continue;
      const sim = Math.max(0, dotFloat(qv, dv.d));
      if (sim > maxP) maxP = sim;
      if (sim > bestFacetSim) { bestFacetSim = sim; bestFacet = dv.f; }
    }
    chamferSum += maxP;
    if (maxP > peakSim) peakSim = maxP;
  }
  const meanMax = chamferSum / qvList.length;
  const chamfer = qvList.length > 1 ? 0.45 * peakSim + 0.55 * meanMax : peakSim;
  let vecReason = "";
  if (bestFacet === "trap") vecReason = "Trap Match";
  else if (bestFacet === "problems") vecReason = "Problem-Hook Match";
  else if (bestFacet === "mastery") vecReason = "L1 Mastery Match";
  else if (bestFacet === "chapter") vecReason = "Chapter Match";
  else if (bestFacet === "pattern") vecReason = "Pattern Match";
  return { chamfer, vecReason };
}

async function maybeApplyBrowserFinalFilter(query, candidates, { useVectors = false, intent = "tutor" } = {}) {
  const sel = selectCandidatesForFinalFilter(candidates, { query, useVectors, maxPool: 6 });
  if (!sel.required) {
    return { candidates, used: false, reason: sel.reason, model: FINAL_FILTER_MODEL };
  }
  const browserKeys = loadBrowserKeyPool();
  if (!browserKeys.length) {
    return { candidates, used: false, reason: "no_browser_keys", model: FINAL_FILTER_MODEL };
  }
  try {
    const { prompt, responseSchema } = buildFinalFilterPayload(query, sel.borderline, { intent });
    const res = await callBrowserGeminiGenerate({
      keys: browserKeys,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      requestedLevel: FINAL_FILTER_LEVEL,
      primaryModel: FINAL_FILTER_MODEL,
      fallbackModels: [],
      responseMimeType: "application/json",
      responseSchema,
    });
    const parsed = JSON.parse(res.text);
    const reranked = applyFinalFilterVerdicts(candidates, parsed);
    return {
      candidates: reranked,
      used: true,
      reason: parsed.reason || sel.reason,
      model: res.model || FINAL_FILTER_MODEL,
      thinkingLevel: res.thinkingLevel || FINAL_FILTER_LEVEL,
    };
  } catch {
    return { candidates, used: false, reason: "filter_fallback", model: FINAL_FILTER_MODEL };
  }
}

async function retrieveProjectSources(queryText, topicScopeKey = "") {
  const pinSet = loadPinnedSourceIds();
  const pinnedCatalog = getBuiltInPinnedCatalog();
  const sources = [];

  for (const item of pinnedCatalog) {
    if (pinSet.has(item.id)) {
      sources.push({ ...item, pinned: true });
    }
  }

  // Hybrid retrieval: BM25F + MUVERA FDE + Vector Chamfer + Outcome RRF + conditional Flash-Lite HIGH filter
  const qClean = String(queryText || "").trim();
  if (qClean || topicScopeKey) {
    await ensureSearchBootstrap();
    const allTopics = (catalogObj?.topics || DATA.topics || []).filter(t => !t.exam || t.exam === activeExam);
    const qLow = normalizeCommaNumsJs(qClean.toLowerCase());
    const qTokObj = tokenizeQuery(qLow);
    const tokens = qTokObj.allTokens;

    let queryVecs = null;
    if (qClean.length >= 6 && loadBrowserKeyPool().length > 0) {
      try {
        queryVecs = await embedQueryFanOut(qClean, null);
      } catch {
        queryVecs = null;
      }
    }

    let targetTopics = [];
    if (topicScopeKey) {
      targetTopics = allTopics.filter(t => t.topic_key === topicScopeKey);
    } else if (queryVecs && fdeRouterObj?.entries?.length) {
      const fq = buildQueryMuveraFDE(queryVecs, getMuveraTables());
      const fdeScores = {};
      for (const e of fdeRouterObj.entries) {
        if (e.topic_key === "__general__" || (e.exam && e.exam !== activeExam)) continue;
        const sim = dotFloat(fq, getDecodedFde(e));
        fdeScores[e.topic_key] = e.topic_key in fdeScores ? Math.max(fdeScores[e.topic_key], sim) : sim;
      }
      targetTopics = [...allTopics]
        .map(t => {
          const fSc = t.topic_key in fdeScores ? Math.max(0, fdeScores[t.topic_key]) : 0.0;
          const hay = `${t.title} ${t.subject} ${(t.keywords || []).join(" ")}`.toLowerCase();
          let lexHits = 0;
          qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) lexHits++; });
          return { t, sc: fSc + lexHits * 0.08 };
        })
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 3)
        .map(x => x.t);
    } else if (tokens.length) {
      targetTopics = [...allTopics]
        .map(t => {
          const hay = `${t.title} ${t.subject} ${(t.keywords || []).join(" ")}`.toLowerCase();
          let hits = 0;
          qTokObj.origTokens.forEach(tok => { if (hay.includes(tok)) hits += 2; });
          qTokObj.synTokens.forEach(tok => { if (hay.includes(tok)) hits += 0.5; });
          return { t, sc: hits };
        })
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 3)
        .map(x => x.t);
    } else {
      targetTopics = allTopics.slice(0, 2);
    }

    const generalShards = !topicScopeKey ? getGeneralShardList() : [];
    await Promise.all([
      ...targetTopics.map(async t => {
        await fetchJsonCached(t.idx_path);
        if (queryVecs && t.vecs_path) await fetchJsonCached(t.vecs_path);
      }),
      ...generalShards.map(async s => {
        if (s?.idx_path) await fetchJsonCached(s.idx_path);
        if (queryVecs && s?.vecs_path) await fetchJsonCached(s.vecs_path);
      }),
    ]);

    const pools = targetTopics.map(t => [t.idx_path, t.vecs_path]);
    generalShards.forEach(s => { if (s?.idx_path) pools.push([s.idx_path, s.vecs_path || null]); });

    const rawItems = [];
    pools.forEach(([idxPath, vecsPath]) => {
      const idxData = shardCache[idxPath];
      if (!idxData?.items) return;
      const vecData = vecsPath ? shardCache[vecsPath] : null;
      const decodedVecs = queryVecs ? getDecodedShardVecs(vecData) : null;
      idxData.items.forEach((it, idx) => {
        if (it.subject === "miscellaneous") return;
        rawItems.push({ it, idx, vecData, decodedVecs });
      });
    });

    if (rawItems.length && (tokens.length || queryVecs)) {
      let sumLen = 0;
      const df = {};
      const globalDf = catalogObj?.global_df || {};
      const nItems = Math.max(catalogObj?.total_units || 0, rawItems.length);
      rawItems.forEach(({ it }) => {
        const bm = prepItemBm25(it);
        sumLen += bm.docLen;
        tokens.forEach(t => {
          if (bm.titleWords.has(t) || bm.qWords.has(t) || bm.metaWords.has(t) || bm.bodyWords.has(t)) {
            df[t] = (df[t] || 0) + 1;
          }
        });
      });
      const avgDocLen = sumLen / rawItems.length;
      const idfMap = {};
      tokens.forEach(t => {
        const effDf = Math.max(globalDf[t] || 0, df[t] || 0);
        idfMap[t] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
      });

      const rawCandidates = [];
      rawItems.forEach(({ it, idx, vecData, decodedVecs }) => {
        const bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen);
        const { chamfer, vecReason } = scoreItemChamferFromShard(queryVecs, vecData, decodedVecs, idx);
        if (bm.score > 0 || chamfer > 0.24) {
          rawCandidates.push({ it, bm: bm.score, chamfer, matchedQs: bm.matchedQs || [], vecReason });
        }
      });

      let candidates = rrfFuseCandidates(rawCandidates, Boolean(queryVecs), { intent: "tutor" });
      if (qClean && candidates.length >= 2) {
        const ff = await maybeApplyBrowserFinalFilter(qClean, candidates, {
          useVectors: Boolean(queryVecs),
          intent: "tutor",
        });
        candidates = ff.candidates;
      }

      const topCands = candidates.slice(0, 5);
      const loadedPacks = await Promise.all(topCands.map(async c => ({
        it: c.it,
        score: c.rrf || c.bm || c.chamfer || 0,
        matchedQ: c.matchedQs?.[0]?.q || "",
        llmVerified: Boolean(c.llmVerified),
        md: await loadPackTextSafe(c.it.url),
      })));

      for (const lp of loadedPacks) {
        const rawText = (lp.md || lp.it.summary || "").trim();
        if (!rawText) continue;
        const anchorQuery = lp.matchedQ || qClean;
        const slicedText = lp.it.kind === "topic_rollup"
          ? rawText.slice(0, 8000)
          : sliceAnchorBlock(rawText, anchorQuery, 5200);
        const relMatch = String(lp.it.url || "").match(/\/(_ai_bundles\/.+)$/);
        sources.push({
          id: `rag-${lp.it.doc_id || lp.it.url}`,
          title: lp.it.title || lp.it.session || "Retrieved Study Pack",
          category: lp.it.kind === "topic_rollup" ? "L1 Mastery" : lp.it.kind === "distilled" ? "L2 Digest" : "L3 Study Part",
          outcome: lp.it.outcome || "",
          llmVerified: lp.llmVerified,
          url: lp.it.url || "",
          relPath: relMatch ? relMatch[1] : "",
          pinned: false,
          score: lp.score,
          text: slicedText,
        });
      }
    }
  }

  return assembleProjectContext(sources, { maxChars: 48000 });
}

function getTutorThreadsState() {
  const threads = loadProjectThreads();
  let activeId = safeGet("ai_kb_project_active_thread", threads[0]?.id || "");
  if (!threads.some(t => t.id === activeId)) activeId = threads[0]?.id || "";
  return { threads, activeId };
}

function renderTutorSidebar() {
  const mem = loadProjectMemory();
  const memLines = mem ? mem.split("\n").filter(l => l.trim()).length : 0;
  const memBadge = document.getElementById("tutorMemBadge");
  if (memBadge) memBadge.textContent = `${memLines} note${memLines === 1 ? "" : "s"}`;
  const memPrev = document.getElementById("tutorMemPreview");
  if (memPrev) {
    memPrev.textContent = mem
      ? mem.replace(/\s+/g, " ").slice(0, 125) + (mem.length > 125 ? "…" : "")
      : "No shared cross-thread notes yet. Insights saved or learned in any worker appear here.";
  }
  const memTa = document.getElementById("tutorMemTextarea");
  if (memTa && document.activeElement !== memTa) memTa.value = mem;

  const inst = loadProjectInstructions();
  const isCustom = inst.trim() !== DEFAULT_PROJECT_INST.trim();
  const badge = document.getElementById("tutorInstBadge");
  if (badge) {
    badge.textContent = isCustom ? "Customized" : "Mentor Profile";
    badge.className = "meta-tag" + (isCustom ? " hit" : " accent");
  }
  const preview = document.getElementById("tutorInstPreview");
  if (preview) {
    preview.textContent = inst.replace(/\s+/g, " ").slice(0, 125) + (inst.length > 125 ? "…" : "");
  }
  const ta = document.getElementById("tutorInstTextarea");
  if (ta && document.activeElement !== ta) ta.value = inst;

  // Pinned files checklist
  const pinSet = loadPinnedSourceIds();
  const catalog = getBuiltInPinnedCatalog();
  const pinRoot = document.getElementById("tutorPinList");
  if (pinRoot) {
    pinRoot.innerHTML = "";
    catalog.forEach(item => {
      const lbl = document.createElement("label");
      lbl.className = "tutor-pin-item";
      const checked = pinSet.has(item.id);
      lbl.innerHTML = `<input type="checkbox" ${checked ? "checked" : ""} /><span><strong>${escapeHtml(item.title)}</strong><br><span class="meta-tag">${escapeHtml(item.category)} · ${Math.max(1, Math.round(item.text.length / 1024))} KB</span></span>`;
      lbl.querySelector("input").onchange = async ev => {
        const cur = loadPinnedSourceIds();
        if (ev.target.checked) cur.add(item.id);
        else cur.delete(item.id);
        savePinnedSourceIds(cur);
        const packed = await retrieveProjectSources(document.getElementById("tutorInputBox")?.value || "", document.getElementById("tutorTopicScope")?.value || "");
        tutorActiveSources = packed.includedSources;
        renderTutorRetrievedSources(packed);
      };
      pinRoot.appendChild(lbl);
    });
  }

  // Overview filter buttons
  document.querySelectorAll("#tutorOverviewFilter .seg-btn").forEach(b => {
    const active = b.dataset.filter === tutorOverviewFilter;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });

  // Coordinator + Grouped Worker Thread Overview
  const { threads, activeId } = getTutorThreadsState();
  const runningIds = new Set(tutorThreadAbortMap.keys());
  const overview = organizeThreadOverview(threads, runningIds);
  const countEl = document.getElementById("tutorThreadCount");
  if (countEl) {
    const runN = runningIds.size;
    countEl.textContent = runN > 0 ? `${runN} running · ${threads.length}` : String(threads.length);
  }

  const tRoot = document.getElementById("tutorThreadList");
  if (tRoot) {
    tRoot.innerHTML = "";

    const renderThreadRow = th => {
      const row = document.createElement("div");
      row.className = "tutor-thread-item";
      const btn = document.createElement("button");
      btn.type = "button";
      const isRunning = runningIds.has(th.id);
      const effStatus = isRunning ? "running" : th.status;
      const stMeta = THREAD_STATUS_META[effStatus] || THREAD_STATUS_META.idle;
      const turnCount = getActiveThreadNodes(th).length;
      btn.className = "tutor-thread-btn" + (th.id === activeId ? " active" : "") + (th.unread && th.id !== activeId ? " unread" : "");
      btn.innerHTML = `
        <span class="tutor-thread-title">${escapeHtml(th.title)}</span>
        <span class="tutor-thread-meta tabular">${th.role === "coordinator" ? "Coordinator" : escapeHtml(stMeta.shortLabel)} · ${turnCount} msg${th.unread && th.id !== activeId ? " · New" : ""}</span>`;
      btn.onclick = () => {
        if (th.unread) {
          th.unread = false;
          replaceThreadInCache(th);
        }
        tutorEditingNodeId = "";
        tutorPastingNodeId = "";
        saveProjectThreads(threads, th.id);
        renderTutorAll();
        if (window.innerWidth <= 1080) setTutorMobilePane("chat");
      };
      row.appendChild(btn);

      if (th.role !== "coordinator") {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "tutor-thread-del";
        del.textContent = "×";
        del.setAttribute("aria-label", `Delete '${th.title}'`);
        del.title = `Delete '${th.title}'`;
        del.onclick = () => {
          const ctrl = tutorThreadAbortMap.get(th.id);
          if (ctrl) ctrl.abort();
          const next = threads.filter(x => x.id !== th.id);
          saveProjectThreads(next, th.id === activeId ? next[0]?.id : activeId);
          renderTutorAll();
        };
        row.appendChild(del);
      }
      tRoot.appendChild(row);
    };

    if (overview.coordinator && tutorOverviewFilter !== "resolved") {
      renderThreadRow(overview.coordinator);
    }

    const filteredGroups = overview.groups.filter(g => {
      if (tutorOverviewFilter === "active") return g.status !== "resolved";
      if (tutorOverviewFilter === "resolved") return g.status === "resolved";
      return true;
    });

    if (!filteredGroups.length && overview.workerCount === 0) {
      const hint = document.createElement("div");
      hint.className = "meta";
      hint.style.marginTop = "4px";
      hint.textContent = "No worker threads yet. Click + Parallel or Fork to run concurrent study tasks.";
      tRoot.appendChild(hint);
    } else if (!filteredGroups.length) {
      const hint = document.createElement("div");
      hint.className = "meta";
      hint.style.marginTop = "4px";
      hint.textContent = `No threads in '${tutorOverviewFilter}' filter.`;
      tRoot.appendChild(hint);
    } else {
      filteredGroups.forEach(group => {
        const hdr = document.createElement("div");
        hdr.className = "tutor-thread-group-hdr";
        hdr.innerHTML = `<span>${escapeHtml(group.label)}</span><span class="tabular">${group.threads.length}</span>`;
        tRoot.appendChild(hdr);
        group.threads.forEach(renderThreadRow);
      });
    }
  }
}

function renderTutorRetrievedSources(packed) {
  const budgetEl = document.getElementById("tutorBudgetTag");
  if (budgetEl) {
    budgetEl.textContent = `${packed.includedSources.length} src · ~${Math.max(1, Math.round(packed.estTokens / 100) / 10)}k tok`;
  }
  const root = document.getElementById("tutorRetrievedList");
  if (!root) return;
  root.innerHTML = "";
  packed.includedSources.forEach(s => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tutor-src-chip";
    b.innerHTML = `<span class="meta-tag accent">[${escapeHtml(s.citeKey)}]</span> ${escapeHtml(s.title)} <span class="meta">(${Math.max(1, Math.round(s.chars / 1024))} KB)</span>`;
    b.onclick = () => showCitationPreview(s.citeKey, packed.includedSources);
    root.appendChild(b);
  });
}

function showCitationPreview(citeKey, sourcesPool) {
  const drawer = document.getElementById("tutorCitationDrawer");
  if (!drawer) return;
  const src = (sourcesPool || tutorActiveSources || []).find(s => s.citeKey === citeKey);
  if (!src) {
    drawer.classList.add("hidden");
    return;
  }
  drawer.classList.remove("hidden");
  drawer.innerHTML = `
    <div class="tutor-panel-head" style="margin-bottom:6px;">
      <strong>[${escapeHtml(src.citeKey)}] ${escapeHtml(src.title)} (${escapeHtml(src.category)})</strong>
      <button type="button" class="batch-btn" id="closeCiteDrawerBtn" style="min-height:28px;padding:3px 8px;">Close</button>
    </div>
    <div class="meta" style="white-space:pre-wrap;color:#cbd5e1;">${escapeHtml(src.text.slice(0, 1200))}${src.text.length > 1200 ? "\n..." : ""}</div>`;
  document.getElementById("closeCiteDrawerBtn").onclick = () => drawer.classList.add("hidden");
}

function setTutorMobilePane(pane) {
  tutorMobilePane = pane;
  const grid = document.getElementById("tutorGrid");
  if (grid) grid.dataset.activePane = pane;
  document.querySelectorAll("#tutorMobileTabs .seg-btn").forEach(b => {
    const active = b.dataset.pane === pane;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function renderArtifactWorkspace(selectId = "") {
  const artifacts = getAllWorkspaceArtifacts();
  const sel = document.getElementById("artifactSelect");
  const titleEl = document.getElementById("artifactTitleDisplay");
  const viewer = document.getElementById("artifactViewerBody");
  const mobTab = document.getElementById("tutorMobileArtTab");
  if (mobTab) mobTab.textContent = artifacts.length ? `Artifacts (${artifacts.length})` : "Artifacts";

  if (!artifacts.length) {
    if (sel) sel.innerHTML = "<option>No artifacts yet</option>";
    if (titleEl) titleEl.textContent = "No artifact selected";
    if (viewer) viewer.innerHTML = `<div class="meta">Ask the Project Tutor to generate a cheat-sheet, comparison table, or HTML visualizer.</div>`;
    return;
  }

  if (selectId && artifacts.some(a => a.id === selectId)) {
    tutorActiveArtifactId = selectId;
  } else if (!artifacts.some(a => a.id === tutorActiveArtifactId)) {
    tutorActiveArtifactId = artifacts[0].id;
  }

  const cur = artifacts.find(a => a.id === tutorActiveArtifactId) || artifacts[0];
  if (sel) {
    sel.innerHTML = "";
    artifacts.forEach(a => {
      const opt = document.createElement("option");
      opt.value = a.id;
      opt.textContent = `[${a.type.toUpperCase()}] ${a.title}`;
      opt.selected = a.id === cur.id;
      sel.appendChild(opt);
    });
  }
  if (titleEl) titleEl.textContent = cur.title;

  document.getElementById("artModePreviewBtn").classList.toggle("active", tutorArtifactMode === "preview");
  document.getElementById("artModeSourceBtn").classList.toggle("active", tutorArtifactMode === "source");

  if (!viewer) return;
  if (tutorArtifactMode === "source") {
    viewer.innerHTML = `<pre class="artifact-source-pre"><code>${escapeHtml(cur.content)}</code></pre>`;
  } else if (cur.type === "html") {
    const iframe = document.createElement("iframe");
    iframe.className = "artifact-iframe";
    iframe.setAttribute("sandbox", "");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = cur.title || "Artifact Preview";
    iframe.srcdoc = cur.content;
    viewer.innerHTML = "";
    viewer.appendChild(iframe);
  } else {
    viewer.innerHTML = renderMarkdownSafe(cur.content, tutorActiveSources, artifacts);
  }
}

function syncTutorComposerControls(thread) {
  const isRunning = Boolean(thread && tutorThreadAbortMap.has(thread.id));
  const sendBtn = document.getElementById("tutorSendBtn");
  const stopBtn = document.getElementById("tutorStopBtn");
  if (sendBtn) sendBtn.classList.toggle("hidden", isRunning);
  if (stopBtn) stopBtn.classList.toggle("hidden", !isRunning);

  const scopeSel = document.getElementById("tutorTopicScope");
  if (scopeSel && thread && typeof thread.topicScope === "string") {
    scopeSel.value = thread.topicScope;
  }

  const resolveBtn = document.getElementById("tutorResolveBtn");
  if (resolveBtn && thread) {
    if (thread.role === "coordinator") {
      resolveBtn.classList.add("hidden");
    } else {
      resolveBtn.classList.remove("hidden");
      resolveBtn.textContent = thread.status === "resolved" ? "Reopen" : "Mark Resolved";
    }
  }
}

function renderTutorSideDrawer(thread) {
  const drawer = document.getElementById("tutorSideDrawer");
  const toggleBtn = document.getElementById("tutorToggleSideBtn");
  if (!drawer) return;
  drawer.classList.toggle("hidden", !tutorSideOpen);
  if (toggleBtn) toggleBtn.setAttribute("aria-expanded", tutorSideOpen ? "true" : "false");
  if (!tutorSideOpen || !thread) return;

  const listEl = document.getElementById("tutorSideMessages");
  if (!listEl) return;
  const msgs = thread.sideMessages || [];
  if (!msgs.length) {
    listEl.innerHTML = `<div class="meta">Ask a quick side question (or type <code class="inline-code">/btw ...</code> in the main box). Answers stay separate from your main thread.</div>`;
    return;
  }

  listEl.innerHTML = "";
  msgs.forEach(sm => {
    const item = document.createElement("div");
    item.className = "tutor-side-item";
    const head = document.createElement("div");
    head.className = "tutor-panel-head";
    const sideMetaHtml = sm.modelUsed
      ? `<span class="meta">${escapeHtml(sm.modelUsed)}${sm.effectiveThinkingLevel ? ` · ${escapeHtml(sm.effectiveThinkingLevel)}` : ""}</span>`
      : (sm.effectiveThinkingLevel ? `<span class="meta">${escapeHtml(sm.effectiveThinkingLevel)}</span>` : "");
    head.innerHTML = `<span class="meta-tag ${sm.role === "user" ? "accent" : sm.isError ? "err" : "hit"}">${sm.role === "user" ? "SIDE Q" : "/BTW REPLY"}</span>${sideMetaHtml}`;
    item.appendChild(head);

    const body = document.createElement("div");
    body.className = "tutor-msg-body";
    body.style.marginTop = "4px";
    body.innerHTML = sm.role === "user"
      ? formatStudyRichText(sm.text).replace(/\n/g, "<br>")
      : renderMarkdownSafe(sm.text, tutorActiveSources, getAllWorkspaceArtifacts());
    item.appendChild(body);

    if (sm.role === "model" && !sm.isStreaming && !sm.isError) {
      const acts = document.createElement("div");
      acts.className = "btns";
      acts.style.marginTop = "6px";

      const saveMemBtn = document.createElement("button");
      saveMemBtn.type = "button";
      saveMemBtn.className = "batch-btn";
      saveMemBtn.textContent = "+ Save to Memory";
      saveMemBtn.onclick = () => {
        const firstLine = sm.text.split("\n").find(l => l.trim()) || sm.text.slice(0, 140);
        saveProjectMemory(mergeProjectMemory(loadProjectMemory(), [firstLine.slice(0, 160)]));
        flashBtn(saveMemBtn, "Saved ✓");
        renderTutorSidebar();
      };
      acts.appendChild(saveMemBtn);

      const promoteBtn = document.createElement("button");
      promoteBtn.type = "button";
      promoteBtn.className = "batch-btn";
      promoteBtn.textContent = "Promote to Worker";
      promoteBtn.onclick = () => {
        const idx = msgs.indexOf(sm);
        const prevUser = idx > 0 ? msgs[idx - 1] : null;
        const worker = ensureThreadSchema({
          id: makeThreadUid("w"),
          title: (prevUser?.text || "Side Exploration").slice(0, 44),
          role: "worker",
          status: "ready_review",
          parentId: thread.id,
          topicScope: thread.topicScope || "",
          updatedAt: todayIso(),
          messages: [
            ...(prevUser ? [{ id: makeThreadUid("u"), role: "user", text: prevUser.text }] : []),
            {
              id: makeThreadUid("m"),
              role: "model",
              text: sm.text,
              modelUsed: sm.modelUsed,
              effectiveThinkingLevel: sm.effectiveThinkingLevel,
            },
          ],
        });
        const threads = loadProjectThreads();
        threads.splice(1, 0, worker);
        saveProjectThreads(threads, worker.id);
        tutorSideOpen = false;
        renderTutorAll();
      };
      acts.appendChild(promoteBtn);
      item.appendChild(acts);
    }

    listEl.appendChild(item);
  });
  listEl.scrollTop = listEl.scrollHeight;
}

function renderTutorConversation() {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find(t => t.id === activeId) || threads[0];
  const titleEl = document.getElementById("tutorActiveThreadTitle");
  const roleEl = document.getElementById("tutorThreadRoleStatus");

  if (thread) {
    if (titleEl) titleEl.textContent = thread.title;
    const isRunning = tutorThreadAbortMap.has(thread.id);
    const effStatus = isRunning ? "running" : thread.status;
    const stMeta = THREAD_STATUS_META[effStatus] || THREAD_STATUS_META.idle;
    if (roleEl) {
      const parentThread = thread.parentId ? threads.find(t => t.id === thread.parentId) : null;
      const rolePrefix = thread.role === "coordinator" ? "Coordinator" : "Worker";
      roleEl.textContent = `${rolePrefix} · ${stMeta.label}${parentThread ? ` · From ${parentThread.title.slice(0, 22)}` : ""}`;
      roleEl.className = "meta-tag " + (stMeta.tagClass || "accent");
    }
    if (thread.unread) {
      thread.unread = false;
      replaceThreadInCache(thread);
    }
  }

  syncTutorComposerControls(thread);
  renderTutorSideDrawer(thread);

  const batchPanel = document.getElementById("tutorBatchPanel");
  const openBatchBtn = document.getElementById("tutorOpenBatchBtn");
  if (batchPanel) batchPanel.classList.toggle("hidden", !tutorBatchOpen);
  if (openBatchBtn) openBatchBtn.setAttribute("aria-expanded", tutorBatchOpen ? "true" : "false");

  const box = document.getElementById("tutorMessages");
  if (!box) return;

  const activeNodes = thread ? getActiveThreadNodes(thread) : [];
  if (!thread || !activeNodes.length) {
    const isCoord = !thread || thread.role === "coordinator";
    box.innerHTML = `
      <div class="tutor-empty">
        <div class="title">${isCoord ? "Project Coordinator · Parallel Study Command" : "Worker Thread Ready"}</div>
        <div class="meta">
          ${isCoord
            ? "Give the Coordinator a multi-subject goal to split into concurrent worker threads sharing Project Instructions, KB sources, and Shared Project Memory — or click a quick parallel study launch below."
            : "This isolated worker thread inherits your Project Instructions, Shared Project Memory, and Knowledge Sources."}
        </div>
        <div class="tutor-starter-grid">
          <button type="button" class="tutor-starter-btn" data-batch="Adjectives: Build a comparison trap table from L1 Mastery || Ratio: 3 Mains-level shortcut drills without spoiling answers">1. Split Into 2 Parallel Workers (Adjectives Traps + Ratio Drills)</button>
          <button type="button" class="tutor-starter-btn" data-prompt="Create a crisp comparison cheat-sheet table of high-frequency Adjectives traps from my L1 Mastery doc.">2. Build an Adjectives Trap Comparison Table (Artifact)</button>
          <button type="button" class="tutor-starter-btn" data-prompt="Create an interactive self-contained HTML formula &amp; shortcut reference card for today's study notes.">3. Generate an Interactive HTML Formula Card</button>
        </div>
      </div>`;
    box.querySelectorAll(".tutor-starter-btn").forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.batch) {
          document.getElementById("tutorBatchInput").value = btn.dataset.batch.replace(/\s*\|\|\s*/g, "\n");
          runManualParallelBatch(btn.dataset.batch);
        } else if (btn.dataset.prompt) {
          document.getElementById("tutorInputBox").value = btn.dataset.prompt;
          sendTutorMessage();
        }
      };
    });
    return;
  }

  const allArtifacts = getAllWorkspaceArtifacts();
  box.innerHTML = "";

  activeNodes.forEach(msg => {
    const card = document.createElement("div");
    card.className = `tutor-msg ${msg.role}${msg.isError ? " error" : ""}`;

    const roleLabel = msg.role === "user"
      ? "YOU"
      : (msg.isError ? "TUTOR NOTICE" : (thread.role === "coordinator" ? "COORDINATOR" : "WORKER TUTOR"));
    const msgSources = msg.sources || tutorActiveSources;
    let bodyHtml = "";
    let trackTags = [];

    if (msg.role === "user") {
      bodyHtml = `<div class="tutor-msg-body">${formatStudyRichText(msg.text).replace(/\n/g, "<br>")}</div>`;
    } else if (msg.isError) {
      bodyHtml = `<div class="tutor-msg-body">${escapeHtml(msg.text)}</div>`;
    } else {
      const memStripped = parseMemoryNotesFromResponse(msg.text);
      const parsed = parseArtifactsFromResponse(memStripped.cleanText, `art-${msg.id}`);
      trackTags = extractTrackTags(memStripped.cleanText);
      bodyHtml = `<div class="tutor-msg-body">${renderMarkdownSafe(parsed.cleanText, msgSources, allArtifacts)}${parsed.pendingArtifact ? `<div class="meta" style="margin-top:8px;">Building artifact: <strong>${escapeHtml(parsed.pendingArtifact.title)}</strong>...</div>` : ""}</div>`;
    }

    const branchNavHtml = msg.branchCount > 1
      ? `<span class="branch-nav tabular">
           <button type="button" class="branch-nav-btn" data-branch-node="${escapeHtml(msg.id)}" data-branch-dir="-1" ${msg.branchIndex === 0 ? "disabled" : ""} aria-label="Previous branch">&lt;</button>
           <span>${msg.branchIndex + 1} / ${msg.branchCount}</span>
           <button type="button" class="branch-nav-btn" data-branch-node="${escapeHtml(msg.id)}" data-branch-dir="1" ${msg.branchIndex >= msg.branchCount - 1 ? "disabled" : ""} aria-label="Next branch">&gt;</button>
         </span>`
      : "";

    card.innerHTML = `
      <div class="tutor-msg-head">
        <span class="meta-tag ${msg.role === "user" ? "accent" : msg.isError ? "err" : "hit"}">${roleLabel}</span>
        <div class="tutor-msg-head-right">
          ${branchNavHtml}
          ${msg.modelUsed ? `<span class="meta">${escapeHtml(msg.modelUsed)}${msg.effectiveThinkingLevel ? ` · ${escapeHtml(msg.effectiveThinkingLevel)}` : ""}</span>` : (msg.effectiveThinkingLevel ? `<span class="meta">${escapeHtml(msg.effectiveThinkingLevel)}</span>` : "")}
          ${msg.sources?.length ? `<span class="meta tabular">${msg.sources.length} cited sources</span>` : ""}
        </div>
      </div>
      ${bodyHtml}`;

    // Wire branch switcher arrows
    card.querySelectorAll(".branch-nav-btn").forEach(b => {
      b.onclick = () => {
        const updated = switchNodeBranch(thread, b.dataset.branchNode, Number(b.dataset.branchDir));
        replaceThreadInCache(updated);
        renderTutorSidebar();
        renderTutorConversation();
      };
    });

    // Wire citation chips and inline artifact cards inside this message
    card.querySelectorAll(".cite-chip").forEach(btn => {
      btn.onclick = () => showCitationPreview(btn.dataset.cite, msgSources);
    });
    card.querySelectorAll(".artifact-inline-card").forEach(btn => {
      btn.onclick = () => {
        renderArtifactWorkspace(btn.dataset.artifactId);
        if (window.innerWidth <= 1080) setTutorMobilePane("artifacts");
      };
    });

    // Inline Edit & Branch UI for user node
    if (msg.role === "user" && tutorEditingNodeId === msg.id) {
      const editWrap = document.createElement("div");
      editWrap.className = "tutor-inline-edit";
      editWrap.innerHTML = `
        <textarea rows="2" class="tutor-edit-ta" aria-label="Edit prompt to create branch"></textarea>
        <div class="btns">
          <button type="button" class="primary-btn tutor-edit-submit">Save &amp; Branch</button>
          <button type="button" class="batch-btn tutor-edit-cancel">Cancel</button>
        </div>`;
      const ta = editWrap.querySelector(".tutor-edit-ta");
      ta.value = msg.text;
      editWrap.querySelector(".tutor-edit-cancel").onclick = () => {
        tutorEditingNodeId = "";
        renderTutorConversation();
      };
      editWrap.querySelector(".tutor-edit-submit").onclick = () => {
        const nextText = ta.value.trim();
        if (!nextText) return;
        tutorEditingNodeId = "";
        executeThreadTurn(thread.id, { userText: nextText, mode: "edit", targetNodeId: msg.id });
      };
      card.appendChild(editWrap);
    }

    // Inline Paste External Reply UI (for static / no-key workflows)
    if (msg.role === "model" && tutorPastingNodeId === msg.id) {
      const pasteWrap = document.createElement("div");
      pasteWrap.className = "tutor-inline-edit";
      pasteWrap.innerHTML = `
        <textarea rows="4" class="tutor-paste-ta" placeholder="Paste the model reply here (supports [S1], <kb-artifact>, and [TRACK] tags)..." aria-label="Paste external model reply"></textarea>
        <div class="btns">
          <button type="button" class="good-btn tutor-paste-apply">Apply Reply</button>
          <button type="button" class="batch-btn tutor-paste-cancel">Cancel</button>
        </div>`;
      pasteWrap.querySelector(".tutor-paste-cancel").onclick = () => {
        tutorPastingNodeId = "";
        renderTutorConversation();
      };
      pasteWrap.querySelector(".tutor-paste-apply").onclick = () => {
        const pasted = pasteWrap.querySelector(".tutor-paste-ta").value.trim();
        if (!pasted) return;
        tutorPastingNodeId = "";
        const targetNode = thread.nodes.find(n => n.id === msg.id);
        if (targetNode) {
          targetNode.text = pasted;
          targetNode.isError = false;
          targetNode.isStreaming = false;
          ingestModelOutputs(thread, targetNode);
          if (thread.role === "worker") thread.status = "ready_review";
          replaceThreadInCache(thread);
          renderTutorSidebar();
          renderTutorConversation();
        }
      };
      card.appendChild(pasteWrap);
    }

    // Turn actions
    if (!msg.isStreaming && !tutorThreadAbortMap.has(thread.id)) {
      const actRow = document.createElement("div");
      actRow.className = "tutor-msg-actions";

      if (msg.role === "user") {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "batch-btn";
        editBtn.textContent = "Edit & Branch";
        editBtn.onclick = () => {
          tutorEditingNodeId = msg.id;
          renderTutorConversation();
        };
        actRow.appendChild(editBtn);

        const forkBtn = document.createElement("button");
        forkBtn.type = "button";
        forkBtn.className = "batch-btn";
        forkBtn.textContent = "Fork from Here";
        forkBtn.onclick = () => handleForkThread(thread.id, msg.id);
        actRow.appendChild(forkBtn);
      } else {
        const copyReplyBtn = document.createElement("button");
        copyReplyBtn.type = "button";
        copyReplyBtn.className = "batch-btn";
        copyReplyBtn.textContent = msg.isError ? "Copy Grounded Prompt" : "Copy Reply";
        copyReplyBtn.onclick = () => {
          if (msg.isError && msg.fallbackPrompt) copyText(msg.fallbackPrompt, copyReplyBtn);
          else copyText(msg.text, copyReplyBtn);
        };
        actRow.appendChild(copyReplyBtn);

        if (msg.isError) {
          const pasteBtn = document.createElement("button");
          pasteBtn.type = "button";
          pasteBtn.className = "good-btn";
          pasteBtn.style.minHeight = "34px";
          pasteBtn.style.padding = "5px 10px";
          pasteBtn.style.fontSize = "0.75rem";
          pasteBtn.textContent = "Paste External Reply";
          pasteBtn.onclick = () => {
            tutorPastingNodeId = msg.id;
            renderTutorConversation();
          };
          actRow.appendChild(pasteBtn);
        }

        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "batch-btn";
        retryBtn.textContent = "Retry Branch";
        retryBtn.onclick = () => {
          const parentUser = thread.nodes.find(n => n.id === msg.parentId);
          if (parentUser) {
            executeThreadTurn(thread.id, { userText: parentUser.text, mode: "retry", targetNodeId: msg.id });
          }
        };
        actRow.appendChild(retryBtn);

        const forkBtn = document.createElement("button");
        forkBtn.type = "button";
        forkBtn.className = "batch-btn";
        forkBtn.textContent = "Fork";
        forkBtn.onclick = () => handleForkThread(thread.id, msg.id);
        actRow.appendChild(forkBtn);

        if (!msg.isError) {
          const memBtn = document.createElement("button");
          memBtn.type = "button";
          memBtn.className = "batch-btn";
          memBtn.textContent = "+ Memory";
          memBtn.onclick = () => {
            const cleaned = parseMemoryNotesFromResponse(msg.text).cleanText;
            const snippet = cleaned.split("\n").map(l => l.replace(/^[#>*\-\s]+/, "").trim()).find(l => l.length > 10) || cleaned.slice(0, 140);
            if (snippet) {
              saveProjectMemory(mergeProjectMemory(loadProjectMemory(), [snippet.slice(0, 180)]));
              flashBtn(memBtn, "Saved ✓");
              renderTutorSidebar();
            }
          };
          actRow.appendChild(memBtn);
        }

        trackTags.forEach(tag => {
          const saveTrackBtn = document.createElement("button");
          saveTrackBtn.type = "button";
          saveTrackBtn.className = "good-btn";
          saveTrackBtn.style.minHeight = "34px";
          saveTrackBtn.style.padding = "5px 10px";
          saveTrackBtn.style.fontSize = "0.75rem";
          saveTrackBtn.textContent = "+ Save [TRACK] to Journey";
          saveTrackBtn.onclick = () => {
            const added = saveTrackEntryToLocal(tag);
            flashBtn(saveTrackBtn, added ? "Saved to Journey ✓" : "Already Logged ✓");
          };
          actRow.appendChild(saveTrackBtn);
        });
      }

      card.appendChild(actRow);
    }

    box.appendChild(card);
  });

  box.scrollTop = box.scrollHeight;
}

function ingestModelOutputs(thread, modelNode) {
  const memParsed = parseMemoryNotesFromResponse(modelNode.text);
  if (memParsed.notes.length) {
    saveProjectMemory(mergeProjectMemory(loadProjectMemory(), memParsed.notes));
  }
  const parsed = parseArtifactsFromResponse(memParsed.cleanText, `art-${modelNode.id}`);
  if (parsed.artifacts.length) {
    const custom = loadCustomArtifacts();
    for (const a of parsed.artifacts) {
      const existingIdx = custom.findIndex(x => x.id === a.id);
      const entry = { ...a, sourceLabel: thread.title, createdAt: todayIso() };
      if (existingIdx >= 0) custom[existingIdx] = entry;
      else custom.unshift(entry);
    }
    saveCustomArtifacts(custom);
    const { activeId } = getTutorThreadsState();
    if (thread.id === activeId) {
      renderArtifactWorkspace(parsed.artifacts[parsed.artifacts.length - 1].id);
    }
  }
}
function sleepBrowserMs(ms, signal) {
  return new Promise(resolve => {
    if (!ms || ms <= 0) return resolve();
    if (signal?.aborted) return resolve();
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function buildBrowserTutorSystemPrompt({ instructions = "", projectMemory = "", threadRole = "coordinator", sources = [], preferArtifact = false } = {}) {
  const parts = [];
  if (instructions.trim()) parts.push(`## Project Instructions\n${instructions.trim()}`);
  if (projectMemory.trim()) parts.push(`## Shared Project Memory\n${projectMemory.trim()}`);
  if (threadRole === "side") {
    parts.push("## Mode: /btw Side Question\nAnswer concisely in 2–5 crisp bullets without rewriting main workspace artifacts.");
  } else if (threadRole === "worker") {
    parts.push("## Mode: Parallel Study Worker\nExecute your focused sub-task with exact [S1]/[S2] source citations.");
  } else {
    parts.push("## Mode: Project Coordinator\nProvide concise SBI PO coaching anchored strictly in retrieved sources with [S1]/[S2] citations.");
  }
  if (preferArtifact) {
    parts.push("Wrap self-contained deliverables in <kb-artifact title=\"Title\" type=\"markdown\">...</kb-artifact>.");
  }
  if (Array.isArray(sources) && sources.length) {
    const srcText = sources.map(s => `[${s.citeKey}] ${s.title} (${s.category || "Source"})\n${String(s.text || "").slice(0, 12000)}`).join("\n\n---\n\n");
    parts.push(`## Retrieved Project Knowledge Sources\n${srcText}`);
  }
  return parts.join("\n\n");
}

async function streamBrowserGeminiChat({
  keys,
  contents,
  systemInstruction = "",
  requestedLevel = "HIGH",
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  workerOffset = 0,
  signal,
  onMeta,
  onChunk,
}) {
  const attempts = buildBrowserAttemptSequence({
    keys,
    workerOffset,
    preferredKeyIndex: browserPreferredKeyIndex,
    primaryModel,
    fallbackModels,
    skippedModels: pruneBrowserTtlMap(browserUnavailableModels, BROWSER_UNAVAIL_TTL_MS),
    cooldownPairs: pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS),
    disabledKeys: getBrowserDisabledKeySet(keys),
  });
  const requestDisabledKeys = new Set();
  let lastErr = null;
  let completed = false;

  for (let pos = 0; pos < attempts.length; pos++) {
    if (signal?.aborted) break;
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) continue;
    if (step.delayMs > 0) {
      await sleepBrowserMs(step.delayMs, signal);
      if (signal?.aborted) break;
    }

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    let sentAny = false;

    const runStream = async useVertex => {
      const url = buildBrowserGeminiUrl(step.model, "streamGenerateContent", step.apiKey, { useVertex });
      const body = {
        contents,
        generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw Object.assign(new Error(errData?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          const txt = extractNonThoughtText(obj?.candidates?.[0]?.content?.parts);
          if (txt) {
            if (!sentAny) {
              sentAny = true;
              onMeta?.({ model: step.model, thinkingLevel: effectiveLevel });
            }
            onChunk?.(txt);
          }
        }
      }
    };

    try {
      try {
        await runStream(false);
      } catch (primaryErr) {
        if (!signal?.aborted && !sentAny && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
          await runStream(true);
        } else {
          throw primaryErr;
        }
      }
      if (!sentAny) throw new Error("Gemini returned an empty stream.");
      browserDisabledKeyCooldowns.delete(step.idx);
      browserPreferredKeyIndex = step.idx;
      completed = true;
      break;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || sentAny) break;
      if (isModelUnavailableError(err)) browserUnavailableModels.set(step.model, Date.now());
      else if (isKeyAuthOrDisabledError(err)) {
        browserDisabledKeyCooldowns.set(step.idx, Date.now());
        requestDisabledKeys.add(step.idx);
      } else if (step.isFallbackModel && isModelWideOverloadError(err)) {
        browserOverloadedFallbacks.set(step.model, Date.now());
      } else if (shouldRotateGeminiKey(err)) {
        browserPairCooldowns.set(`${step.model}:${step.idx}`, Date.now());
      }
      const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      if (nextPos === -1) break;
      browserPreferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    }
  }

  if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  if (!completed) throw new Error(formatGeminiError(lastErr, "Browser Gemini request failed"));
}

async function callBrowserGeminiGenerate({
  keys,
  contents,
  systemInstruction = "",
  requestedLevel = "HIGH",
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  responseMimeType = "",
  responseSchema = null,
}) {
  const attempts = buildBrowserAttemptSequence({
    keys,
    preferredKeyIndex: browserPreferredKeyIndex,
    primaryModel,
    fallbackModels,
    skippedModels: pruneBrowserTtlMap(browserUnavailableModels, BROWSER_UNAVAIL_TTL_MS),
    cooldownPairs: pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS),
    disabledKeys: getBrowserDisabledKeySet(keys),
  });
  const requestDisabledKeys = new Set();
  let lastErr = null;

  for (let pos = 0; pos < attempts.length; pos++) {
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) continue;
    if (step.delayMs > 0) await sleepBrowserMs(step.delayMs);

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    const runGen = async useVertex => {
      const url = buildBrowserGeminiUrl(step.model, "generateContent", step.apiKey, { useVertex });
      const genConfig = { thinkingConfig: { thinkingLevel: effectiveLevel } };
      if (responseMimeType) genConfig.responseMimeType = responseMimeType;
      if (responseSchema) genConfig.responseSchema = responseSchema;
      const body = { contents, generationConfig: genConfig };
      if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
      return extractNonThoughtText(data?.candidates?.[0]?.content?.parts).trim();
    };

    try {
      let text;
      try {
        text = await runGen(false);
      } catch (primaryErr) {
        if (isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
          text = await runGen(true);
        } else {
          throw primaryErr;
        }
      }
      if (!text) throw new Error("Gemini returned an empty response.");
      browserDisabledKeyCooldowns.delete(step.idx);
      browserPreferredKeyIndex = step.idx;
      return { text, model: step.model, thinkingLevel: effectiveLevel };
    } catch (err) {
      lastErr = err;
      if (isModelUnavailableError(err)) browserUnavailableModels.set(step.model, Date.now());
      else if (isKeyAuthOrDisabledError(err)) {
        browserDisabledKeyCooldowns.set(step.idx, Date.now());
        requestDisabledKeys.add(step.idx);
      } else if (shouldRotateGeminiKey(err)) {
        browserPairCooldowns.set(`${step.model}:${step.idx}`, Date.now());
      }
      const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      if (nextPos === -1) break;
      browserPreferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    }
  }
  throw new Error(formatGeminiError(lastErr, "Browser Gemini request failed"));
}


async function executeThreadTurn(threadId, opts = {}) {
  if (tutorThreadAbortMap.has(threadId)) return;
  const threads = loadProjectThreads();
  let thread = threads.find(t => t.id === threadId);
  if (!thread) return;

  const question = String(opts.userText || "").trim();
  if (!question) return;

  const topicScope = opts.topicScopeOverride !== undefined
    ? opts.topicScopeOverride
    : (thread.topicScope || document.getElementById("tutorTopicScope")?.value || "");
  const preferArtifact = opts.preferArtifactOverride !== undefined
    ? Boolean(opts.preferArtifactOverride)
    : Boolean(document.getElementById("tutorArtifactModeCheck")?.checked);
  const thinkingLevel = document.getElementById("tutorDepthSelect")?.value || "HIGH";
  const instructions = loadProjectInstructions();
  const projectMemory = loadProjectMemory();

  if (thread.role === "worker" && !getActiveThreadNodes(thread).length) {
    thread.title = opts.titleOverride || (question.slice(0, 44) + (question.length > 44 ? "…" : ""));
  }
  if (topicScope) thread.topicScope = topicScope;

  const packed = await retrieveProjectSources(question, topicScope);
  const { activeId } = getTutorThreadsState();
  if (thread.id === activeId) {
    tutorActiveSources = packed.includedSources;
    renderTutorRetrievedSources(packed);
  }

  const packedCiteSources = packed.includedSources.map(s => ({
    citeKey: s.citeKey,
    title: s.title,
    category: s.category,
    text: s.text,
  }));

  let turnResult;
  if (opts.mode === "edit" && opts.targetNodeId) {
    turnResult = branchFromUserNode(thread, opts.targetNodeId, question, {
      modelText: "Retrieving study sources & generating branch...",
      sources: packedCiteSources,
      isStreaming: true,
    });
  } else if (opts.mode === "retry" && opts.targetNodeId) {
    turnResult = retryFromModelNode(thread, opts.targetNodeId, {
      modelText: "Regenerating alternate branch...",
      sources: packedCiteSources,
      isStreaming: true,
    });
    if (!turnResult) return;
  } else {
    turnResult = appendTurnPairToThread(thread, {
      userText: question,
      modelText: "Retrieving study sources & generating...",
      sources: packedCiteSources,
      isStreaming: true,
    });
  }

  thread = turnResult.thread;
  const modelNode = turnResult.modelNode;
  thread.status = "running";
  thread.unread = false;
  thread.updatedAt = todayIso();
  replaceThreadInCache(thread);

  const fallbackPrompt = buildGroundedPromptExport({
    instructions,
    projectMemory,
    sources: packed.includedSources,
    question,
  });

  const ctrl = new AbortController();
  tutorThreadAbortMap.set(thread.id, ctrl);
  renderTutorSidebar();
  if (getTutorThreadsState().activeId === thread.id) {
    renderTutorConversation();
  }

  try {
    const historyMessages = getActiveThreadNodes(thread)
      .filter(m => m.id !== modelNode.id && !m.isStreaming && !m.isError)
      .map(m => ({ role: m.role, text: m.text }));
    while (historyMessages.length && historyMessages[historyMessages.length - 1].role === "model") {
      historyMessages.pop();
    }

    let fullText = "";
    const applyChunk = chunk => {
      fullText += chunk;
      modelNode.text = fullText;
      ingestModelOutputs(thread, modelNode);
      if (getTutorThreadsState().activeId === thread.id) {
        renderTutorConversation();
      }
    };

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      await streamBrowserGeminiChat({
        keys: browserKeys,
        contents: historyMessages.map(m => ({
          role: m.role === "model" ? "model" : "user",
          parts: [{ text: m.text }],
        })),
        systemInstruction: buildBrowserTutorSystemPrompt({
          instructions,
          projectMemory,
          threadRole: thread.role,
          sources: packed.includedSources,
          preferArtifact,
        }),
        requestedLevel: thinkingLevel,
        workerOffset: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
        signal: ctrl.signal,
        onMeta: meta => {
          if (meta.model) modelNode.modelUsed = meta.model;
          if (meta.thinkingLevel) modelNode.effectiveThinkingLevel = meta.thinkingLevel;
        },
        onChunk: chunk => applyChunk(chunk),
      });
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          messages: historyMessages,
          instructions,
          projectMemory,
          threadRole: thread.role,
          workerIndex: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
          sources: packed.includedSources.map(s => ({
            citeKey: s.citeKey,
            title: s.title,
            category: s.category,
            relPath: s.relPath,
            text: s.text,
          })),
          preferArtifact,
          thinkingLevel,
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";

        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta) {
            if (obj.meta.model) modelNode.modelUsed = obj.meta.model;
            modelNode.fallbackFrom = obj.meta.fallbackFrom || "";
            if (obj.meta.thinkingLevel) {
              modelNode.effectiveThinkingLevel = obj.meta.thinkingLevel;
            }
          }
          if (obj.chunk) applyChunk(obj.chunk);
        }
      }
    }

    modelNode.text = fullText.trim() || "No response text received.";
    modelNode.isStreaming = false;
    ingestModelOutputs(thread, modelNode);
    thread.status = thread.role === "worker" ? "ready_review" : "idle";
    if (thread.role === "worker" && getTutorThreadsState().activeId !== thread.id) {
      thread.unread = true;
    }
  } catch (err) {
    if (err?.name === "AbortError") {
      modelNode.isStreaming = false;
      if (!modelNode.text || modelNode.text.includes("Retrieving study sources")) {
        modelNode.text = "Generation stopped.";
      }
      thread.status = "idle";
    } else {
      modelNode.isStreaming = false;
      modelNode.isError = true;
      modelNode.fallbackPrompt = fallbackPrompt;
      modelNode.text = `${err?.message || "Unable to reach /api/project/chat"}. Use "Copy Grounded Prompt" or "Paste External Reply" below.`;
      thread.status = thread.role === "worker" ? "waiting" : "idle";
    }
  } finally {
    tutorThreadAbortMap.delete(thread.id);
    thread.updatedAt = todayIso();
    replaceThreadInCache(thread);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === thread.id) {
      renderTutorConversation();
    }
  }
}

async function launchWorkerTasks(tasks, coordinatorThreadId) {
  const threads = loadProjectThreads();
  const created = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    const worker = ensureThreadSchema({
      id: makeThreadUid("w"),
      title: String(t.title || `Worker ${i + 1}`).slice(0, 56),
      role: "worker",
      status: "running",
      parentId: coordinatorThreadId,
      topicScope: String(t.topicScope || ""),
      updatedAt: todayIso(),
      nodes: [],
    });
    created.push({ worker, task: t, index: i });
  }
  // Insert created workers right after Coordinator
  const coordIdx = threads.findIndex(t => t.role === "coordinator");
  const insertAt = coordIdx >= 0 ? coordIdx + 1 : 0;
  threads.splice(insertAt, 0, ...created.map(c => c.worker));
  saveProjectThreads(threads);
  tutorBatchOpen = false;
  renderTutorSidebar();
  renderTutorConversation();

  await Promise.allSettled(
    created.map(({ worker, task, index }) =>
      executeThreadTurn(worker.id, {
        userText: task.prompt,
        titleOverride: task.title,
        topicScopeOverride: task.topicScope || "",
        preferArtifactOverride: Boolean(task.preferArtifact),
        workerIndex: index,
      })
    )
  );
}

async function runCoordinatorAiDispatch(goalText) {
  const goal = String(goalText || "").trim();
  if (!goal) return;
  const threads = loadProjectThreads();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];
  saveProjectThreads(threads, coord.id);

  const appended = appendTurnPairToThread(coord, {
    userText: `/dispatch ${goal}`,
    modelText: "Coordinator analyzing goal and splitting into parallel worker threads...",
    isStreaming: true,
  });
  let coordThread = appended.thread;
  const coordModel = appended.modelNode;
  coordThread.status = "running";
  replaceThreadInCache(coordThread);
  renderTutorSidebar();
  renderTutorConversation();

  try {
    const browserKeys = loadBrowserKeyPool();
    let data;
    if (browserKeys.length > 0) {
      const topicsList = (DATA.topics || []).map(t => `- ${t.topic_key}: ${t.title} (${t.subject})`).join("\n");
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: "HIGH",
        systemInstruction: `You are an SBI PO Study Project Coordinator. Split the user's goal into 2–4 independent parallel worker threads.\nAvailable Topics:\n${topicsList || "None"}`,
        contents: [{ role: "user", parts: [{ text: `Decompose this study objective into parallel worker threads:\n\n${goal}` }] }],
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            coordinatorNote: { type: "STRING" },
            tasks: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  prompt: { type: "STRING" },
                  topicScope: { type: "STRING" },
                  preferArtifact: { type: "BOOLEAN" },
                },
                required: ["title", "prompt", "topicScope", "preferArtifact"],
              },
            },
          },
          required: ["coordinatorNote", "tasks"],
        },
      });
      const parsed = JSON.parse(gen.text);
      const validKeys = new Set((DATA.topics || []).map(t => t.topic_key));
      data = {
        coordinatorNote: parsed.coordinatorNote || "Split goal into parallel study workers.",
        modelUsed: gen.model,
        thinkingLevel: gen.thinkingLevel,
        tasks: (Array.isArray(parsed.tasks) ? parsed.tasks : []).slice(0, 4).map((t, i) => ({
          title: String(t?.title || `Study Worker ${i + 1}`).trim().slice(0, 60),
          prompt: String(t?.prompt || "").trim().slice(0, 1500),
          topicScope: validKeys.has(String(t?.topicScope || "")) ? String(t.topicScope) : "",
          preferArtifact: Boolean(t?.preferArtifact),
        })).filter(t => t.prompt.length > 0),
      };
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/dispatch"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal,
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          availableTopics: (DATA.topics || []).map(t => ({
            topic_key: t.topic_key,
            title: t.title,
            subject: t.subject,
          })),
        }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data.tasks) || !data.tasks.length) {
        throw new Error(data.error || "Coordinator could not split tasks.");
      }
    }

    coordModel.isStreaming = false;
    if (data.modelUsed) {
      coordModel.modelUsed = data.modelUsed;
      coordModel.effectiveThinkingLevel = data.thinkingLevel || "HIGH";
    }
    coordModel.text = `${data.coordinatorNote}\n\nLaunched **${data.tasks.length} parallel worker threads**:\n` +
      data.tasks.map((t, idx) => `${idx + 1}. **${t.title}** — ${t.prompt}`).join("\n");
    coordThread.status = "idle";
    replaceThreadInCache(coordThread);
    renderTutorSidebar();
    renderTutorConversation();

    await launchWorkerTasks(data.tasks, coordThread.id);
  } catch (err) {
    coordModel.isStreaming = false;
    coordModel.isError = true;
    coordModel.fallbackPrompt = buildGroundedPromptExport({
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      sources: tutorActiveSources,
      question: `Split this goal into parallel study tasks:\n${goal}`,
    });
    coordModel.text = err?.message || "Coordinator dispatch failed.";
    coordThread.status = "idle";
    replaceThreadInCache(coordThread);
    renderTutorSidebar();
    renderTutorConversation();
  }
}

async function runManualParallelBatch(rawText) {
  const tasks = parseMultiTaskInput(rawText);
  if (!tasks.length) return;
  const threads = loadProjectThreads();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];

  const appended = appendTurnPairToThread(coord, {
    userText: `Launch ${tasks.length} parallel workers:\n` + tasks.map((t, i) => `${i + 1}. ${t.title}`).join("\n"),
    modelText: `Spawned **${tasks.length} independent worker threads** in the Overview sidebar.`,
    isStreaming: false,
  });
  coord.status = "idle";
  replaceThreadInCache(appended.thread);
  await launchWorkerTasks(tasks, coord.id);
}

function handleForkThread(sourceThreadId, upToNodeId = "", customTitle = "") {
  const threads = loadProjectThreads();
  const source = threads.find(t => t.id === sourceThreadId);
  if (!source) return;
  const forked = forkThreadFromNode(
    source,
    upToNodeId,
    customTitle || `Fork: ${source.title}`,
    todayIso()
  );
  const coordIdx = threads.findIndex(t => t.role === "coordinator");
  const insertAt = coordIdx >= 0 ? coordIdx + 1 : 0;
  threads.splice(insertAt, 0, forked);
  saveProjectThreads(threads, forked.id);
  renderTutorAll();
}

async function sendSideBtwQuestion(rawQuestion) {
  const q = String(rawQuestion || "").trim();
  if (!q) return;
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find(t => t.id === activeId) || threads[0];
  if (!thread || tutorSideAbortMap.has(thread.id)) return;

  tutorSideOpen = true;
  if (!Array.isArray(thread.sideMessages)) thread.sideMessages = [];
  const uMsg = { id: makeThreadUid("su"), role: "user", text: q };
  const mMsg = { id: makeThreadUid("sm"), role: "model", text: "Checking...", isStreaming: true };
  thread.sideMessages.push(uMsg, mMsg);
  replaceThreadInCache(thread);
  renderTutorSideDrawer(thread);

  const sideInput = document.getElementById("tutorSideInput");
  if (sideInput) sideInput.value = "";

  const ctrl = new AbortController();
  tutorSideAbortMap.set(thread.id, ctrl);

  try {
    const packed = await retrieveProjectSources(q, thread.topicScope || "");
    const history = thread.sideMessages
      .filter(m => !m.isStreaming && !m.isError)
      .map(m => ({ role: m.role, text: m.text }));
    let fullText = "";

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      await streamBrowserGeminiChat({
        keys: browserKeys,
        contents: history.map(m => ({ role: m.role === "model" ? "model" : "user", parts: [{ text: m.text }] })),
        systemInstruction: buildBrowserTutorSystemPrompt({
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          threadRole: "side",
          sources: packed.includedSources,
        }),
        requestedLevel: "HIGH",
        signal: ctrl.signal,
        onMeta: meta => {
          if (meta.model) mMsg.modelUsed = meta.model;
          if (meta.thinkingLevel) mMsg.effectiveThinkingLevel = meta.thinkingLevel;
        },
        onChunk: chunk => {
          fullText += chunk;
          mMsg.text = fullText;
          if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
        },
      });
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          messages: history,
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          threadRole: "side",
          sources: packed.includedSources.map(s => ({
            citeKey: s.citeKey,
            title: s.title,
            category: s.category,
            relPath: s.relPath,
            text: s.text,
          })),
          thinkingLevel: "HIGH",
        }),
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta) {
            if (obj.meta.model) mMsg.modelUsed = obj.meta.model;
            if (obj.meta.thinkingLevel) mMsg.effectiveThinkingLevel = obj.meta.thinkingLevel;
          }
          if (obj.chunk) {
            fullText += obj.chunk;
            mMsg.text = fullText;
            if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
          }
        }
      }
    }
    mMsg.text = fullText.trim() || "No response received.";
    mMsg.isStreaming = false;
  } catch (err) {
    mMsg.isStreaming = false;
    mMsg.isError = true;
    mMsg.text = err?.message || "Unable to complete /btw request.";
  } finally {
    tutorSideAbortMap.delete(thread.id);
    replaceThreadInCache(thread);
    if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
  }
}

async function sendTutorMessage() {
  const inputEl = document.getElementById("tutorInputBox");
  const raw = inputEl.value.trim();
  if (!raw) return;

  const parsedCmd = parseSlashCommand(raw);
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];

  if (parsedCmd.cmd === "btw") {
    inputEl.value = "";
    tutorSideOpen = true;
    if (parsedCmd.arg) sendSideBtwQuestion(parsedCmd.arg);
    else renderTutorSideDrawer(activeThread);
    return;
  }

  if (parsedCmd.cmd === "fork") {
    inputEl.value = "";
    handleForkThread(activeThread.id, "", parsedCmd.arg);
    return;
  }

  if (parsedCmd.cmd === "resolve") {
    inputEl.value = "";
    if (activeThread && activeThread.role !== "coordinator") {
      activeThread.status = activeThread.status === "resolved" ? "idle" : "resolved";
      replaceThreadInCache(activeThread);
      renderTutorSidebar();
      renderTutorConversation();
    }
    return;
  }

  if (parsedCmd.cmd === "dispatch") {
    if (!parsedCmd.arg) {
      tutorBatchOpen = true;
      renderTutorConversation();
      return;
    }
    inputEl.value = "";
    runCoordinatorAiDispatch(parsedCmd.arg);
    return;
  }

  if (tutorThreadAbortMap.has(activeThread.id)) return;
  inputEl.value = "";
  executeThreadTurn(activeThread.id, { userText: parsedCmd.arg, mode: "append" });
}

async function renderTutorAll() {
  renderTutorSidebar();
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  const scopeVal = activeThread?.topicScope || document.getElementById("tutorTopicScope")?.value || "";
  const packed = await retrieveProjectSources(document.getElementById("tutorInputBox")?.value || "", scopeVal);
  tutorActiveSources = packed.includedSources;
  renderTutorRetrievedSources(packed);
  renderTutorConversation();
  renderArtifactWorkspace();
}

function initAndRenderTutor() {
  if (!tutorInited) {
    tutorInited = true;

    const scopeSel = document.getElementById("tutorTopicScope");
    if (scopeSel) {
      (DATA.topics || []).forEach(t => {
        const opt = document.createElement("option");
        opt.value = t.topic_key;
        opt.textContent = `${t.subject}: ${t.title}`;
        scopeSel.appendChild(opt);
      });
      scopeSel.onchange = () => {
        const { threads, activeId } = getTutorThreadsState();
        const th = threads.find(t => t.id === activeId);
        if (th) {
          th.topicScope = scopeSel.value;
          replaceThreadInCache(th);
        }
        renderTutorAll();
      };
    }

    document.querySelectorAll("#tutorMobileTabs .seg-btn").forEach(btn => {
      btn.onclick = () => setTutorMobilePane(btn.dataset.pane);
    });

    document.querySelectorAll("#tutorOverviewFilter .seg-btn").forEach(btn => {
      btn.onclick = () => {
        tutorOverviewFilter = btn.dataset.filter || "all";
        renderTutorSidebar();
      };
    });

    document.getElementById("tutorOpenBatchBtn").onclick = () => {
      tutorBatchOpen = !tutorBatchOpen;
      renderTutorConversation();
    };
    document.getElementById("tutorCloseBatchBtn").onclick = () => {
      tutorBatchOpen = false;
      renderTutorConversation();
    };
    document.getElementById("tutorBatchAiBtn").onclick = () => {
      const val = document.getElementById("tutorBatchInput").value.trim();
      if (val) runCoordinatorAiDispatch(val);
    };
    document.getElementById("tutorBatchManualBtn").onclick = () => {
      const val = document.getElementById("tutorBatchInput").value.trim();
      if (val) runManualParallelBatch(val);
    };

    document.getElementById("tutorToggleMemBtn").onclick = () => {
      const wrap = document.getElementById("tutorMemEditorWrap");
      wrap.classList.toggle("hidden");
      const open = !wrap.classList.contains("hidden");
      document.getElementById("tutorToggleMemBtn").textContent = open ? "Hide Memory" : "Edit Memory";
      document.getElementById("tutorToggleMemBtn").setAttribute("aria-expanded", open ? "true" : "false");
    };
    document.getElementById("tutorSaveMemBtn").onclick = () => {
      saveProjectMemory(document.getElementById("tutorMemTextarea").value.trim());
      flashBtn(document.getElementById("tutorSaveMemBtn"), "Saved ✓");
      renderTutorSidebar();
    };
    document.getElementById("tutorClearMemBtn").onclick = () => {
      saveProjectMemory("");
      document.getElementById("tutorMemTextarea").value = "";
      flashBtn(document.getElementById("tutorClearMemBtn"), "Cleared ✓");
      renderTutorSidebar();
    };

    document.getElementById("tutorToggleInstBtn").onclick = () => {
      const wrap = document.getElementById("tutorInstEditorWrap");
      wrap.classList.toggle("hidden");
      document.getElementById("tutorToggleInstBtn").textContent = wrap.classList.contains("hidden")
        ? "Edit Instructions"
        : "Hide Editor";
    };

    document.getElementById("tutorSaveInstBtn").onclick = () => {
      const val = document.getElementById("tutorInstTextarea").value.trim() || DEFAULT_PROJECT_INST;
      safeSet(PROJECT_INST_KEY, val);
      flashBtn(document.getElementById("tutorSaveInstBtn"), "Saved ✓");
      renderTutorSidebar();
    };

    document.getElementById("tutorResetInstBtn").onclick = () => {
      safeDel(PROJECT_INST_KEY);
      document.getElementById("tutorInstTextarea").value = DEFAULT_PROJECT_INST;
      flashBtn(document.getElementById("tutorResetInstBtn"), "Reset ✓");
      renderTutorSidebar();
    };

    document.getElementById("tutorNewThreadBtn").onclick = () => {
      const threads = loadProjectThreads();
      const workerCount = threads.filter(t => t.role !== "coordinator").length;
      const newThread = ensureThreadSchema({
        id: makeThreadUid("w"),
        title: `Study Worker ${workerCount + 1}`,
        role: "worker",
        status: "idle",
        parentId: threads.find(t => t.role === "coordinator")?.id || "",
        updatedAt: todayIso(),
        nodes: [],
      });
      const coordIdx = threads.findIndex(t => t.role === "coordinator");
      threads.splice(coordIdx >= 0 ? coordIdx + 1 : 0, 0, newThread);
      saveProjectThreads(threads, newThread.id);
      renderTutorAll();
      setTutorMobilePane("chat");
    };

    document.getElementById("tutorForkThreadBtn").onclick = () => {
      const { activeId } = getTutorThreadsState();
      handleForkThread(activeId);
    };

    document.getElementById("tutorResolveBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const th = threads.find(t => t.id === activeId);
      if (!th || th.role === "coordinator") return;
      th.status = th.status === "resolved" ? "idle" : "resolved";
      replaceThreadInCache(th);
      renderTutorSidebar();
      renderTutorConversation();
    };

    document.getElementById("tutorToggleSideBtn").onclick = () => {
      tutorSideOpen = !tutorSideOpen;
      const { threads, activeId } = getTutorThreadsState();
      renderTutorSideDrawer(threads.find(t => t.id === activeId) || threads[0]);
    };
    document.getElementById("tutorCloseSideBtn").onclick = () => {
      tutorSideOpen = false;
      renderTutorSideDrawer(null);
    };
    document.getElementById("tutorSideSendBtn").onclick = () => {
      sendSideBtwQuestion(document.getElementById("tutorSideInput").value);
    };
    document.getElementById("tutorSideInput").addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendSideBtwQuestion(document.getElementById("tutorSideInput").value);
      }
    });

    document.getElementById("tutorSlashBtwBtn").onclick = () => {
      tutorSideOpen = true;
      const { threads, activeId } = getTutorThreadsState();
      renderTutorSideDrawer(threads.find(t => t.id === activeId) || threads[0]);
      document.getElementById("tutorSideInput")?.focus();
    };
    document.getElementById("tutorSlashDispatchBtn").onclick = () => {
      tutorBatchOpen = true;
      renderTutorConversation();
      document.getElementById("tutorBatchInput")?.focus();
    };

    document.getElementById("tutorExportThreadBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const th = threads.find(t => t.id === activeId) || threads[0];
      if (!th) return;
      const activeNodes = getActiveThreadNodes(th);
      const md = [
        `# ${th.title}`,
        `Role: ${th.role} | Status: ${th.status} | Updated: ${th.updatedAt || todayIso()}`,
        "",
        ...activeNodes.map(m => `## ${m.role === "user" ? "User" : "Project Tutor"}\n\n${m.text}\n`),
      ].join("\n");
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(th.title || "project-thread").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    document.getElementById("tutorCopyPromptBtn").onclick = async () => {
      const q = document.getElementById("tutorInputBox").value.trim() || "Summarize key exam traps from the loaded sources.";
      const packed = await retrieveProjectSources(q, document.getElementById("tutorTopicScope").value || "");
      tutorActiveSources = packed.includedSources;
      renderTutorRetrievedSources(packed);
      const exportTxt = buildGroundedPromptExport({
        instructions: loadProjectInstructions(),
        projectMemory: loadProjectMemory(),
        sources: packed.includedSources,
        question: q,
      });
      copyText(exportTxt, document.getElementById("tutorCopyPromptBtn"));
    };

    document.getElementById("tutorSendBtn").onclick = sendTutorMessage;
    document.getElementById("tutorStopBtn").onclick = () => {
      const { activeId } = getTutorThreadsState();
      const ctrl = tutorThreadAbortMap.get(activeId);
      if (ctrl) ctrl.abort();
    };
    document.getElementById("tutorInputBox").addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendTutorMessage();
      }
    });

    document.getElementById("artifactSelect").onchange = ev => {
      renderArtifactWorkspace(ev.target.value);
    };
    document.getElementById("artModePreviewBtn").onclick = () => {
      tutorArtifactMode = "preview";
      renderArtifactWorkspace();
    };
    document.getElementById("artModeSourceBtn").onclick = () => {
      tutorArtifactMode = "source";
      renderArtifactWorkspace();
    };
    document.getElementById("artifactCopyBtn").onclick = () => {
      const cur = getAllWorkspaceArtifacts().find(a => a.id === tutorActiveArtifactId);
      if (cur) copyText(cur.content, document.getElementById("artifactCopyBtn"));
    };
    document.getElementById("artifactDownloadBtn").onclick = () => {
      const cur = getAllWorkspaceArtifacts().find(a => a.id === tutorActiveArtifactId);
      if (!cur) return;
      const dl = getArtifactDownloadInfo(cur);
      const blob = new Blob([dl.content], { type: dl.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = dl.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  }

  checkServerProjectHealth().then(() => {
    refreshTutorStatusSummary();
  });
  refreshTutorStatusSummary();

  renderTutorAll();
}

// =========================================================================
// Audio & Interview Practice Companion
// =========================================================================
let scenarioIdx = 0;
let mediaRec = null;
let recChunks = [];
let lastAudioBlob = null;
let lastAudioMime = "audio/webm";
let audioCtx = null;
let meterRaf = null;
let speechStartMs = 0;
let firstVoiceMs = null;
let lastStartDelaySec = null;
let lastDurationSec = 0;
let blitzActive = false;
let blitzCount = 0;
let blitzNotes = [];
let lite4gActive = false;
let lite4gHistory = [];
let speechRec = null;
let lite4gTurnRec = null;
let liveWs = null;
let liveEngine = "";
let liveStreamCtx = null;
let liveStreamProc = null;
let liveStreamSrc = null;
let liveMicStream = null;
let livePttMuted = true;
let playCtx = null;
let nextPlayTime = 0;
let activePlayNodes = [];

function getSpeakLogs() {
  try { return JSON.parse(safeGet(SPEAK_LOGS_KEY, "[]")); } catch { return []; }
}
function saveSpeakLogs(logs) {
  safeSet(SPEAK_LOGS_KEY, JSON.stringify(logs.slice(0, 200)));
}

function renderSpeakingStats() {
  const logs = getSpeakLogs();
  const delays = logs.map(l => l.delay).filter(d => typeof d === "number");
  const avgDelay = delays.length ? (delays.reduce((a, b) => a + b, 0) / delays.length).toFixed(1) + "s" : "-";
  const avgScore = logs.length ? (logs.reduce((a, b) => a + (b.score || 0), 0) / logs.length).toFixed(1) + "/5" : "-";
  const days = new Set(logs.map(l => l.date));
  document.getElementById("speakingStats").innerHTML = `
    <div class="stat-card"><div class="stat-label">Drills Logged</div><div class="stat-num">${logs.length}</div></div>
    <div class="stat-card"><div class="stat-label">Active Days</div><div class="stat-num">${days.size}</div></div>
    <div class="stat-card"><div class="stat-label">Avg Start Delay</div><div class="stat-num">${avgDelay}</div></div>
    <div class="stat-card"><div class="stat-label">Avg Confidence</div><div class="stat-num">${avgScore}</div></div>`;
}

function renderScenario() {
  const list = DATA.interview_scenarios || [];
  if (!list.length) return;
  const sc = list[scenarioIdx % list.length];
  const initMode = document.getElementById("initiationToggle").checked;
  document.getElementById("scenarioTitle").textContent = sc.title;
  document.getElementById("scenarioCat").textContent = sc.category + (initMode ? " · Focus: First 5s Initiation" : " · Full Answer");
  document.getElementById("scenarioPrompt").textContent = sc.prompt;
  document.getElementById("scenarioHintBox").innerHTML =
    `<strong>Framework:</strong> ${escapeHtml(sc.framework)}<br><br><strong>Model 2-Sentence Opener:</strong> ${escapeHtml(sc.sample_opener)}`;
}

function refreshLiveCoachVisibility() {
  const enabled = document.getElementById("liveCoachToggle").checked;
  safeSet(LIVE_TOGGLE_STORE, enabled ? "1" : "0");
  document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);

  const browserKeys = loadBrowserKeyPool();
  const hasBrowserAi = browserKeys.length > 0;
  const hasAnyAi = hasBrowserAi || Boolean(serverProjectHealth.serverAiAvailable);
  const mode = document.getElementById("coachModeSelect").value;
  safeSet(COACH_MODE_STORE, mode);

  const manageKeysBtn = document.getElementById("openKeysFromAudioBtn");
  if (manageKeysBtn) {
    manageKeysBtn.textContent = hasBrowserAi ? `Manage Keys (${browserKeys.length})` : "Add Keys in Keys Tab";
  }

  const statusEl = document.getElementById("audioKeysStatusMsg");
  if (statusEl) {
    if (hasBrowserAi) {
      statusEl.className = "meta ok-txt";
      statusEl.textContent = `✓ Browser Key Pool active (${browserKeys.length} key${browserKeys.length === 1 ? "" : "s"} rotating across Audio Audit, 4G Coach & Live Voice).`;
    } else if (!serverProjectHealth.checked) {
      statusEl.className = "meta";
      statusEl.textContent = "Checking AI availability...";
    } else if (serverProjectHealth.serverAiAvailable) {
      statusEl.className = "meta ok-txt";
      statusEl.textContent = "✓ Server AI active as fallback. Add your own keys in the Keys tab for standalone browser rotation.";
    } else {
      statusEl.className = "meta warn-txt";
      statusEl.textContent = "No browser API keys saved yet — click 'Add Keys in Keys Tab' to unlock AI Coach & Live Voice.";
    }
  }

  document.getElementById("g4RateWrap").classList.toggle("hidden", mode !== "gemini4-live");
  document.getElementById("phonicConfigDetails").classList.toggle("hidden", mode !== "phonic-11");
  const pToken = safeGet(PHONIC_TOKEN_STORE, "").trim();
  const pMinter = safeGet(PHONIC_MINTER_STORE, "").trim();
  const hasPhonic = !!(pToken || pMinter);
  document.getElementById("phonicStatusMsg").textContent = hasPhonic
    ? (pToken ? "✓ Phonic session token ready." : "✓ Phonic token minter URL saved.")
    : "Optional: paste a short-lived ph_session_... token (or minter URL) to unlock Phonic 1.1.";

  const isRapid = !enabled || mode === "rapid-deck";
  const isLite4g = enabled && mode === "lite-4g";
  const isNeural = enabled && (mode === "gemini4-live" || mode === "phonic-11");

  document.getElementById("startDrillBtn").classList.toggle("hidden", !isRapid || blitzActive);
  document.getElementById("blitzRunBtn").classList.toggle("hidden", !isRapid || blitzActive);
  document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);
  document.getElementById("aiAnalyzeBtn").classList.toggle("hidden", !(enabled && hasAnyAi && lastAudioBlob && isRapid && !blitzActive));
  const decScoreBtn = document.getElementById("decisionScoreBtn");
  if (decScoreBtn) decScoreBtn.classList.toggle("hidden", !(lastAudioBlob && isRapid && !blitzActive));
  document.getElementById("blitzAuditBtn").classList.toggle("hidden", !(enabled && hasAnyAi && blitzNotes.length > 0 && isRapid && !blitzActive));
  const decBlitzBtn = document.getElementById("decisionBlitzBtn");
  if (decBlitzBtn) decBlitzBtn.classList.toggle("hidden", !(blitzNotes.length > 0 && isRapid && !blitzActive));

  document.getElementById("lite4gStartBtn").classList.toggle("hidden", !(isLite4g && hasAnyAi && !lite4gActive));
  document.getElementById("lite4gTurnBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
  document.getElementById("lite4gStopBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
  if (!isLite4g) document.getElementById("lite4gFallbackRow").classList.add("hidden");

  const neuralReady = (mode === "gemini4-live" && hasAnyAi) || (mode === "phonic-11" && hasPhonic);
  document.getElementById("liveConnectBtn").classList.toggle("hidden", !(isNeural && neuralReady && !liveWs));
  document.getElementById("livePttBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
  document.getElementById("liveDisconnectBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
}

function renderAudioTracks() {
  const root = document.getElementById("audioTracksRoot");
  const tracks = (DATA.audio && DATA.audio.tracks) || [];
  if (!tracks.length) {
    root.innerHTML = `<div class="card"><div class="meta">No Gemini Audio Overviews generated yet. Run the workflow to build today's MP3 briefings.</div></div>`;
    return;
  }
  root.innerHTML = "";
  tracks.forEach(tr => {
    const card = document.createElement("div");
    card.className = "card";
    const src = resolveAudioTrackUrl(tr, {
      b2BaseUrl: DATA.b2_base_url || "",
      hostname: window.location.hostname,
      resolveSiteUrl,
    });
    const fallbackSrc = resolveAudioFallbackUrl(tr, src, resolveSiteUrl);
    const txLines = (tr.transcript || []).map(l => `<div>${escapeHtml(l)}</div>`).join("");
    card.innerHTML = `
      <div class="title">${escapeHtml(tr.title || tr.label)}</div>
      <div class="meta tabular"><span class="meta-tag accent">${escapeHtml(tr.date)}</span><span class="meta-sep">·</span>${escapeHtml(tr.label)} · ${escapeHtml(tr.tts_model || "gemini-tts")} · ${escapeHtml(tr.size_kb)} KB</div>
      <audio controls preload="none" src="${escapeHtml(src)}"></audio>
      ${txLines ? `<details><summary>Show Dialogue Transcript (${(tr.transcript || []).length} turns)</summary><div class="meta" style="margin-top:6px;">${txLines}</div></details>` : ""}`;
    const audioEl = card.querySelector("audio");
    if (audioEl && fallbackSrc) {
      audioEl.addEventListener("error", () => {
        if (audioEl.dataset.fallbackTried) return;
        audioEl.dataset.fallbackTried = "1";
        audioEl.src = fallbackSrc;
      }, { once: true });
    }
    root.appendChild(card);
  });
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  const cands = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return cands.find(m => MediaRecorder.isTypeSupported(m)) || "";
}

function logPracticeScore(score) {
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Initiation Drill" };
  const logs = getSpeakLogs();
  logs.unshift({ date: todayIso(), topic: sc.title, score, delay: lastStartDelaySec, duration: lastDurationSec });
  saveSpeakLogs(logs);
  renderSpeakingStats();
  document.getElementById("drillTimerLine").textContent = `Logged confidence ${score}/5.`;
}

let audioUIInited = false;
function initAudioAndSpeakingUI() {
  if (audioUIInited) {
    checkServerProjectHealth().then(() => refreshLiveCoachVisibility());
    return;
  }
  audioUIInited = true;

  const initToggle = document.getElementById("initiationToggle");
  initToggle.checked = safeGet(INIT_TOGGLE_STORE, "1") !== "0";
  initToggle.onchange = () => {
    safeSet(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0");
    renderScenario();
  };

  const liveToggle = document.getElementById("liveCoachToggle");
  liveToggle.checked = safeGet(LIVE_TOGGLE_STORE, "0") === "1";
  liveToggle.onchange = refreshLiveCoachVisibility;

  const openKeysBtn = document.getElementById("openKeysFromAudioBtn");
  if (openKeysBtn) {
    openKeysBtn.onclick = () => switchMode("keys");
  }

  const modeSel = document.getElementById("coachModeSelect");
  const savedMode = safeGet(COACH_MODE_STORE, "rapid-deck");
  if ([...modeSel.options].some(o => o.value === savedMode)) modeSel.value = savedMode;
  modeSel.onchange = () => { closeLiveSession(); stopLite4gSession(); refreshLiveCoachVisibility(); };

  const rateSel = document.getElementById("g4SampleRateSelect");
  rateSel.value = safeGet(G4_RATE_STORE, "16000");
  rateSel.onchange = () => safeSet(G4_RATE_STORE, rateSel.value);

  const pTok = document.getElementById("phonicSessionToken");
  const pMin = document.getElementById("phonicMinterUrl");
  pTok.value = safeGet(PHONIC_TOKEN_STORE, "");
  pMin.value = safeGet(PHONIC_MINTER_STORE, "");
  document.getElementById("savePhonicBtn").onclick = () => {
    safeSet(PHONIC_TOKEN_STORE, pTok.value.trim());
    safeSet(PHONIC_MINTER_STORE, pMin.value.trim());
    flashBtn(document.getElementById("savePhonicBtn"), "Saved ✓");
    refreshLiveCoachVisibility();
  };
  document.getElementById("clearPhonicBtn").onclick = () => {
    safeDel(PHONIC_TOKEN_STORE);
    safeDel(PHONIC_MINTER_STORE);
    pTok.value = "";
    pMin.value = "";
    refreshLiveCoachVisibility();
  };

  document.getElementById("speakPromptBtn").onclick = () => {
    const list = DATA.interview_scenarios || [];
    const sc = list[scenarioIdx % Math.max(1, list.length)];
    if (sc) speakLocal(sc.prompt);
  };
  document.getElementById("nextScenarioBtn").onclick = () => {
    scenarioIdx++;
    renderScenario();
    document.getElementById("aiFeedbackBox").classList.add("hidden");
  };
  document.getElementById("toggleHintBtn").onclick = () => {
    document.getElementById("scenarioHintBox").classList.toggle("hidden");
  };
  document.getElementById("copySpeakingTrackBtn").onclick = () => {
    const logs = getSpeakLogs();
    const latest = logs[0] || { topic: "Conversation Initiation", score: 3, delay: 2.0 };
    const txt = `[TRACK | Subject: Interview & Communication | Topic: ${latest.topic || "Initiation"} | Platform: Self-Drill | Error: Delay ${latest.delay ?? "-"}s, Score ${latest.score}/5 | Action: Practice 30s speak-first opener daily]`;
    copyText(txt, document.getElementById("copySpeakingTrackBtn"));
  };

  document.querySelectorAll("#view-audio [data-score]").forEach(btn => {
    btn.onclick = () => logPracticeScore(Number(btn.dataset.score));
  });

  document.getElementById("startDrillBtn").onclick = () => {
    blitzActive = false;
    blitzCount = 0;
    blitzNotes = [];
    startSpeakingDrill();
  };
  document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
  document.getElementById("stopBlitzBtn").onclick = () => { blitzActive = false; stopSpeakingDrill(); };
  document.getElementById("aiAnalyzeBtn").onclick = analyzeSingleClip;
  const decScoreBtn = document.getElementById("decisionScoreBtn");
  if (decScoreBtn) decScoreBtn.onclick = scoreSingleWithDecision1;
  document.getElementById("blitzRunBtn").onclick = startSixQuestionBlitz;
  document.getElementById("blitzAuditBtn").onclick = auditBlitzSession;
  const decBlitzBtn = document.getElementById("decisionBlitzBtn");
  if (decBlitzBtn) decBlitzBtn.onclick = scoreBlitzWithDecision1;

  document.getElementById("lite4gStartBtn").onclick = startLite4gSession;
  document.getElementById("lite4gTurnBtn").onclick = toggleLite4gTurn;
  document.getElementById("lite4gStopBtn").onclick = stopLite4gSession;
  document.getElementById("lite4gSendTextBtn").onclick = () => {
    const inp = document.getElementById("lite4gTextInput");
    const val = inp.value.trim();
    if (val) { inp.value = ""; sendLite4gToGemini(val, null); }
  };

  document.getElementById("liveConnectBtn").onclick = startNeuralLiveSession;
  document.getElementById("livePttBtn").onclick = toggleLivePushToTalk;
  document.getElementById("liveDisconnectBtn").onclick = closeLiveSession;

  renderScenario();
  renderSpeakingStats();
  renderAudioTracks();
  refreshLiveCoachVisibility();
  checkServerProjectHealth().then(() => refreshLiveCoachVisibility());
}

function startSixQuestionBlitz() {
  blitzActive = true;
  blitzCount = 0;
  blitzNotes = [];
  document.getElementById("aiFeedbackBox").classList.add("hidden");
  refreshLiveCoachVisibility();
  startSpeakingDrill();
}

async function startSpeakingDrill() {
  const timerLine = document.getElementById("drillTimerLine");
  const startBtn = document.getElementById("startDrillBtn");
  const stopBtn = document.getElementById("stopDrillBtn");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };

  startBtn.disabled = true;
  timerLine.textContent = blitzActive ? `Blitz Q${blitzCount + 1}/6 — Listen & speak immediately...` : "Asking question aloud (0 ms)...";
  await new Promise(resolve => speakLocal(sc.prompt, resolve));

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recChunks = [];
    const pickedMime = pickSupportedAudioMime();
    mediaRec = pickedMime ? new MediaRecorder(stream, { mimeType: pickedMime }) : new MediaRecorder(stream);
    lastAudioMime = mediaRec.mimeType || pickedMime || "audio/webm";
    mediaRec.ondataavailable = e => { if (e.data.size > 0) recChunks.push(e.data); };
    mediaRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      if (meterRaf) cancelAnimationFrame(meterRaf);
      try { if (audioCtx) audioCtx.close(); } catch {}
      document.getElementById("micMeter").style.width = "0%";
      lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
      lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
      const pb = document.getElementById("userPlayback");
      pb.src = URL.createObjectURL(lastAudioBlob);
      pb.classList.remove("hidden");

      const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s onset` : "no onset";
      timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}).`;
      startBtn.disabled = false;
      stopBtn.classList.add("hidden");

      if (blitzNotes.length < 6 && (blitzActive || blitzCount > 0)) {
        blitzNotes.push({ prompt: sc.prompt, title: sc.title, delay: lastStartDelaySec, duration: lastDurationSec, blob: lastAudioBlob, mime: lastAudioMime });
        blitzCount++;
        if (blitzActive && blitzCount < Math.min(6, list.length)) {
          scenarioIdx++;
          renderScenario();
          setTimeout(() => startSpeakingDrill(), 300);
          return;
        }
        blitzActive = false;
        timerLine.textContent = `Rapid-Fire Blitz ended (${blitzNotes.length} clip(s) ready for audit).`;
      }
      refreshLiveCoachVisibility();
    };

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);

    speechStartMs = Date.now();
    firstVoiceMs = null;
    lastStartDelaySec = null;
    mediaRec.start();
    startBtn.classList.add("hidden");
    document.getElementById("blitzRunBtn").classList.add("hidden");
    stopBtn.classList.remove("hidden");
    document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);

    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
      document.getElementById("micMeter").style.width = Math.min(100, Math.round((peak / 45) * 100)) + "%";
      if (firstVoiceMs === null && peak > 11) {
        firstVoiceMs = Date.now();
        lastStartDelaySec = Number(((firstVoiceMs - speechStartMs) / 1000).toFixed(2));
      }
      const elapsed = ((Date.now() - speechStartMs) / 1000).toFixed(1);
      timerLine.textContent = (blitzActive ? `Q${blitzCount + 1}/6 · ` : "") +
        `Speak ${elapsed}s` + (lastStartDelaySec !== null ? ` · Onset: ${lastStartDelaySec}s` : " · Listening...");
      meterRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    timerLine.textContent = "Microphone error: " + err.message;
    startBtn.disabled = false;
    blitzActive = false;
    refreshLiveCoachVisibility();
  }
}

function stopSpeakingDrill() {
  if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
}

async function blobToBase64(blob) {
  const ab = await blob.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(""));
}

async function resizeImageToBase64(file, maxDim = 1024) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { mime: "image/jpeg", b64: dataUrl.split(",")[1] };
  } catch {
    return { mime: file.type || "image/jpeg", b64: await blobToBase64(file) };
  }
}

async function analyzeSingleClip() {
  if (!lastAudioBlob) return;
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = "Auditing answer clarity & 5s initiation...";
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % list.length];
  const audioB64 = await blobToBase64(lastAudioBlob);
  const cleanMime = String(lastAudioMime || "audio/webm").split(";")[0];

  try {
    const browserKeys = loadBrowserKeyPool();
    let data;
    if (browserKeys.length > 0) {
      const evalPrompt = `Evaluate this SBI PO candidate's spoken answer for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure (O-B-Q/P-R-E-P), (3) One sharper 2-sentence model opener.`;
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: "HIGH",
        contents: [{
          role: "user",
          parts: [
            { text: evalPrompt },
            { inlineData: { mimeType: cleanMime, data: audioB64 } },
          ],
        }],
      });
      data = { feedback: gen.text, model: gen.model, thinkingLevel: gen.thinkingLevel };
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: sc.title,
          prompt: sc.prompt,
          mimeType: lastAudioMime,
          audioB64,
          onsetDelaySec: lastStartDelaySec,
          durationSec: lastDurationSec,
        }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Server returned HTTP ${resp.status}`);
      }
    }
    box.textContent = `${data.feedback}\n\n[${data.model} · ${data.thinkingLevel}]`;
  } catch (err) {
    box.textContent = `Audit failed: ${err?.message || "check keys in Keys tab or network."}`;
  }
}

async function auditBlitzSession() {
  if (!blitzNotes.length) return;
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = `Auditing ${blitzNotes.length} compressed clips (~${Math.round(blitzNotes.reduce((a, b) => a + b.blob.size, 0) / 1024)} KB) for SBI PO Panel Audit...`;

  try {
    const clips = [];
    for (const n of blitzNotes) {
      clips.push({
        title: n.title,
        prompt: n.prompt,
        mimeType: String(n.mime || lastAudioMime).split(";")[0],
        audioB64: await blobToBase64(n.blob),
        onsetDelaySec: n.delay,
        durationSec: n.duration,
      });
    }
    const browserKeys = loadBrowserKeyPool();
    let data;
    if (browserKeys.length > 0) {
      const parts = [
        {
          text:
            "You are an SBI PO Interview Panelist auditing a Rapid-Fire Blitz. For each numbered question + audio clip, score Fluency/Onset, Banking/Logical sharpness, and give 1 sharper 2-sentence model reply:\n" +
            clips.map((n, i) => `Q${i + 1}: ${n.prompt} (Onset: ${n.onsetDelaySec ?? "-"}s, Dur: ${n.durationSec ?? "-"}s)`).join("\n"),
        },
        ...clips.map(c => ({ inlineData: { mimeType: c.mimeType, data: c.audioB64 } })),
      ];
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: "HIGH",
        contents: [{ role: "user", parts }],
      });
      data = { feedback: gen.text, model: gen.model, thinkingLevel: gen.thinkingLevel };
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/blitz-audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clips }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Server returned HTTP ${resp.status}`);
      }
    }
    box.textContent = `${data.feedback}\n\n[${data.model} · ${data.thinkingLevel}]`;
  } catch (err) {
    box.textContent = `Blitz audit failed: ${err?.message || "check keys in Keys tab or network."}`;
  }
}

function renderDecisionRubricCard(box, payload) {
  box.classList.remove("hidden");
  box.classList.add("rubric-mode");
  const dims = Object.values(payload.dimensions || {});
  const dimRows = dims.map(d => {
    const pct = Math.max(0, Math.min(100, Math.round((d.score5 / 5) * 100)));
    const confPct = Math.round((d.confidence || 0) * 100);
    return `
      <div class="rubric-row">
        <div class="rubric-row-top">
          <span>${escapeHtml(d.label)}</span>
          <span class="tabular">${escapeHtml(d.score5.toFixed(2))}/5 · Conf ${confPct}%</span>
        </div>
        <div class="rubric-bar-track"><div class="rubric-bar-fill" style="width:${pct}%"></div></div>
        ${d.topLevelLabel ? `<div class="meta">${escapeHtml(d.topLevelLabel)}</div>` : ""}
      </div>`;
  }).join("");
  const chks = Object.values(payload.checks || {});
  const flagHtml = chks.map(c => {
    const isGood = c.key === "direct_answer_first" ? c.detected : !c.detected;
    const pPct = Math.round((c.probability || 0) * 100);
    return `<span class="meta-tag ${isGood ? "hit" : ""}">${escapeHtml(c.label)}: ${c.detected ? "Yes" : "No"} (${pPct}%)</span>`;
  }).join("");
  box.innerHTML = `
    <div class="rubric-head">
      <div>
        <div class="title">Calibrated Rubric Evaluation (${escapeHtml(payload.model || "gemini-decision-1")})</div>
        <div class="meta tabular">${escapeHtml(payload.title || "Practice Drill")} · Onset: ${payload.onsetDelaySec ?? "-"}s · Dur: ${payload.durationSec ?? "-"}s</div>
      </div>
      <div class="rubric-score-badge">${escapeHtml(Number(payload.overallScore5 || 0).toFixed(2))}/5.0</div>
    </div>
    <div class="rubric-grid">${dimRows}</div>
    <div class="rubric-flags">${flagHtml}</div>
    <div class="btns">
      <button type="button" class="good-btn" id="applyCalibratedScoreBtn">Log Calibrated Score (${escapeHtml(payload.recommendedLogScore)}/5)</button>
    </div>`;
  const applyBtn = document.getElementById("applyCalibratedScoreBtn");
  if (applyBtn) {
    applyBtn.onclick = () => {
      logPracticeScore(payload.recommendedLogScore);
      flashBtn(applyBtn, "Logged ✓");
    };
  }
}

async function scoreSingleWithDecision1() {
  if (!lastAudioBlob) return;
  const box = document.getElementById("aiFeedbackBox");
  const btn = document.getElementById("decisionScoreBtn");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = "Scoring audio against calibrated rubric (gemini-decision-1)...";
  if (btn) btn.disabled = true;
  try {
    const list = DATA.interview_scenarios || [];
    const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };
    const audioB64 = await blobToBase64(lastAudioBlob);
    const resp = await fetch(resolveSiteUrl("api/decisions/score-audio"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: sc.title,
        prompt: sc.prompt,
        mimeType: lastAudioMime,
        audioB64,
        onsetDelaySec: lastStartDelaySec,
        durationSec: lastDurationSec,
        initiationFocus: document.getElementById("initiationToggle").checked,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      box.innerHTML = `<div class="rubric-err">${escapeHtml(data.error || `Server returned HTTP ${resp.status}. Decision-1 requires the Node server with GEMINI_API_KEY configured.`)}</div>`;
      box.classList.add("rubric-mode");
      return;
    }
    renderDecisionRubricCard(box, data);
  } catch (e) {
    box.textContent = `Rubric scoring failed: ${e.message || "Network error"}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function scoreBlitzWithDecision1() {
  if (!blitzNotes.length) return;
  const box = document.getElementById("aiFeedbackBox");
  const btn = document.getElementById("decisionBlitzBtn");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = `Scoring ${blitzNotes.length} Blitz clip(s) on calibrated rubric (gemini-decision-1)...`;
  if (btn) btn.disabled = true;
  try {
    const clips = [];
    for (const n of blitzNotes) {
      clips.push({
        title: n.title,
        prompt: n.prompt,
        mimeType: n.mime || lastAudioMime,
        audioB64: await blobToBase64(n.blob),
        onsetDelaySec: n.delay,
        durationSec: n.duration,
      });
    }
    const resp = await fetch(resolveSiteUrl("api/decisions/score-blitz"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clips,
        initiationFocus: document.getElementById("initiationToggle").checked,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      box.innerHTML = `<div class="rubric-err">${escapeHtml(data.error || `Server returned HTTP ${resp.status}.`)}</div>`;
      box.classList.add("rubric-mode");
      return;
    }
    box.classList.remove("hidden");
    box.classList.add("rubric-mode");
    const rows = (data.clips || []).map(c => `
      <div class="rubric-row">
        <div class="rubric-row-top">
          <span>Q${escapeHtml(c.index)}: ${escapeHtml(c.title)}</span>
          <span class="tabular">${escapeHtml(Number(c.overallScore5 || 0).toFixed(2))}/5</span>
        </div>
        <div class="meta tabular">Onset: ${c.onsetDelaySec ?? "-"}s · Initiation: ${escapeHtml(c.dimensions?.initiation_clarity?.score5?.toFixed?.(1) ?? "-")}/5 · Structure: ${escapeHtml(c.dimensions?.structure_obq_prep?.score5?.toFixed?.(1) ?? "-")}/5 · Sharpness: ${escapeHtml(c.dimensions?.domain_sharpness?.score5?.toFixed?.(1) ?? "-")}/5</div>
      </div>`).join("");
    box.innerHTML = `
      <div class="rubric-head">
        <div>
          <div class="title">Blitz Calibrated Audit (${escapeHtml(data.clipCount)} clips · ${escapeHtml(data.model || "gemini-decision-1")})</div>
          <div class="meta">Probability-weighted average across all recorded clips</div>
        </div>
        <div class="rubric-score-badge">${escapeHtml(Number(data.averageScore5 || 0).toFixed(2))}/5.0</div>
      </div>
      <div class="rubric-grid">${rows}</div>
      <div class="btns">
        <button type="button" class="good-btn" id="applyBlitzScoreBtn">Log Blitz Calibrated Score (${escapeHtml(data.recommendedLogScore)}/5)</button>
      </div>`;
    const applyBtn = document.getElementById("applyBlitzScoreBtn");
    if (applyBtn) {
      applyBtn.onclick = () => {
        logPracticeScore(data.recommendedLogScore);
        flashBtn(applyBtn, "Logged ✓");
      };
    }
  } catch (e) {
    box.textContent = `Blitz rubric scoring failed: ${e.message || "Network error"}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function startLite4gSession() {
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  lite4gActive = true;
  lite4gHistory = [];
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden");
  box.textContent = `Panelist: ${sc.prompt}\n`;
  document.getElementById("lite4gFallbackRow").classList.remove("hidden");
  document.getElementById("drillTimerLine").textContent = "4G Lite Panelist active. Tap Speak Reply.";
  speakLocal(sc.prompt);
  refreshLiveCoachVisibility();
}

function stopLite4gSession() {
  lite4gActive = false;
  try { if (speechRec) speechRec.stop(); } catch {}
  try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch {}
  try { window.speechSynthesis.cancel(); } catch {}
  refreshLiveCoachVisibility();
}

function toggleLite4gTurn() {
  const btn = document.getElementById("lite4gTurnBtn");
  if (btn.dataset.listening === "1") {
    btn.dataset.listening = "0";
    btn.textContent = "Speak Reply (4G Lite)";
    try { if (speechRec) speechRec.stop(); } catch {}
    try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch {}
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    let finalTranscript = "";
    let fellBack = false;
    speechRec = new SpeechRec();
    speechRec.lang = "en-IN";
    speechRec.interimResults = true;
    speechRec.continuous = true;
    btn.dataset.listening = "1";
    btn.textContent = "Send Spoken Reply";
    document.getElementById("drillTimerLine").textContent = "Listening (4G text mode)... tap Send when finished.";
    speechRec.onresult = ev => {
      let txt = "";
      for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " ";
      finalTranscript = txt.trim();
      document.getElementById("drillTimerLine").textContent = "Heard: " + finalTranscript.slice(-90);
    };
    speechRec.onerror = ev => {
      if (fellBack) return;
      fellBack = true;
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      document.getElementById("drillTimerLine").textContent = `STT unavailable (${ev.error}) — recording 16kbps Opus...`;
      recordCompressedOpusForLite4g();
    };
    speechRec.onend = () => {
      if (fellBack) return;
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      if (finalTranscript.trim()) sendLite4gToGemini(finalTranscript.trim(), null);
    };
    try { speechRec.start(); return; } catch {}
  }
  recordCompressedOpusForLite4g();
}

async function recordCompressedOpusForLite4g() {
  const btn = document.getElementById("lite4gTurnBtn");
  if (lite4gTurnRec && lite4gTurnRec.state === "recording") { lite4gTurnRec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const picked = pickSupportedAudioMime();
    lite4gTurnRec = picked
      ? new MediaRecorder(stream, { mimeType: picked, audioBitsPerSecond: 16000 })
      : new MediaRecorder(stream);
    const mime = lite4gTurnRec.mimeType || picked || "audio/webm";
    lite4gTurnRec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
    lite4gTurnRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      sendLite4gToGemini(null, { blob: new Blob(chunks, { type: mime }), mime: mime.split(";")[0] });
    };
    lite4gTurnRec.start();
    btn.dataset.listening = "1";
    btn.textContent = "Send Audio (16kbps)";
    document.getElementById("drillTimerLine").textContent = "Recording 16kbps Opus... tap Send when done.";
  } catch (err) {
    document.getElementById("drillTimerLine").textContent = "Mic blocked: " + err.message + " (use text box below)";
  }
}

async function sendLite4gToGemini(userText, audioObj) {
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  const t0 = performance.now();

  if (userText) {
    box.textContent += `\nYou: ${userText}\nPanelist: `;
    lite4gHistory.push({ role: "user", parts: [{ text: userText }] });
  } else if (audioObj) {
    box.textContent += `\nYou: [Voice ${(audioObj.blob.size / 1024).toFixed(1)}KB]\nPanelist: `;
    const b64 = await blobToBase64(audioObj.blob);
    lite4gHistory.push({
      role: "user",
      parts: [
        { text: "Candidate spoken answer:" },
        { inlineData: { mimeType: audioObj.mime, data: b64 } },
      ],
    });
  }
  lite4gHistory = lite4gHistory.slice(-6);

  try {
    let fullReply = "";
    let firstSpoken = false;
    let sentenceBuf = "";
    let modelUsed = "gemini-3.5-flash-lite";
    const pushReplyChunk = chunk => {
      fullReply += chunk;
      sentenceBuf += chunk;
      box.textContent += chunk;
      const matchSent = sentenceBuf.match(/^([\s\S]*?[.?!])\s+([\s\S]*)$/);
      if (matchSent) {
        if (!firstSpoken) {
          firstSpoken = true;
          document.getElementById("drillTimerLine").textContent = `4G Lite replied (${modelUsed}) in ${Math.round(performance.now() - t0)} ms`;
          speakLocal(matchSent[1], null, true);
        } else {
          speakLocal(matchSent[1], null, false);
        }
        sentenceBuf = matchSent[2];
      }
    };

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const systemInstruction = `You are a sharp SBI PO Rapid-Fire Interviewer. Active topic: ${sc.prompt}. Give 1 brief reaction on clarity/logic + immediately ask 1 crisp rapid-fire follow-up question (MAX 40 words total, plain conversational text).`;
      await streamBrowserGeminiChat({
        keys: browserKeys,
        contents: lite4gHistory,
        systemInstruction,
        requestedLevel: "MINIMAL",
        primaryModel: "gemini-3.5-flash-lite",
        fallbackModels: ["gemini-3.6-flash", DEFAULT_PRIMARY_TEXT_MODEL, "gemini-3.1-flash-lite"],
        onMeta: meta => {
          if (meta.model) modelUsed = meta.model;
        },
        onChunk: pushReplyChunk,
      });
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/lite-4g"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenarioPrompt: sc.prompt,
          history: lite4gHistory,
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";

        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta?.model) {
            modelUsed = obj.meta.model;
            document.getElementById("drillTimerLine").textContent = `4G Lite replied (${modelUsed}) in ${Math.round(performance.now() - t0)} ms`;
          }
          if (obj.chunk) pushReplyChunk(obj.chunk);
        }
      }
    }

    if (sentenceBuf.trim()) speakLocal(sentenceBuf.trim(), null, !firstSpoken);
    if (fullReply.trim()) {
      lite4gHistory.push({ role: "model", parts: [{ text: fullReply.trim() }] });
      box.textContent += "\n";
      return;
    }
    throw new Error("Empty 4G Lite response.");
  } catch (err) {
    if (lite4gHistory.length && lite4gHistory[lite4gHistory.length - 1].role === "user") {
      lite4gHistory.pop();
    }
    box.textContent += `(${err?.message || "4G Lite request failed — check Keys tab or server"})\n`;
  }
}

function ensurePlayCtx(sampleRate) {
  if (!playCtx || playCtx.state === "closed") {
    playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate });
    nextPlayTime = 0;
  }
  if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
  return playCtx;
}

function playPcmChunkStream(b64, sampleRate) {
  try {
    const ctx = ensurePlayCtx(sampleRate);
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const view = new DataView(raw.buffer);
    const samples = Math.floor(raw.byteLength / 2);
    const f32 = new Float32Array(samples);
    for (let i = 0; i < samples; i++) f32[i] = view.getInt16(i * 2, true) / 32768.0;
    const buf = ctx.createBuffer(1, samples, sampleRate);
    buf.copyToChannel(f32, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    if (nextPlayTime < now + 0.04) nextPlayTime = now + 0.06;
    src.start(nextPlayTime);
    nextPlayTime += buf.duration;
    activePlayNodes.push(src);
    src.onended = () => { activePlayNodes = activePlayNodes.filter(n => n !== src); };
  } catch {}
}

function clearPlayQueue() {
  activePlayNodes.forEach(n => { try { n.stop(); } catch {} });
  activePlayNodes = [];
  nextPlayTime = 0;
}

function downsampleFloat32(f32, srcRate, dstRate) {
  if (!srcRate || srcRate === dstRate) return f32;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(f32.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    out[i] = (f32[idx] || 0) + ((f32[Math.min(idx + 1, f32.length - 1)] || 0) - (f32[idx] || 0)) * frac;
  }
  return out;
}

async function resolvePhonicToken() {
  const direct = safeGet(PHONIC_TOKEN_STORE, "").trim();
  if (direct) return direct;
  const minter = safeGet(PHONIC_MINTER_STORE, "").trim();
  if (!minter) return "";
  const resp = await fetch(minter, { method: "POST" });
  const data = await resp.json();
  return data.session_token || data.token || "";
}

async function startNeuralLiveSession() {
  const mode = document.getElementById("coachModeSelect").value;
  const box = document.getElementById("aiFeedbackBox");
  const status = document.getElementById("drillTimerLine");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  const initMode = document.getElementById("initiationToggle").checked;
  const g4Rate = Number(document.getElementById("g4SampleRateSelect").value || 16000);

  box.classList.remove("hidden");
  liveEngine = mode;
  livePttMuted = true;

  try {
    if (mode === "phonic-11") {
      const tok = await resolvePhonicToken();
      if (!tok) { box.textContent = "Missing Phonic session_token (or minter URL)."; return; }
      box.textContent = "Connecting to Phonic 1.1 (pcm_8000, push-to-talk)...";
      const phonicWs = new WebSocket(`wss://api.phonic.ai/v1/sts/ws?session_token=${encodeURIComponent(tok)}`);
      liveWs = phonicWs;
      phonicWs.onopen = async () => {
        try {
          phonicWs.send(JSON.stringify({
            type: "config",
            model: "phonic-1.1",
            input_format: "pcm_8000",
            output_format: "pcm_8000",
            push_to_talk: true,
            system_prompt: `You are an SBI PO Interview panelist & coach. Open briefly with this prompt and evaluate clarity, hesitation, and structure in 1-2 crisp sentences: ${sc.prompt}`,
          }));
          await initMicStreamer(8000);
          box.textContent = "Phonic 1.1 connected. Tap Push-to-Talk to speak.";
          refreshLiveCoachVisibility();
        } catch (micErr) {
          box.textContent = "Microphone error: " + micErr.message;
          closeLiveSession();
        }
      };
      phonicWs.onmessage = async ev => {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
        if (msg.type === "audio_chunk" && msg.audio) { playPcmChunkStream(msg.audio, 8000); if (msg.text) box.textContent += msg.text; }
        else if (msg.type === "user_finished_speaking") status.textContent = "Phonic 1.1 responding...";
        else if (msg.type === "assistant_finished_speaking") { box.textContent += "\n"; status.textContent = "Your turn — tap Push-to-Talk."; }
        else if (msg.type === "interrupted") clearPlayQueue();
      };
      phonicWs.onerror = () => {
        if (liveWs === phonicWs) box.textContent += "\nWebSocket error (check Phonic token).";
      };
      phonicWs.onclose = () => {
        if (liveWs === phonicWs) closeLiveSession();
      };
      return;
    }

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const orderedKeys = getOrderedBrowserKeyEntries(browserKeys);
      let connectedPos = 0;

      const connectBrowserLiveAt = pos => {
        if (pos >= orderedKeys.length) {
          box.textContent = "Unable to connect to Gemini Live Voice with saved browser keys.";
          closeLiveSession();
          return;
        }
        connectedPos = pos;
        const { idx, apiKey } = orderedKeys[pos];
        box.textContent = `Connecting directly to Gemini Live Voice (${g4Rate}Hz · Key #${idx + 1}/${browserKeys.length})...`;
        const ws = new WebSocket(buildBrowserLiveWsUrl(apiKey));
        liveWs = ws;
        liveEngine = "gemini4-live-browser";
        let gotSetupComplete = false;

        ws.onopen = () => {
          ws.send(JSON.stringify({
            setup: {
              model: "models/gemini-4-live",
              generationConfig: {
                responseModalities: ["AUDIO"],
                thinkingConfig: { thinkingLevel: initMode ? "MINIMAL" : "HIGH" },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
                  silenceDurationMs: initMode ? 350 : 600,
                },
              },
              contextWindowCompression: { slidingWindow: {} },
              systemInstruction: {
                parts: [{
                  text: `You are an SBI PO Rapid-Fire Interviewer & coach. Prompt: ${sc.prompt}. Wait for the candidate to speak first, then give sharp 1-2 sentence feedback + rapid follow-up.`,
                }],
              },
            },
          }));
        };

        ws.onmessage = async ev => {
          const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
          if (msg.setupComplete !== undefined) {
            gotSetupComplete = true;
            browserPreferredKeyIndex = idx;
            try {
              await initMicStreamer(g4Rate);
              box.textContent = `Live Voice ready (Browser Key #${idx + 1}). Tap Push-to-Talk to speak.\n`;
              refreshLiveCoachVisibility();
            } catch (micErr) {
              box.textContent = "Microphone error: " + micErr.message;
              closeLiveSession();
            }
            return;
          }
          const scMsg = msg.serverContent;
          if (!scMsg) return;
          if (scMsg.interrupted) clearPlayQueue();
          if (scMsg.inputTranscription?.text) box.textContent += scMsg.inputTranscription.text;
          if (scMsg.outputTranscription?.text) box.textContent += scMsg.outputTranscription.text;
          for (const part of scMsg.modelTurn?.parts || []) {
            if (part.inlineData?.data) playPcmChunkStream(part.inlineData.data, 24000);
            if (part.text && !part.thought) box.textContent += part.text;
          }
          const istat = scMsg.interactionStatus;
          if (istat === "IDLE" || (!istat && scMsg.turnComplete)) {
            if (scMsg.turnComplete) box.textContent += "\n";
            status.textContent = "Your turn — tap Push-to-Talk.";
          } else if (istat && istat !== "IDLE") {
            status.textContent = `Live Voice (${istat})...`;
          }
        };

        ws.onerror = () => {
          if (!gotSetupComplete && connectedPos + 1 < orderedKeys.length) {
            if (liveWs === ws) liveWs = null;
            connectBrowserLiveAt(connectedPos + 1);
          } else if (liveWs === ws) {
            box.textContent += "\nWebSocket error (check browser key or network).";
          }
        };

        ws.onclose = ev => {
          if (!gotSetupComplete && liveWs === ws && connectedPos + 1 < orderedKeys.length) {
            liveWs = null;
            connectBrowserLiveAt(connectedPos + 1);
            return;
          }
          if (!gotSetupComplete && ev?.reason) {
            box.textContent += `\nClosed: ${ev.reason}`;
          }
          if (liveWs === ws) closeLiveSession();
        };
      };

      connectBrowserLiveAt(0);
      return;
    }

    const httpLiveUrl = resolveSiteUrl("api/live");
    const wsLiveUrl = httpLiveUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    box.textContent = `Connecting to Server Live Voice (${g4Rate}Hz, thinking=${initMode ? "MINIMAL" : "HIGH"})...`;
    const ws = new WebSocket(wsLiveUrl);
    liveWs = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: "setup",
        prompt: sc.prompt,
        sampleRate: g4Rate,
        initMode,
      }));
    };

    ws.onmessage = async ev => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
      if (msg.type === "ready") {
        try {
          await initMicStreamer(g4Rate);
          box.textContent = "Live Voice ready (Server Gemini Live). Tap Push-to-Talk to speak.\n";
          refreshLiveCoachVisibility();
        } catch (micErr) {
          box.textContent = "Microphone error: " + micErr.message;
          closeLiveSession();
        }
      } else if (msg.type === "interrupted") {
        clearPlayQueue();
      } else if (msg.type === "inputTranscript" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "outputTranscript" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "audio" && msg.data) {
        playPcmChunkStream(msg.data, 24000);
      } else if (msg.type === "text" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "status") {
        const istat = msg.interactionStatus;
        if (istat === "IDLE" || (!istat && msg.turnComplete)) {
          if (msg.turnComplete) box.textContent += "\n";
          status.textContent = "Your turn — tap Push-to-Talk.";
        } else if (istat && istat !== "IDLE") {
          status.textContent = `Live Voice (${istat})...`;
        }
      } else if (msg.type === "error") {
        box.textContent += `\nLive Voice error: ${msg.error || "Connection error."}`;
      }
    };

    ws.onerror = () => {
      if (liveWs === ws) {
        box.textContent += "\nWebSocket error (check server connection).";
      }
    };
    ws.onclose = () => {
      if (liveWs === ws) closeLiveSession();
    };
  } catch (err) {
    box.textContent = "Connection error: " + err.message;
    closeLiveSession();
  }
}

async function initMicStreamer(targetSampleRate) {
  liveMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  liveStreamCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: targetSampleRate });
  const actualRate = liveStreamCtx.sampleRate || targetSampleRate;
  liveStreamSrc = liveStreamCtx.createMediaStreamSource(liveMicStream);
  liveStreamProc = liveStreamCtx.createScriptProcessor(4096, 1, 1);
  liveStreamSrc.connect(liveStreamProc);
  liveStreamProc.connect(liveStreamCtx.destination);
  liveStreamProc.onaudioprocess = e => {
    if (livePttMuted || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
    const f32 = downsampleFloat32(e.inputBuffer.getChannelData(0), actualRate, targetSampleRate);
    const i16 = new Int16Array(f32.length);
    let peak = 0;
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      peak = Math.max(peak, Math.abs(s));
      i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    document.getElementById("micMeter").style.width = Math.min(100, Math.round(peak * 180)) + "%";
    const u8 = new Uint8Array(i16.buffer);
    const chunks = [];
    for (let i = 0; i < u8.length; i += 4096) {
      chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 4096)));
    }
    const b64 = btoa(chunks.join(""));
    if (liveEngine === "phonic-11") {
      liveWs.send(JSON.stringify({ type: "audio_chunk", audio: b64 }));
    } else if (liveEngine === "gemini4-live-browser") {
      liveWs.send(JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } } }));
    } else {
      liveWs.send(JSON.stringify({ type: "audio", mimeType: `audio/pcm;rate=${targetSampleRate}`, sampleRate: targetSampleRate, data: b64 }));
    }
  };
}

function toggleLivePushToTalk() {
  const btn = document.getElementById("livePttBtn");
  const status = document.getElementById("drillTimerLine");
  if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;
  if (livePttMuted) {
    clearPlayQueue();
    livePttMuted = false;
    btn.textContent = "Done Speaking (Send)";
    status.textContent = "Streaming live audio... tap Done when finished.";
    if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "unmute" }));
  } else {
    livePttMuted = true;
    document.getElementById("micMeter").style.width = "0%";
    btn.textContent = "Push-to-Talk";
    status.textContent = "Waiting for reply...";
    if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "mute" }));
    else if (liveEngine === "gemini4-live-browser") liveWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    else liveWs.send(JSON.stringify({ type: "audioStreamEnd" }));
  }
}

function closeLiveSession() {
  livePttMuted = true;
  clearPlayQueue();
  try { if (liveStreamProc) liveStreamProc.disconnect(); } catch {}
  try { if (liveStreamSrc) liveStreamSrc.disconnect(); } catch {}
  try { if (liveMicStream) liveMicStream.getTracks().forEach(t => t.stop()); } catch {}
  try { if (liveStreamCtx) liveStreamCtx.close(); } catch {}
  liveStreamProc = liveStreamSrc = liveMicStream = liveStreamCtx = null;
  if (liveWs) { try { liveWs.close(); } catch {} liveWs = null; }
  const meter = document.getElementById("micMeter");
  if (meter) meter.style.width = "0%";
  refreshLiveCoachVisibility();
}

// =========================================================================
// Sticky Mix Bar & Listeners
// =========================================================================
function getSelectedUrls() {
  const urls = [];
  DATA.packs.forEach(p => {
    if (!selectedPacks.has(p.name)) return;
    if (p.urls.length > MAX_URLS && p.index_urls && p.index_urls.length) urls.push(...p.index_urls);
    else urls.push(...p.urls);
  });
  selectedExtraUrls.forEach(u => urls.push(u));
  return Array.from(new Set(urls));
}

function updateMixBar() {
  const bar = document.getElementById("mixBar");
  const info = document.getElementById("mixInfo");
  const urls = getSelectedUrls();
  if (!selectedPacks.size && !selectedExtraUrls.size) {
    bar.classList.remove("show");
    return;
  }
  bar.classList.add("show");
  info.className = "bar-info" + (urls.length > MAX_URLS ? " over" : "");
  info.textContent = urls.length > MAX_URLS
    ? `${urls.length} URLs (over ${MAX_URLS}-URL limit)`
    : `${urls.length} / ${MAX_URLS} URLs selected`;
}

document.getElementById("clearMixBtn").onclick = () => {
  selectedPacks.clear();
  selectedExtraUrls.clear();
  renderList();
  if (catalogObj) runHybridSearch(false);
  updateMixBar();
};

document.getElementById("copyMixBtn").onclick = () => {
  const urls = getSelectedUrls();
  if (urls.length) copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, document.getElementById("copyMixBtn"));
};

document.getElementById("searchBox").addEventListener("input", e => {
  activeQuery = e.target.value;
  renderList();
});
document.getElementById("semanticSearchBox").addEventListener("input", e => {
  activeSemQuery = e.target.value;
  renderSemantic();
});
document.getElementById("docSearchBox").addEventListener("input", e => {
  activeDocQuery = e.target.value;
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => runHybridSearch(false), 120);
});
document.getElementById("docSearchBox").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (searchDebounce) {
      clearTimeout(searchDebounce);
      searchDebounce = null;
    }
    runHybridSearch(true);
  }
});
document.getElementById("deepSearchBtn").onclick = () => runHybridSearch(true);
document.getElementById("aiStudioRouteBtn").onclick = runAiStudioRouter;
document.getElementById("photoSearchBtn").onclick = () => document.getElementById("photoSearchInput").click();
document.getElementById("photoSearchInput").onchange = async ev => {
  const f = ev.target.files?.[0];
  if (!f) return;
  const photoObj = await resizeImageToBase64(f, 1024);
  runHybridSearch(true, photoObj);
  ev.target.value = "";
};

renderQuick();
renderExamTabs();
renderTabs();
renderList();
renderSemantic();
renderJourney();
refreshStudioNavBadge();
syncKeysNavBadge();
checkServerProjectHealth().then(() => {
  refreshTutorStatusSummary();
  if (activeMode === "audio") refreshLiveCoachVisibility();
  if (activeMode === "keys") renderKeysTab();
});
