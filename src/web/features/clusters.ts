import {
  buildTwinDrillPrompt,
  confidenceRank,
  escapeHtml,
  isTwinDrillSubject,
  normalizeConfidence,
  verifyTwinDrillAnswer,
} from "../../research/studio/studio-core.js";
import { DATA, SAVED_TRACKS_KEY, appState, isTwinDrillCleared, recordTwinDrillPending, safeGet } from "../core/state.js";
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
  const allTracks = [...savedTracks, ...journal].sort((a: any, b: any) => {
    const cr =
      confidenceRank(b?.conf || b?.Conf || b?.confidence || b?.Confidence) -
      confidenceRank(a?.conf || a?.Conf || a?.confidence || a?.Confidence);
    if (cr !== 0) return cr;
    return String(b?.date || b?.Date || "").localeCompare(String(a?.date || a?.Date || ""));
  });
  const mocks = Array.isArray(DATA.mock_records) ? DATA.mock_records : Array.isArray(DATA.mocks) ? DATA.mocks : [];

  const byTopic = new Map<string, { subject: string; topic: string; count: number; highConfCount: number; lastAction: string }>();
  for (const r of allTracks) {
    const topic = String(r.topic || r.Topic || "General").trim();
    const subject = String(r.subject || r.Subject || "Mixed").trim();
    const conf = normalizeConfidence(r.conf || r.Conf || r.confidence || r.Confidence);
    const key = `${subject}::${topic}`;
    const cur = byTopic.get(key) || { subject, topic, count: 0, highConfCount: 0, lastAction: "" };
    cur.count += 1;
    if (conf === "High") cur.highConfCount += 1;
    if (r.action || r.Action) cur.lastAction = String(r.action || r.Action);
    byTopic.set(key, cur);
  }
  const weakRanked = Array.from(byTopic.values()).sort((a, b) => {
    const aHasHc = a.highConfCount > 0 ? 1 : 0;
    const bHasHc = b.highConfCount > 0 ? 1 : 0;
    if (bHasHc !== aHasHc) return bHasHc - aHasHc;
    if (b.highConfCount !== a.highConfCount) return b.highConfCount - a.highConfCount;
    return b.count - a.count;
  });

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
      weakEl.innerHTML =
        weakRanked
          .slice(0, 8)
          .map(w => {
            const canTwin = isTwinDrillSubject(w.subject) || isTwinDrillSubject(w.topic);
            const cleared = canTwin && isTwinDrillCleared(w.subject, w.topic);
            return `
              <div class="row" style="padding:8px 0;border-bottom:1px solid var(--border);gap:8px;flex-wrap:wrap;">
                <div>
                  <strong>${escapeHtml(w.topic)}</strong> <span class="meta-tag warn">${w.count}x</span>${
                    w.highConfCount > 0 ? ` <span class="meta-tag err">⚡ ${w.highConfCount} High-Conf</span>` : ""
                  }${cleared ? ` <span class="meta-tag accent">✓ Twin Cleared</span>` : ""}
                  <div class="meta">${escapeHtml(w.subject)}${w.lastAction ? ` · ${escapeHtml(w.lastAction)}` : ""}</div>
                </div>
                <div class="btns">
                  ${
                    canTwin
                      ? `<button type="button" class="batch-btn" data-twin-subj="${escapeHtml(w.subject)}" data-twin-topic="${escapeHtml(w.topic)}" data-twin-action="${escapeHtml(w.lastAction || "")}">Twin Drill</button>`
                      : ""
                  }
                  <button type="button" class="primary-btn" data-weak-drill="${escapeHtml(w.topic)}">Drill Topic</button>
                </div>
              </div>
            `;
          })
          .join("") +
        `<div class="row" style="padding:10px 0 2px;gap:8px;flex-wrap:wrap;align-items:center;">
          <span class="meta" style="font-weight:600;">Twin Math Check:</span>
          <input type="text" id="twinVerifyExpr" placeholder="e.g. 100 * 1.2 * 0.8" style="flex:1;min-width:140px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--panel-2);color:var(--text);font-size:0.82rem;" />
          <input type="text" id="twinVerifyClaim" placeholder="Answer (e.g. 96)" style="width:120px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--panel-2);color:var(--text);font-size:0.82rem;" />
          <button type="button" class="batch-btn" id="twinVerifyBtn">Verify</button>
          <span class="meta" id="twinVerifyOut"></span>
        </div>`;
      weakEl.querySelectorAll("button[data-twin-topic]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          const subject = String(btn.dataset.twinSubj || "Quant");
          const topic = String(btn.dataset.twinTopic || "");
          const action = String(btn.dataset.twinAction || "");
          recordTwinDrillPending({ subject, topic });
          void openProjectTutorWithSeed({
            prompt: buildTwinDrillPrompt({ subject, topic, action }),
          });
        });
      });
      weakEl.querySelectorAll("button[data-weak-drill]").forEach((btn: any) => {
        btn.addEventListener("click", () => {
          void openProjectTutorWithSeed(`Build a focused remediation drill for my weak topic: ${btn.dataset.weakDrill}`);
        });
      });
      domEl("twinVerifyBtn")?.addEventListener("click", () => {
        const expr = (domEl("twinVerifyExpr") as HTMLInputElement | null)?.value || "";
        const claim = (domEl("twinVerifyClaim") as HTMLInputElement | null)?.value || "";
        const out = domEl("twinVerifyOut");
        if (!out) return;
        const res = verifyTwinDrillAnswer({ expression: expr, claimedAnswer: claim });
        const badge = document.createElement("span");
        if (res.verified) {
          badge.className = "meta-tag accent";
          badge.textContent = `✓ Verified (${res.computed})`;
        } else {
          badge.className = "meta-tag err";
          badge.textContent = `✗ ${res.reason || "Mismatch"}`;
        }
        out.replaceChildren(badge);
      });
    }
  }

  if (mistakesTbl) {
    mistakesTbl.innerHTML = allTracks.length
      ? `<thead><tr><th>Date</th><th>Subject</th><th>Topic</th><th>Conf</th><th>Error / Trap</th><th>Action</th><th>Twin</th></tr></thead>
         <tbody>${allTracks
           .slice(0, 25)
           .map((r: any) => {
             const subj = String(r.subject || r.Subject || "—");
             const topic = String(r.topic || r.Topic || "—");
             const err = String(r.error || r.Error || "—");
             const act = String(r.action || r.Action || "—");
             const conf = normalizeConfidence(r.conf || r.Conf || r.confidence || r.Confidence);
             const confBadge = conf
               ? `<span class="meta-tag ${conf === "High" ? "err" : conf === "Med" ? "warn" : ""}">${conf === "High" ? "⚡ High" : escapeHtml(conf)}</span>`
               : "—";
             const canTwin = isTwinDrillSubject(subj) || isTwinDrillSubject(topic);
             const cleared = canTwin && isTwinDrillCleared(subj, topic);
             const twinCell = canTwin
               ? cleared
                 ? `<span class="meta-tag accent">✓ Cleared</span>`
                 : `<button type="button" class="meta-tag warn" style="cursor:pointer;" data-tbl-twin-subj="${escapeHtml(subj)}" data-tbl-twin-topic="${escapeHtml(topic)}" data-tbl-twin-err="${escapeHtml(err)}" data-tbl-twin-act="${escapeHtml(act)}">Twin</button>`
               : "—";
             return `
               <tr>
                 <td class="tabular" data-label="Date">${escapeHtml(r.date || r.Date || "—")}</td>
                 <td data-label="Subject">${escapeHtml(subj)}</td>
                 <td data-label="Topic">${escapeHtml(topic)}</td>
                 <td data-label="Confidence">${confBadge}</td>
                 <td data-label="Error / Trap">${escapeHtml(err)}</td>
                 <td data-label="Action">${escapeHtml(act)}</td>
                 <td data-label="Twin">${twinCell}</td>
               </tr>
             `;
           })
           .join("")}</tbody>`
      : `<tbody><tr><td class="meta" style="padding:10px;">No tracked mistakes yet.</td></tr></tbody>`;
    mistakesTbl.querySelectorAll("button[data-tbl-twin-topic]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const subject = String(btn.dataset.tblTwinSubj || "Quant");
        const topic = String(btn.dataset.tblTwinTopic || "");
        const error = String(btn.dataset.tblTwinErr || "");
        const action = String(btn.dataset.tblTwinAct || "");
        recordTwinDrillPending({ subject, topic });
        void openProjectTutorWithSeed({
          prompt: buildTwinDrillPrompt({ subject, topic, error, action }),
        });
      });
    });
  }

  if (mocksTbl) {
    mocksTbl.innerHTML = mocks.length
      ? `<thead><tr><th>Date</th><th>Mock / Platform</th><th>Score</th><th>Percentile</th></tr></thead>
         <tbody>${mocks
           .slice(0, 20)
           .map(
             (m: any) => `
               <tr>
                 <td class="tabular" data-label="Date">${escapeHtml(m.date || "—")}</td>
                 <td data-label="Mock / Platform">${escapeHtml(m.title || m.platform || "Mock")}</td>
                 <td class="tabular" data-label="Score">${escapeHtml(m.score ?? "—")}</td>
                 <td class="tabular" data-label="Percentile">${escapeHtml(m.percentile ?? "—")}</td>
               </tr>
             `
           )
           .join("")}</tbody>`
      : `<tbody><tr><td class="meta" style="padding:10px;">No mock scorecards logged yet.</td></tr></tbody>`;
  }
}
