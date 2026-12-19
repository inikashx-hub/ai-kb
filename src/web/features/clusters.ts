import { escapeHtml } from "../../lib/studio-core.mjs";
import { DATA, SAVED_TRACKS_KEY, appState, safeGet } from "../core/state.js";
import { domEl } from "../core/helpers.js";
import { openKbSearchWithQuery, openProjectTutorWithSeed } from "./search.js";

function loadSavedTracks(): any[] {
  try {
    const raw = JSON.parse(safeGet(SAVED_TRACKS_KEY, "[]"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function renderSemantic(): void {
  const root = domEl("semanticRoot");
  const searchBox = domEl("semanticSearchBox") as HTMLInputElement | null;
  if (!root) return;

  if (searchBox && !searchBox.dataset.bound) {
    searchBox.dataset.bound = "1";
    searchBox.addEventListener("input", () => {
      appState.activeSemQuery = searchBox.value || "";
      renderSemantic();
    });
  }

  const q = String(appState.activeSemQuery || searchBox?.value || "").trim().toLowerCase();
  const clusters: any[] = Array.isArray(DATA.semantic_clusters) ? DATA.semantic_clusters : [];
  const filtered = clusters.filter((c: any) => {
    if (!q) return true;
    const hay = `${c.title || c.label || ""} ${c.subject || ""} ${(c.keywords || []).join(" ")} ${(c.topics || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    root.innerHTML = `<div class="card"><div class="meta">No cross-folder semantic clusters found${q ? ` matching "${escapeHtml(q)}"` : ""}.</div></div>`;
    return;
  }

  root.innerHTML = filtered
    .map((c: any, idx: number) => {
      const title = c.title || c.label || c.cluster_id || `Cluster ${idx + 1}`;
      const subj = c.subject_label || c.subject || "Mixed";
      const kws = Array.isArray(c.keywords) ? c.keywords.slice(0, 6).join(", ") : "";
      const members = Array.isArray(c.files) ? c.files.length : Number(c.count || c.members_count || 0);
      return `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${escapeHtml(title)}</div>
              <div class="meta">${escapeHtml(subj)}${members ? ` · ${members} source(s)` : ""}${kws ? ` · ${escapeHtml(kws)}` : ""}</div>
            </div>
            <div class="btns">
              <button type="button" class="batch-btn" data-sem-search="${escapeHtml(title)}">Search Cluster</button>
              <button type="button" class="primary-btn" data-sem-tutor="${escapeHtml(title)}">Ask Tutor</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  root.querySelectorAll("button[data-sem-search]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      openKbSearchWithQuery(btn.dataset.semSearch || "", { runDeep: false });
    });
  });
  root.querySelectorAll("button[data-sem-tutor]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      void openProjectTutorWithSeed(`Synthesize cross-folder exam traps and patterns for cluster: ${btn.dataset.semTutor || ""}`);
    });
  });
}

export function renderJourney(): void {
  const statsEl = domEl("journeyStats");
  const weakEl = domEl("weakTopicsBox");
  const mistakesTbl = domEl("mistakesTable");
  const mocksTbl = domEl("mocksTable");

  const journal = Array.isArray(DATA.journal_records) ? DATA.journal_records : [];
  const savedTracks = loadSavedTracks();
  const allTracks = [...savedTracks, ...journal];
  const mocks = Array.isArray(DATA.mock_records) ? DATA.mock_records : Array.isArray(DATA.mocks) ? DATA.mocks : [];

  const byTopic = new Map<string, { subject: string; topic: string; count: number; lastAction: string }>();
  for (const r of allTracks) {
    const topic = String(r.topic || r.Topic || "General").trim();
    const subject = String(r.subject || r.Subject || "Mixed").trim();
    const key = `${subject}::${topic}`;
    const cur = byTopic.get(key) || { subject, topic, count: 0, lastAction: "" };
    cur.count += 1;
    if (r.action || r.Action) cur.lastAction = String(r.action || r.Action);
    byTopic.set(key, cur);
  }
  const weakRanked = Array.from(byTopic.values()).sort((a, b) => b.count - a.count);

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-card"><div class="stat-label">Tracked Mistakes</div><div class="stat-num tabular">${allTracks.length}</div></div>
      <div class="stat-card"><div class="stat-label">Weak Topics</div><div class="stat-num tabular">${weakRanked.length}</div></div>
      <div class="stat-card"><div class="stat-label">Mocks Logged</div><div class="stat-num tabular">${mocks.length}</div></div>
      <div class="stat-card"><div class="stat-label">Topics Indexed</div><div class="stat-num tabular">${(DATA.topics || []).length}</div></div>
    `;
  }

  if (weakEl) {
    if (!weakRanked.length) {
      weakEl.innerHTML = `<div class="meta">No recurring weak topics logged yet. Mistakes from Quiz, Tutor [TRACK] tags, and Weak Radar will appear here.</div>`;
    } else {
      weakEl.innerHTML = weakRanked
        .slice(0, 8)
        .map(
          w => `
            <div class="row" style="padding:8px 0;border-bottom:1px solid var(--border);">
              <div>
                <strong>${escapeHtml(w.topic)}</strong> <span class="meta-tag warn">${w.count}x</span>
                <div class="meta">${escapeHtml(w.subject)}${w.lastAction ? ` · ${escapeHtml(w.lastAction)}` : ""}</div>
              </div>
              <button type="button" class="primary-btn" data-weak-drill="${escapeHtml(w.topic)}">Drill Topic</button>
            </div>
          `
        )
        .join("");
      weakEl.querySelectorAll("button[data-weak-drill]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          void openProjectTutorWithSeed(`Build a focused remediation drill for my weak topic: ${btn.dataset.weakDrill}`);
        });
      });
    }
  }

  if (mistakesTbl) {
    mistakesTbl.innerHTML = allTracks.length
      ? `<thead><tr><th>Date</th><th>Subject</th><th>Topic</th><th>Error / Trap</th><th>Action</th></tr></thead>
         <tbody>${allTracks
           .slice(0, 25)
           .map(
             (r: any) => `
               <tr>
                 <td class="tabular">${escapeHtml(r.date || r.Date || "—")}</td>
                 <td>${escapeHtml(r.subject || r.Subject || "—")}</td>
                 <td>${escapeHtml(r.topic || r.Topic || "—")}</td>
                 <td>${escapeHtml(r.error || r.Error || "—")}</td>
                 <td>${escapeHtml(r.action || r.Action || "—")}</td>
               </tr>
             `
           )
           .join("")}</tbody>`
      : `<tbody><tr><td class="meta" style="padding:10px;">No tracked mistakes yet.</td></tr></tbody>`;
  }

  if (mocksTbl) {
    mocksTbl.innerHTML = mocks.length
      ? `<thead><tr><th>Date</th><th>Mock / Platform</th><th>Score</th><th>Percentile</th></tr></thead>
         <tbody>${mocks
           .slice(0, 20)
           .map(
             (m: any) => `
               <tr>
                 <td class="tabular">${escapeHtml(m.date || "—")}</td>
                 <td>${escapeHtml(m.title || m.platform || "Mock")}</td>
                 <td class="tabular">${escapeHtml(m.score ?? "—")}</td>
                 <td class="tabular">${escapeHtml(m.percentile ?? "—")}</td>
               </tr>
             `
           )
           .join("")}</tbody>`
      : `<tbody><tr><td class="meta" style="padding:10px;">No mock scorecards logged yet.</td></tr></tbody>`;
  }
}
