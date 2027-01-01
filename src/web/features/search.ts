import {
  CONTRAST_LINE,
  DATA,
  DELTA_PATCH_LINE,
  MAX_URLS,
  RESUME_LINE,
  REVERSE_TUTOR_LINE,
  appState,
  selectedExtraUrls,
  selectedPacks,
} from "../core/state.js";
import {
  copyText,
  domEl,
  ensureSearchBootstrap,
  highlightTermsHtml,
  pluralize,
  refreshAllHorizontalScrollFades,
  resolveSiteUrl,
} from "../core/helpers.js";
import {
  buildAiStudioPromptExport,
  buildStep1AiStudioRouterPrompt,
  evaluateCragRouteGate,
  extractUrlsFromRouterOutput,
  selectBudgetedUrls,
  shouldEscalateToStep1Router,
  tokenizeQuery,
} from "../../research/data/search/index.js";
import { escapeHtml, subjectLabel } from "../../research/studio/studio-core.js";
import { loadBrowserKeyPool } from "./keys.js";
import { callBrowserGeminiGenerate } from "./tutor-chat.js";
import { switchMode } from "./navigation.js";
import { getTutorThreadsState, renderTutorConversation, renderTutorSidebar } from "./tutor-coding.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { loadProjectThreads, saveProjectThreads } from "./tutor-storage.js";
import { updateMixBar } from "./packs.js";
import {
  filterLocalSearchCatalog,
  groupCatalogCandidatesBySubject,
  type LocalSearchCandidate,
} from "./search-catalog.js";

function getItemUrls(item: any): string[] {
  if (Array.isArray(item?.urls) && item.urls.length) {
    return item.urls.filter(Boolean).map(String);
  }
  const single = item?.url || item?.l1_url || item?.raw_url || "";
  return single ? [String(single)] : [];
}

function getItemResumeUrls(item: { resumeUrls?: unknown; resume_urls?: unknown } | null | undefined): string[] {
  if (Array.isArray(item?.resumeUrls) && item.resumeUrls.length) {
    return item.resumeUrls.filter(Boolean).map(String);
  }
  if (Array.isArray(item?.resume_urls) && item.resume_urls.length) {
    return item.resume_urls.filter(Boolean).map(String);
  }
  return [];
}

function isItemInMix(item: any): boolean {
  if (item?.packName) return selectedPacks.has(String(item.packName));
  const urls = getItemUrls(item);
  return urls.length > 0 && urls.every(u => selectedExtraUrls.has(u));
}

function mixButtonLabel(item: any, selected: boolean): string {
  if (item?.packName) return selected ? "In Mix ✓" : "+ Select Pack";
  return selected ? "Selected ✓" : "+ Add to Mix";
}

function renderResultCardHtml(item: any, idx: number, toks: string[], query: string): string {
  const title = item.title || item.heading || item.topicKey || item.docId || `Result ${idx + 1}`;
  const excerpt = item.excerpt || item.preview || item.text || "";
  const subj = item.subjectLabel || subjectLabel(item.subject || "");
  const score = item.score !== undefined && (query || Number(item.score) > 0) ? `Score ${Number(item.score).toFixed(2)}` : "";
  const urls = getItemUrls(item);
  const resumeUrls = getItemResumeUrls(item);
  const canMix = Boolean(item?.packName) || urls.length > 0;
  const inMix = canMix && isItemInMix(item);
  const copyLabel = urls.length > 1 ? `Copy URLs (${urls.length})` : "Copy URL";

  return `
    <div class="card">
      <div class="row">
        <div>
          <div class="title">${highlightTermsHtml(title, toks)}</div>
          <div class="meta">${escapeHtml([subj, item.topicKey || item.topic_key || "", score].filter(Boolean).join(" · "))}</div>
        </div>
        <div class="btns">
          ${resumeUrls.length ? `<button type="button" class="good-btn" data-search-resume="${idx}" title="Copy U-shaped resume URLs + Beat 1 anti-sycophancy prompt">🚀 Resume (${resumeUrls.length})</button>` : ""}
          ${resumeUrls.length ? `<button type="button" class="batch-btn" data-search-delta="${idx}" title="Copy ACE Delta-Patch EDU Playbook rollover prompt">🩹 Delta</button>` : ""}
          ${urls.length ? `<button type="button" class="batch-btn" data-search-contrast="${idx}" title="Copy LECTOR confusion-pair table + 3-question discrimination prompt">⚡ Contrast</button>` : ""}
          ${urls.length ? `<button type="button" class="batch-btn" data-search-teach="${idx}" title="Copy 5-minute Reverse Tutor (protégé effect) drill prompt">🎭 Teach</button>` : ""}
          ${canMix ? `<button type="button" class="batch-btn ${inMix ? "copied" : ""}" data-search-mix="${idx}" aria-pressed="${String(inMix)}">${mixButtonLabel(item, inMix)}</button>` : ""}
          <button type="button" class="primary-btn" data-search-ask="${idx}">Ask Tutor</button>
          ${urls.length ? `<button type="button" class="copy-btn" data-search-copy="${idx}">${copyLabel}</button>` : ""}
        </div>
      </div>
      ${excerpt ? `<div class="meta" style="margin-top:8px;line-height:1.5;">${highlightTermsHtml(String(excerpt).slice(0, 360), toks)}</div>` : ""}
    </div>
  `;
}

function renderSearchSubjectTabs(): void {
  const root = domEl("docSearchSubjTabs");
  if (!root) return;
  const subjects = [
    { slug: "all-study", label: "All Study" },
    ...(Array.isArray(DATA.subjects) ? DATA.subjects : []),
  ];
  root.innerHTML = subjects
    .map(
      s =>
        `<button type="button" class="tab ${appState.activeSearchSubj === s.slug ? "active" : ""}" data-search-subj="${escapeHtml(s.slug)}">${escapeHtml(s.label || subjectLabel(s.slug))}</button>`
    )
    .join("");
  root.querySelectorAll("button[data-search-subj]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      appState.activeSearchSubj = btn.dataset.searchSubj || "all-study";
      appState.activeSearchTopicKey = "";
      renderSearchSubjectTabs();
      renderSearchTopicTabs();
      renderDocSearch();
    });
  });
  refreshAllHorizontalScrollFades(root);
}

function renderSearchTopicTabs(): void {
  const root = domEl("docSearchTopicTabs");
  if (!root) return;
  const subj = appState.activeSearchSubj || "all-study";
  const topics = (DATA.topics || []).filter((t: any) => subj === "all-study" || t.subject === subj);
  if (!topics.length) {
    root.replaceChildren();
    return;
  }
  root.innerHTML = [
    `<button type="button" class="tab ${!appState.activeSearchTopicKey ? "active" : ""}" data-search-topic="">All Topics</button>`,
    ...topics.slice(0, 16).map(
      (t: any) =>
        `<button type="button" class="tab ${appState.activeSearchTopicKey === t.topic_key ? "active" : ""}" data-search-topic="${escapeHtml(t.topic_key)}">${escapeHtml(t.title || t.topic_key)}</button>`
    ),
  ].join("");
  root.querySelectorAll("button[data-search-topic]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      appState.activeSearchTopicKey = btn.dataset.searchTopic || "";
      renderSearchTopicTabs();
      renderDocSearch();
    });
  });
  refreshAllHorizontalScrollFades(root);
}

function bindResultCardEvents(root: HTMLElement, results: any[], query: string): void {
  root.querySelectorAll("button[data-search-mix]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchMix)];
      if (!item) return;
      if (item.packName) {
        const name = String(item.packName);
        if (selectedPacks.has(name)) selectedPacks.delete(name);
        else selectedPacks.add(name);
      } else {
        const urls = getItemUrls(item);
        const allSel = urls.length > 0 && urls.every(u => selectedExtraUrls.has(u));
        for (const u of urls) {
          if (allSel) selectedExtraUrls.delete(u);
          else selectedExtraUrls.add(u);
        }
      }
      const nowSelected = isItemInMix(item);
      btn.classList.toggle("copied", nowSelected);
      btn.setAttribute("aria-pressed", String(nowSelected));
      btn.textContent = mixButtonLabel(item, nowSelected);
      updateMixBar();
    });
  });

  root.querySelectorAll("button[data-search-copy]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchCopy)];
      const urls = getItemUrls(item);
      if (urls.length) void copyText(urls.join("\n"), btn);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-search-resume]").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchResume)];
      const resumeUrls = getItemResumeUrls(item);
      if (resumeUrls.length) void copyText(resumeUrls.join("\n") + "\n\n" + RESUME_LINE, btn);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-search-delta]").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchDelta)];
      const topicTitle = item?.title || item?.packName || item?.topicKey || "Current Topic";
      void copyText(`Topic: ${topicTitle}\n` + DELTA_PATCH_LINE, btn);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-search-contrast]").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchContrast)];
      const urls = getItemUrls(item).slice(0, MAX_URLS);
      if (urls.length) void copyText(urls.join("\n") + "\n\n" + CONTRAST_LINE, btn);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("button[data-search-teach]").forEach(btn => {
    btn.addEventListener("click", () => {
      const item = results[Number(btn.dataset.searchTeach)];
      const urls = getItemUrls(item).slice(0, MAX_URLS);
      if (urls.length) void copyText(urls.join("\n") + "\n\n" + REVERSE_TUTOR_LINE, btn);
    });
  });

  root.querySelectorAll("button[data-search-ask]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const r = results[Number(btn.dataset.searchAsk)];
      if (!r) return;
      void openProjectTutorWithSeed({
        prompt: query
          ? `Explain "${query}" using ${r.title || r.topicKey || "this source"} and check exam traps.`
          : `Drill key concepts and traps from ${r.title || r.topicKey || "this topic"}.`,
        topicScope: r.topicKey || r.topic_key || "",
      });
    });
  });
}

function renderSearchResultsList(
  results: any[],
  query: string,
  modeLabel = "Hybrid",
  opts: { groupBrowse?: boolean } = {}
): void {
  const root = domEl("docSearchRoot");
  const statusEl = domEl("searchStatusLine");
  if (!root) return;
  const toks = tokenizeQuery(query || "")?.allTokens || [];
  if (statusEl) {
    statusEl.textContent = `${modeLabel} · ${results.length} matching source${results.length === 1 ? "" : "s"}${query ? ` for "${query}"` : ""}`;
  }
  if (!results.length) {
    root.innerHTML = `<div class="card"><div class="meta">No matching topics or packs found. Try broader keywords or click Deep Search.</div></div>`;
    updateMixBar();
    return;
  }

  if (opts.groupBrowse) {
    const indexed = results.map((item, idx) => ({ item: item as LocalSearchCandidate, idx }));
    const topics = indexed.filter(x => x.item.kind === "topic");
    const nonTopics = indexed.filter(x => x.item.kind !== "topic");
    const sections: string[] = [];

    if (topics.length) {
      sections.push(`<div class="section-title">Topic Mastery &amp; Resume Bundles (${topics.length})</div>`);
      sections.push(topics.map(({ item, idx }) => renderResultCardHtml(item, idx, toks, query)).join(""));
    }

    if (nonTopics.length) {
      sections.push(`<div class="section-title">Context Packs (${nonTopics.length})</div>`);
      const groups = groupCatalogCandidatesBySubject(nonTopics.map(x => x.item));
      const idxByItem = new Map(nonTopics.map(x => [x.item, x.idx]));
      const openAll = groups.length <= 5;
      sections.push(
        groups
          .map(
            (group, gIdx) => `
              <details class="packs-group-details"${openAll || gIdx === 0 ? " open" : ""}>
                <summary class="packs-group-summary">
                  <span>${escapeHtml(group.label)}</span>
                  <span class="packs-group-summary-meta tabular">${pluralize(group.items.length, "pack")}</span>
                </summary>
                <div class="packs-group-body">
                  ${group.items.map(item => renderResultCardHtml(item, idxByItem.get(item) ?? 0, toks, query)).join("")}
                </div>
              </details>
            `
          )
          .join("")
      );
    }

    root.innerHTML = sections.join("");
  } else {
    root.innerHTML = results.map((item, idx) => renderResultCardHtml(item, idx, toks, query)).join("");
  }

  bindResultCardEvents(root, results, query);
  updateMixBar();
}

async function runServerSearchOrGrep(mode: "search" | "grep"): Promise<void> {
  const box = domEl("docSearchBox") as HTMLInputElement | null;
  const query = String(box?.value || appState.activeDocQuery || "").trim();
  const statusEl = domEl("searchStatusLine");
  if (!query && !appState.activeSearchTopicKey) {
    renderDocSearch();
    return;
  }
  if (statusEl) statusEl.textContent = mode === "grep" ? "Running exact corpus grep..." : "Running 5-Layer MUVERA Deep Search...";
  try {
    const endpoint = mode === "grep" ? "api/project/grep" : "api/project/search";
    const subject = appState.activeSearchSubj !== "all-study" ? appState.activeSearchSubj : "";
    const body =
      mode === "grep"
        ? { pattern: query, topicKey: appState.activeSearchTopicKey || "", subject, maxMatches: 12 }
        : {
            query,
            topicKey: appState.activeSearchTopicKey || "",
            subject,
            topK: 8,
            useVectors: loadBrowserKeyPool().length > 0 || Boolean(appState.serverProjectHealth?.serverAiAvailable),
            includeRadar: true,
          };
    const resp = await fetch(resolveSiteUrl(endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (resp.ok) {
      const data = await resp.json();
      const rows = Array.isArray(data?.results)
        ? data.results
        : Array.isArray(data?.matches)
          ? data.matches.map((m: any) => ({
              title: m.title || m.packName || m.file || "Exact Match",
              excerpt: m.excerpt || m.line || m.snippet || "",
              topicKey: m.topicKey || "",
              subject: m.subject || "",
              url: m.url || "",
            }))
          : [];
      appState.lastSearchCandidates = rows;
      renderSearchResultsList(rows, query, data?.layerLabel || (mode === "grep" ? "Exact Grep" : "MUVERA Search"));
      return;
    }
  } catch {}
  renderDocSearch();
}

export function renderDocSearch(): void {
  renderSearchSubjectTabs();
  renderSearchTopicTabs();
  const box = domEl("docSearchBox") as HTMLInputElement | null;
  const query = String(box?.value ?? appState.activeDocQuery ?? "").trim();
  appState.activeDocQuery = query;
  const toks = tokenizeQuery(query)?.allTokens || [];
  const subj = appState.activeSearchSubj || "all-study";
  const tKey = appState.activeSearchTopicKey || "";

  appState.lastSearchCandidates = filterLocalSearchCatalog({
    data: DATA,
    query,
    subject: subj,
    topicKey: tKey,
    tokens: toks,
    limit: 40,
  });
  const groupBrowse = !query && subj === "all-study" && !tKey;
  renderSearchResultsList(appState.lastSearchCandidates, query, "Local Catalog", { groupBrowse });
}

export function openKbSearchWithQuery(query: any, opts: { subject?: string; topicKey?: string; runDeep?: boolean } = {}): void {
  const q = typeof query === "string" ? query : String(query?.prompt || query?.query || "");
  if (opts.subject) appState.activeSearchSubj = opts.subject;
  if (opts.topicKey !== undefined) appState.activeSearchTopicKey = opts.topicKey;
  appState.activeDocQuery = q;
  switchMode("packs");
  const box = domEl("docSearchBox") as HTMLInputElement | null;
  if (box) {
    box.value = q;
    box.focus();
  }
  if (opts.runDeep) void runServerSearchOrGrep("search");
  else renderDocSearch();
}

export async function openProjectTutorWithSeed(seed: any, _opts: any = {}): Promise<void> {
  const prompt = typeof seed === "string" ? seed : String(seed?.prompt || seed?.seed || "");
  const topicScope = typeof seed === "object" ? String(seed?.topicScope || "") : "";
  switchMode("home");
  if (topicScope) {
    const scopeSel = domEl("tutorTopicScope") as HTMLSelectElement | null;
    if (scopeSel) scopeSel.value = topicScope;
  }
  const box = domEl("tutorInputBox") as HTMLTextAreaElement | null;
  if (box && prompt) {
    box.value = prompt;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  }
  if (typeof seed === "object" && seed?.autoSend && prompt) {
    const { threads, activeId } = getTutorThreadsState();
    const targetId = seed.threadId || activeId || threads[0]?.id || "thread-coordinator";
    if (seed.title) {
      const th = threads.find((t: any) => t.id === targetId);
      if (th && th.role !== "coordinator" && !th.isCoordinator) {
        th.title = String(seed.title).slice(0, 80);
        saveProjectThreads(threads, targetId);
        renderTutorSidebar();
        renderTutorConversation();
      }
    }
    await getFeatureHooks().executeThreadTurn(targetId, { prompt, topicScope });
  }
}

export function initSearchUI(): void {
  const box = domEl("docSearchBox") as HTMLInputElement | null;
  if (box && !box.dataset.bound) {
    box.dataset.bound = "1";
    box.addEventListener("input", () => {
      appState.activeDocQuery = box.value || "";
      if (appState.searchDebounce) clearTimeout(appState.searchDebounce);
      appState.searchDebounce = setTimeout(() => renderDocSearch(), 180);
    });
    box.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void runServerSearchOrGrep("search");
      }
    });
  }
  const deepBtn = domEl("deepSearchBtn");
  if (deepBtn && !deepBtn.dataset.bound) {
    deepBtn.dataset.bound = "1";
    deepBtn.addEventListener("click", () => void runServerSearchOrGrep("search"));
  }
  const grepBtn = domEl("exactGrepBtn");
  if (grepBtn && !grepBtn.dataset.bound) {
    grepBtn.dataset.bound = "1";
    grepBtn.addEventListener("click", () => void runServerSearchOrGrep("grep"));
  }
  const routeBtn = domEl("aiStudioRouteBtn");
  if (routeBtn && !routeBtn.dataset.bound) {
    routeBtn.dataset.bound = "1";
    routeBtn.addEventListener("click", async (e: any) => {
      if (appState.aiStudioRouteInFlight) return;
      const btnEl = e.currentTarget as HTMLElement | null;
      const q = String((domEl("docSearchBox") as HTMLInputElement | null)?.value || appState.activeDocQuery || "").trim();
      const candidates = appState.lastSearchCandidates || [];
      const gate = evaluateCragRouteGate(candidates, q, tokenizeQuery(q)?.allTokens || []);
      const status = domEl("searchStatusLine");
      if (gate.mode === "none") {
        if (status) status.textContent = `CRAG [INCORRECT]: ${gate.reason}`;
        return;
      }

      const sidxRoot = String((DATA as any)?.quick?.sidx_root || "").trim();
      const subj = appState.activeSearchSubj || "all-study";
      const shardUrls = Array.isArray((DATA as any)?.sidx_shards)
        ? (DATA as any).sidx_shards
            .filter((sh: any) => subj !== "all-study" && sh?.subject === subj && sh?.url)
            .map((sh: any) => String(sh.url))
            .slice(0, 1)
        : [];
      const sidxUrls = [sidxRoot, ...shardUrls].filter(Boolean);

      const copyOffline = (prefix: string) => {
        if (gate.mode === "sidx" && sidxUrls.length) {
          const out = buildAiStudioPromptExport({ urls: sidxUrls, mode: "sidx", question: q });
          if (status) status.textContent = `${prefix} ${gate.reason}`;
          void copyText(out, btnEl);
          return;
        }
        const urls = selectBudgetedUrls(candidates, 10);
        const out = buildAiStudioPromptExport({ urls, mode: "smart_bundle", question: q || "Summarize key exam traps" });
        const note = gate.mode === "sidx" ? "sidx catalog unavailable — copied budgeted bundle instead." : gate.reason;
        if (status) status.textContent = `${prefix} ${note}`;
        void copyText(out, btnEl);
      };

      const browserKeys = loadBrowserKeyPool();
      const cascade = shouldEscalateToStep1Router(gate, q, candidates, browserKeys.length > 0);
      if (!cascade.escalate) {
        copyOffline(`CRAG [${gate.state.toUpperCase()}]:`);
        return;
      }

      appState.aiStudioRouteInFlight = true;
      if (status) status.textContent = `Cascade [Flash-Lite]: ${cascade.reason}...`;
      try {
        const routerPayload = buildStep1AiStudioRouterPrompt({
          question: q || "Summarize key exam traps",
          rootCatalogText: "",
          candidateFallback: candidates.slice(0, 12),
          maxUrls: 10,
        });
        const res = await callBrowserGeminiGenerate({
          keys: browserKeys,
          primaryModel: "gemini-3.5-flash-lite",
          requestedLevel: "HIGH",
          contents: [{ role: "user", parts: [{ text: routerPayload.prompt }] }],
          responseSchema: routerPayload.responseSchema,
          timeoutMs: 20000,
        });
        const parsed = JSON.parse(res.text || "{}");
        const idText = Array.isArray(parsed?.ids) ? parsed.ids.map(String).join(" ") : String(res.text || "");
        const pickedUrls = extractUrlsFromRouterOutput(idText, routerPayload.knownUrls, 10);
        if (!pickedUrls.length) {
          throw new Error("Router returned zero valid candidate IDs");
        }
        const branch = parsed?.branch === "B" ? "B" : "A";
        const out = buildAiStudioPromptExport({
          urls: pickedUrls,
          mode: branch === "B" ? "sidx" : "smart_bundle",
          question: q || "Summarize key exam traps",
        });
        if (status) status.textContent = `Router [Flash-Lite Branch ${branch}]: selected ${pickedUrls.length} verified URL(s).`;
        void copyText(out, btnEl);
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : String(err || "unknown error");
        copyOffline(`Router fallback (${msg}) —`);
      } finally {
        appState.aiStudioRouteInFlight = false;
      }
    });
  }
  const photoBtn = domEl("photoSearchBtn");
  const photoInput = domEl("photoSearchInput") as HTMLInputElement | null;
  if (photoBtn && photoInput && !photoBtn.dataset.bound) {
    photoBtn.dataset.bound = "1";
    photoBtn.addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", () => {
      const f = photoInput.files?.[0];
      if (!f) return;
      void ensureSearchBootstrap();
      const status = domEl("searchStatusLine");
      if (status) status.textContent = `Loaded image "${f.name}" — ready for visual search.`;
    });
  }
  renderDocSearch();
}
