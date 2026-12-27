import {
  DATA,
  MAX_URLS,
  appState,
  selectedExtraUrls,
  selectedPacks,
} from "../core/state.js";
import { copyText, domEl, pluralize, refreshAllHorizontalScrollFades } from "../core/helpers.js";
import { escapeHtml, subjectLabel } from "../../research/studio/studio-core.js";
import { switchMode } from "./navigation.js";
import { loadMixIntoPlayground } from "./playground.js";

function renderPackCardHtml(p: any): string {
  const isSel = selectedPacks.has(p.name);
  const count = Array.isArray(p.urls) ? p.urls.length : 0;
  return `
    <div class="card">
      <div class="row">
        <div>
          <div class="title">${escapeHtml(p.title || p.name)}</div>
          <div class="meta">${escapeHtml(p.subject_label || subjectLabel(p.subject || ""))} · ${escapeHtml(p.kind || "pack")} · ${pluralize(count, "part URL", "part URLs")}</div>
        </div>
        <div class="btns">
          <button type="button" class="batch-btn ${isSel ? "copied" : ""}" data-pack-toggle="${escapeHtml(p.name)}" aria-pressed="${String(isSel)}">${isSel ? "In Mix ✓" : "+ Select Pack"}</button>
          <button type="button" class="copy-btn" data-pack-copy="${escapeHtml(p.name)}">Copy URLs</button>
        </div>
      </div>
    </div>
  `;
}

export function getSelectedUrls(): string[] {
  const urls: string[] = [];
  for (const name of selectedPacks) {
    const p = (DATA.packs || []).find((pack: any) => pack.name === name);
    if (p && Array.isArray(p.urls)) urls.push(...p.urls);
  }
  for (const u of selectedExtraUrls) {
    urls.push(u);
  }
  return Array.from(new Set(urls)).slice(0, MAX_URLS);
}

export function updateMixBar(): void {
  const bar = domEl("mixBar");
  const info = domEl("mixInfo");
  if (!bar || !info) return;
  const urls = getSelectedUrls();
  if (selectedPacks.size > 0 || selectedExtraUrls.size > 0) {
    bar.classList.add("show");
    info.textContent = `${urls.length} / ${MAX_URLS} URLs selected (${selectedPacks.size} pack${selectedPacks.size === 1 ? "" : "s"})`;
  } else {
    bar.classList.remove("show");
    info.textContent = "0 URLs selected";
  }
}

export function renderSubjectTabs(): void {
  const root = domEl("subjectTabs");
  if (!root) return;
  const subjects: Array<{ slug: string; label: string }> = [
    { slug: "all", label: "All Subjects" },
    ...(Array.isArray(DATA.subjects) ? DATA.subjects : []),
  ];
  root.innerHTML = subjects
    .map(
      s =>
        `<button type="button" class="tab ${appState.activeSubject === s.slug ? "active" : ""}" data-pack-subj="${escapeHtml(s.slug)}">${escapeHtml(s.label || subjectLabel(s.slug))}</button>`
    )
    .join("");
  root.querySelectorAll("button[data-pack-subj]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      appState.activeSubject = btn.dataset.packSubj || "all";
      renderSubjectTabs();
      renderPacksList();
    });
  });
  refreshAllHorizontalScrollFades(root.parentElement || root);
}

export function renderPacksList(): void {
  const root = domEl("listRoot");
  if (!root) return;
  const query = String(appState.activeQuery || "").trim().toLowerCase();
  const subj = String(appState.activeSubject || "all");
  const topics = (DATA.topics || []).filter((t: any) => {
    if (subj !== "all" && t.subject !== subj) return false;
    if (!query) return true;
    const hay = `${t.title || ""} ${t.subject_label || ""} ${t.topic_key || ""}`.toLowerCase();
    return hay.includes(query);
  });
  const packs = (DATA.packs || []).filter((p: any) => {
    if (subj !== "all" && p.subject !== subj && p.source_subject !== subj) return false;
    if (!query) return true;
    const hay = `${p.title || ""} ${p.name || ""} ${p.subject || ""} ${p.source_subject || ""} ${p.subject_label || ""}`.toLowerCase();
    return hay.includes(query);
  });

  const sections: string[] = [];
  if (topics.length) {
    sections.push(`<div class="section-title">Topic Mastery &amp; Resume Bundles (${topics.length})</div>`);
    sections.push(
      topics
        .map((t: any) => {
          const urls = Array.isArray(t.resume_urls) && t.resume_urls.length ? t.resume_urls : [t.l1_url].filter(Boolean);
          const allSelected = urls.length > 0 && urls.every((u: string) => selectedExtraUrls.has(u));
          return `
            <div class="card">
              <div class="row">
                <div>
                  <div class="title">${escapeHtml(t.title || t.topic_key)}</div>
                  <div class="meta">${escapeHtml(t.subject_label || subjectLabel(t.subject || ""))} · ${pluralize(t.sessions_count || 1, "session")} · ~${t.est_tokens_k || 5}k tok</div>
                </div>
                <div class="btns">
                  <button type="button" class="batch-btn ${allSelected ? "copied" : ""}" data-topic-toggle="${escapeHtml(t.topic_key)}" aria-pressed="${String(allSelected)}">${allSelected ? "Selected ✓" : "+ Add to Mix"}</button>
                  <button type="button" class="copy-btn" data-topic-copy="${escapeHtml(t.topic_key)}">Copy Resume URLs</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("")
    );
  }

  if (packs.length) {
    sections.push(`<div class="section-title">Context Packs (${packs.length})</div>`);
    if (subj === "all" && !query) {
      const grouped = new Map<string, any[]>();
      for (const p of packs) {
        const label = String(p.subject_label || subjectLabel(p.subject || "") || "General");
        const arr = grouped.get(label) || [];
        arr.push(p);
        grouped.set(label, arr);
      }
      const groupEntries = Array.from(grouped.entries());
      sections.push(
        groupEntries
          .map(
            ([label, items], idx) => `
              <details class="packs-group-details"${idx === 0 ? " open" : ""}>
                <summary class="packs-group-summary">
                  <span>${escapeHtml(label)}</span>
                  <span class="packs-group-summary-meta tabular">${pluralize(items.length, "pack")}</span>
                </summary>
                <div class="packs-group-body">
                  ${items.map(renderPackCardHtml).join("")}
                </div>
              </details>
            `
          )
          .join("")
      );
    } else {
      sections.push(packs.map(renderPackCardHtml).join(""));
    }
  }

  root.innerHTML = sections.length
    ? sections.join("")
    : `<div class="card"><div class="meta">No topics or packs match your current filter.</div></div>`;

  root.querySelectorAll("button[data-topic-toggle]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const t = (DATA.topics || []).find((x: any) => x.topic_key === btn.dataset.topicToggle);
      if (!t) return;
      const urls = Array.isArray(t.resume_urls) && t.resume_urls.length ? t.resume_urls : [t.l1_url].filter(Boolean);
      const allSel = urls.every((u: string) => selectedExtraUrls.has(u));
      for (const u of urls) {
        if (allSel) selectedExtraUrls.delete(u);
        else selectedExtraUrls.add(u);
      }
      updateMixBar();
      renderPacksList();
    });
  });

  root.querySelectorAll("button[data-topic-copy]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const t = (DATA.topics || []).find((x: any) => x.topic_key === btn.dataset.topicCopy);
      if (!t) return;
      const urls = Array.isArray(t.resume_urls) && t.resume_urls.length ? t.resume_urls : [t.l1_url].filter(Boolean);
      void copyText(urls.join("\n"), btn);
    });
  });

  root.querySelectorAll("button[data-pack-toggle]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const name = btn.dataset.packToggle;
      if (!name) return;
      if (selectedPacks.has(name)) selectedPacks.delete(name);
      else selectedPacks.add(name);
      updateMixBar();
      renderPacksList();
    });
  });

  root.querySelectorAll("button[data-pack-copy]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const p = (DATA.packs || []).find((x: any) => x.name === btn.dataset.packCopy);
      if (!p) return;
      void copyText((p.urls || []).join("\n"), btn);
    });
  });

  updateMixBar();
}

export function initPacksUI(): void {
  const box = domEl("searchBox") as HTMLInputElement | null;
  if (box && !box.dataset.bound) {
    box.dataset.bound = "1";
    box.addEventListener("input", () => {
      appState.activeQuery = box.value || "";
      renderPacksList();
    });
  }
  const clearBtn = domEl("clearMixBtn");
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "1";
    clearBtn.addEventListener("click", () => {
      selectedPacks.clear();
      selectedExtraUrls.clear();
      updateMixBar();
      renderPacksList();
    });
  }
  const copyBtn = domEl("copyMixBtn");
  if (copyBtn && !copyBtn.dataset.bound) {
    copyBtn.dataset.bound = "1";
    copyBtn.addEventListener("click", () => {
      const urls = getSelectedUrls();
      if (urls.length) void copyText(urls.join("\n"), copyBtn);
    });
  }
  const pgBtn = domEl("openMixPlaygroundBtn");
  if (pgBtn && !pgBtn.dataset.bound) {
    pgBtn.dataset.bound = "1";
    pgBtn.addEventListener("click", () => {
      switchMode("playground");
      loadMixIntoPlayground();
    });
  }
  renderSubjectTabs();
  renderPacksList();
}
