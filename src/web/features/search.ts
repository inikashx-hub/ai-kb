import { DATA, appState } from "../core/state.js";
import { copyText, domEl, ensureSearchBootstrap, highlightTermsHtml, refreshAllHorizontalScrollFades, resolveSiteUrl } from "../core/helpers.js";
import { buildAiStudioPromptExport, tokenizeQuery } from "../../research/data/search/index.js";
import { escapeHtml, subjectLabel } from "../../research/studio/studio-core.js";
import { loadBrowserKeyPool } from "./keys.js";
import { switchMode } from "./navigation.js";
import { getTutorThreadsState, renderTutorConversation, renderTutorSidebar } from "./tutor-coding.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { loadProjectThreads, saveProjectThreads } from "./tutor-storage.js";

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

function renderSearchResultsList(results: any[], query: string, modeLabel = "Hybrid"): void {
  const root = domEl("docSearchRoot");
  const statusEl = domEl("searchStatusLine");
  if (!root) return;
  const toks = tokenizeQuery(query || "")?.allTokens || [];
  if (statusEl) {
    statusEl.textContent = `${modeLabel} · ${results.length} matching source${results.length === 1 ? "" : "s"}${query ? ` for "${query}"` : ""}`;
  }
  if (!results.length) {
    root.innerHTML = `<div class="card"><div class="meta">No matching study items found. Try broader keywords or click Deep Search.</div></div>`;
    return;
  }
  root.innerHTML = results
    .map((item: any, idx: number) => {
      const title = item.title || item.heading || item.topicKey || item.docId || `Result ${idx + 1}`;
      const excerpt = item.excerpt || item.preview || item.text || "";
      const subj = item.subjectLabel || subjectLabel(item.subject || "");
      const score = item.score !== undefined ? `Score ${Number(item.score).toFixed(2)}` : "";
      const url = item.url || item.l1_url || item.raw_url || "";
      return `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${highlightTermsHtml(title, toks)}</div>
              <div class="meta">${escapeHtml([subj, item.topicKey || item.topic_key || "", score].filter(Boolean).join(" · "))}</div>
            </div>
            <div class="btns">
              <button type="button" class="primary-btn" data-search-ask="${idx}">Ask Tutor</button>
              ${url ? `<button type="button" class="batch-btn" data-search-copy="${escapeHtml(url)}">Copy URL</button>` : ""}
            </div>
          </div>
          ${excerpt ? `<div class="meta" style="margin-top:8px;line-height:1.5;">${highlightTermsHtml(String(excerpt).slice(0, 360), toks)}</div>` : ""}
        </div>
      `;
    })
    .join("");

  root.querySelectorAll("button[data-search-copy]").forEach((btn: any) => {
    btn.addEventListener("click", () => void copyText(btn.dataset.searchCopy || "", btn));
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
  const qLower = query.toLowerCase();
  const toks = tokenizeQuery(query)?.allTokens || [];
  const subj = appState.activeSearchSubj || "all-study";
  const tKey = appState.activeSearchTopicKey || "";

  const candidates: any[] = [];
  for (const t of DATA.topics || []) {
    if (subj !== "all-study" && t.subject !== subj) continue;
    if (tKey && t.topic_key !== tKey) continue;
    const text = `${t.title || ""} ${t.subject_label || ""} ${t.topic_key || ""}`.toLowerCase();
    const hits = toks.reduce((acc: number, tok: string) => acc + (text.includes(tok) ? 1 : 0), 0);
    if (!qLower || hits > 0 || text.includes(qLower)) {
      candidates.push({
        title: t.title || t.topic_key,
        subject: t.subject,
        subjectLabel: t.subject_label,
        topicKey: t.topic_key,
        url: t.l1_url || t.resume_urls?.[0] || "",
        excerpt: `Sessions: ${t.sessions_count || 1} · Parts: ${t.parts_count || 1} · ${t.subject_label || subjectLabel(t.subject || "")} · ~${t.est_tokens_k || 5}k tok`,
        score: hits + (text.includes(qLower) ? 2 : 0),
      });
    }
  }
  for (const d of DATA.mastery_docs || []) {
    const text = `${d.title || ""} ${d.content || d.md || ""}`.toLowerCase();
    const hits = toks.reduce((acc: number, tok: string) => acc + (text.includes(tok) ? 1 : 0), 0);
    if (!qLower || hits > 0) {
      candidates.push({
        title: d.title || d.topic_key || "Mastery Note",
        subject: d.subject || "",
        topicKey: d.topic_key || "",
        excerpt: String(d.content || d.md || "").slice(0, 260),
        score: hits,
      });
    }
  }
  candidates.sort((a, b) => (b.score || 0) - (a.score || 0));
  appState.lastSearchCandidates = candidates.slice(0, 24);
  renderSearchResultsList(appState.lastSearchCandidates, query, "Local Catalog");
}

export function openKbSearchWithQuery(query: any, opts: { subject?: string; topicKey?: string; runDeep?: boolean } = {}): void {
  const q = typeof query === "string" ? query : String(query?.prompt || query?.query || "");
  if (opts.subject) appState.activeSearchSubj = opts.subject;
  if (opts.topicKey !== undefined) appState.activeSearchTopicKey = opts.topicKey;
  appState.activeDocQuery = q;
  switchMode("search");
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
  domEl("deepSearchBtn")?.addEventListener("click", () => void runServerSearchOrGrep("search"));
  domEl("exactGrepBtn")?.addEventListener("click", () => void runServerSearchOrGrep("grep"));
  domEl("aiStudioRouteBtn")?.addEventListener("click", (e: any) => {
    const q = String((domEl("docSearchBox") as HTMLInputElement | null)?.value || appState.activeDocQuery || "").trim();
    const urls = (appState.lastSearchCandidates || []).map((c: any) => c.url).filter(Boolean).slice(0, 10);
    const out = buildAiStudioPromptExport({ urls, question: q || "Summarize key exam traps" });
    void copyText(out, e.currentTarget);
  });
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
