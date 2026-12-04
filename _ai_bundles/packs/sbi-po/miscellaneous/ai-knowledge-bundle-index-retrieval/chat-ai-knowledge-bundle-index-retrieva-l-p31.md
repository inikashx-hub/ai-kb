# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 31/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 31/40]

```python
            <button class="copy-btn" id="startDrillBtn">▶ 3-2-1 Start Speaking</button>
            <button class="rec-btn hidden" id="stopDrillBtn">⏹ Stop Recording</button>
            <button class="good-btn hidden" id="aiAnalyzeBtn">🤖 Get Gemini 3.8 Feedback</button>
            <button class="idx-btn copy-btn hidden" id="liveConnectBtn">📞 Start Live Roleplay</button>
            <button class="rec-btn hidden" id="liveSendTurnBtn">🎙️ Record &amp; Send Turn</button>
            <button class="hidden" id="liveDisconnectBtn">End Call</button>
          </div>
          <div class="meter-wrap"><div class="meter-fill" id="micMeter"></div></div>
          <div class="meta" id="drillTimerLine">Ready. Tap Start Speaking (or toggle Browser-Only Live AI Coach above).</div>
          <audio id="userPlayback" controls class="hidden"></audio>
        </div>

        <div class="coach-box hidden" id="aiFeedbackBox"></div>

        <!-- Self Rating & Logging -->
        <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
          <div class="meta">Log Confidence (updates streak &amp; avg start delay):</div>
          <div class="parts" style="margin-top:6px;">
            <button class="part-btn" onclick="logPracticeScore(1)">1 (Froze)</button>
            <button class="part-btn" onclick="logPracticeScore(2)">2 (Hesitated)</button>
            <button class="part-btn" onclick="logPracticeScore(3)">3 (Okay)</button>
            <button class="part-btn" onclick="logPracticeScore(4)">4 (Smooth)</button>
            <button class="part-btn good-btn" onclick="logPracticeScore(5)">5 (Confident!)</button>
            <button id="exportTrackBtn">Copy [TRACK] Log for AI Studio</button>
          </div>
        </div>
      </div>

      <!-- Pre-generated Audio Overviews -->
      <div class="section-title">🎧 Daily Gemini Audio Overviews (TTS)</div>
      <div id="audioTracksRoot"></div>

      <!-- Recent Practice History -->
      <div class="section-title">📈 Speaking &amp; Initiation Progress Log</div>
      <div class="card" style="overflow-x:auto;"><table id="speakingLogTable"></table></div>
    </section>
  </div>

  <div class="bar" id="mixBar">
    <div class="bar-info" id="mixInfo"></div>
    <div class="btns">
      <button id="mixClearBtn">Clear</button>
      <button class="copy-btn" id="mixCopyBtn">Copy Mix</button>
    </div>
  </div>

  <script id="kb-data" type="application/json">__DATA_JSON__</script>
  <script>
    const DATA = JSON.parse(document.getElementById('kb-data').textContent);
    const PROMPT_LINE = "Read every URL above via URL context and answer my question with exact FILE citations.";
    const DISCOVERY_LINE = "Read the Master Knowledge Base Index via URL context and output only the matching Semantic Cluster, Topic Index (`llms-*.txt`), or Cold Bundle URLs for my question.";
    const TOPIC_INDEX_LINE = "Read the Topic Index above via URL context and output a single text code block with ONLY the 1 to 8 most relevant Part URLs for my question, followed by:\n" + PROMPT_LINE;
    let activeSubject = "all";
    const selected = new Set();
    let visibleClusters = [];
    let visibleSearchItems = [];

    function esc(s) {
      return String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    }

    function copyText(text, btn, labelAfter) {
      const done = () => {
        if (!btn) return;
        const orig = btn.textContent;
        btn.textContent = labelAfter || "Copied!";
        btn.classList.add("copied", "ok");
        setTimeout(() => { btn.textContent = orig; btn.classList.remove("copied", "ok"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, done) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }

    function effectiveUrls(p) {
      return (p.index_urls && p.index_urls.length > 0) ? p.index_urls : p.urls;
    }

    function updateMixBar() {
      const bar = document.getElementById("mixBar");
      const info = document.getElementById("mixInfo");
      if (selected.size === 0) { bar.classList.remove("show"); return; }
      let totalUrls = 0;
      DATA.packs.forEach(p => { if (selected.has(p.name)) totalUrls += effectiveUrls(p).length; });
      bar.classList.add("show");
      info.textContent = `Selected: ${selected.size} pack(s) • ${totalUrls} / 20 URLs`;
      info.classList.toggle("over", totalUrls > 20);
    }

    document.querySelectorAll(".mode-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.dataset.mode;
        ["packs", "semantic", "search", "journey", "audio"].forEach(m => {
          document.getElementById("view-" + m).classList.toggle("hidden", m !== mode);
        });
      });
    });

    function renderQuick() {
      document.getElementById("subInfo").textContent =
        `${DATA.repo} • ${DATA.packs.length} pack(s) • ${(DATA.semantic_clusters || []).length} semantic clusters • Prelims in ${DATA.journey.prelims_days}d • Built ${DATA.built}`;
      const qb = document.getElementById("quickBar");
      const coreJoined = (DATA.quick.core_urls && DATA.quick.core_urls.length) ? DATA.quick.core_urls.join("\n") : DATA.quick.core;
      const items = [
        { label: "Copy llms.txt (2-Level)", text: DATA.quick.llms + "\n" + DISCOVERY_LINE },
        { label: "Copy llms-semantic.txt", text: DATA.quick.semantic + "\n" + DISCOVERY_LINE },
        { label: "Copy Core + Recent", text: coreJoined + "\n" + DATA.quick.recent + "\n" + PROMPT_LINE },
        { label: "Copy Core Only", text: coreJoined + "\n" + PROMPT_LINE }
      ];
      items.forEach(it => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = it.label;
        b.onclick = () => copyText(it.text, b, "Copied!");
        qb.appendChild(b);
      });
    }

    function renderTabs() {
      const tabs = document.getElementById("subjectTabs");
      tabs.innerHTML = "";
      const counts = {};
      DATA.packs.forEach(p => { counts[p.subject_slug] = (counts[p.subject_slug] || 0) + 1; });
      const all = [{ slug: "all", label: `All (${DATA.packs.length})` }, ...DATA.subjects.map(s => ({
        slug: s.slug,
        label: `${s.label} (${counts[s.slug] || 0})`
      }))];
      all.forEach(s => {
        const b = document.createElement("button");
        b.className = "chip" + (activeSubject === s.slug ? " active" : "");
        b.textContent = s.label;
        b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
        tabs.appendChild(b);
      });
    }

    function renderList() {
      const q = document.getElementById("searchBox").value.trim().toLowerCase();
      const root = document.getElementById("listRoot");
      root.innerHTML = "";

      const filtered = DATA.packs.filter(p => {
        if (activeSubject !== "all" && p.subject_slug !== activeSubject) return false;
        if (!q) return true;
        return (p.title + " " + p.name + " " + p.subject_label + " " + p.summary).toLowerCase().includes(q);
      });

      const groups = new Map();
      filtered.forEach(p => {
        if (!groups.has(p.subject_label)) groups.set(p.subject_label, []);
        groups.get(p.subject_label).push(p);
      });

      if (groups.size === 0) {
        const empty = document.createElement("div");
        empty.className = "card meta";
        const subjObj = DATA.subjects.find(s => s.slug === activeSubject);
        empty.textContent = (activeSubject !== "all" && subjObj && !q)
          ? `No files synced for ${subjObj.label} yet. Create a "${subjObj.label}[KB]" folder in Google AI Studio (Drive) and run flushKbSyncNow.`
          : "No matching packs found.";
        root.appendChild(empty);
        return;
      }

      groups.forEach((packs, subjLabel) => {
        const h = document.createElement("div");
        h.className = "section-title";
        h.textContent = `${subjLabel} (${packs.length})`;
        root.appendChild(h);

        packs.forEach(p => {
          const isLarge = p.index_urls && p.index_urls.length > 0;
          const card = document.createElement("div");
          card.className = "card" + (selected.has(p.name) ? " selected" : "");

          const row = document.createElement("div");
          row.className = "row";

          const left = document.createElement("div");
          const title = document.createElement("div");
          title.className = "title";
          title.textContent = p.title;
          left.appendChild(title);

          const meta = document.createElement("div");
          meta.className = "meta";
          const badge = document.createElement("span");
          badge.className = "badge" + (isLarge ? " idx" : "");
          badge.textContent = isLarge
            ? `${p.urls.length} parts • Topic Index (${p.index_urls.length} URL)`
            : `${p.urls.length} URL${p.urls.length > 1 ? "s" : ""}`;
          meta.appendChild(badge);
          const sumSpan = document.createElement("span");
          sumSpan.textContent = p.summary;
          meta.appendChild(sumSpan);
          left.appendChild(meta);

          const btns = document.createElement("div");
          btns.className = "btns";

          const selBtn = document.createElement("button");
          selBtn.className = "sel-btn" + (selected.has(p.name) ? " on" : "");
          selBtn.textContent = selected.has(p.name) ? "✓" : "+";
          selBtn.onclick = () => {
            if (selected.has(p.name)) selected.delete(p.name); else selected.add(p.name);
            updateMixBar();
            renderList();
          };

          const copyBtn = document.createElement("button");
          copyBtn.className = "copy-btn" + (isLarge ? " idx-btn" : "");
          copyBtn.textContent = isLarge ? "Copy Index" : "Copy";
          copyBtn.onclick = () => {
            const txt = isLarge
              ? (p.index_urls.join("\n") + "\n" + TOPIC_INDEX_LINE)
              : (p.urls.join("\n") + "\n" + PROMPT_LINE);
            copyText(txt, copyBtn, "Copied!");
          };

          btns.appendChild(selBtn);
          btns.appendChild(copyBtn);

          const rels = p.related_urls || [];
          if (!isLarge && rels.length > 0 && p.urls.length + rels.length <= 20) {
            const relBtn = document.createElement("button");
            relBtn.textContent = "+Links";
            relBtn.title = "Copy Pack URLs + Top Inter-URL Semantic Neighbors";
            relBtn.onclick = () => {
              const allU = [...new Set([...p.urls, ...rels.map(r => r.url)])].slice(0, 20);
              copyText(allU.join("\n") + "\n" + PROMPT_LINE, relBtn, "Copied!");
            };
            btns.appendChild(relBtn);
          }

          row.appendChild(left);
          row.appendChild(btns);
          card.appendChild(row);

          if (p.urls.length > 1 || rels.length > 0) {
            const det = document.createElement("details");
            const sum = document.createElement("summary");
            sum.textContent = isLarge
              ? `20-URL batches, parts & ${rels.length} semantic link(s)`
              : `Parts (${p.urls.length}) & ${rels.length} semantic link(s)`;
            det.appendChild(sum);

            if (isLarge) {
              const batchDiv = document.createElement("div");
              batchDiv.className = "parts";
              for (let start = 0; start < p.urls.length; start += 20) {
                const end = Math.min(start + 20, p.urls.length);
                const slice = p.urls.slice(start, end);
                const bb = document.createElement("button");
                bb.className = "batch-btn";
                bb.textContent = `Batch P${start + 1}–P${end}`;
                bb.onclick = () => copyText(slice.join("\n") + "\n" + PROMPT_LINE, bb, "Copied!");
                batchDiv.appendChild(bb);
              }
              det.appendChild(batchDiv);
            }

            if (p.urls.length > 1) {
              const partsDiv = document.createElement("div");
              partsDiv.className = "parts";
              p.urls.forEach((u, idx) => {
                const pb = document.createElement("button");
                pb.className = "part-btn";
                pb.textContent = `P${idx + 1}`;
                pb.onclick = () => copyText(u + "\n" + PROMPT_LINE, pb, "✓");
                partsDiv.appendChild(pb);
              });
              det.appendChild(partsDiv);
            }

            if (rels.length > 0) {
              const ul = document.createElement("ul");
              ul.className = "rel-list";
              rels.forEach(r => {
                const li = document.createElement("li");
                li.innerHTML = `[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (sim=${Number(r.score).toFixed(2)})`;
                ul.appendChild(li);
              });
              det.appendChild(ul);
            }
            card.appendChild(det);
          }

          root.appendChild(card);
        });
      });
    }

    function copySemanticCluster(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      copyText(c.url + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySemanticBundle(idx, btn) {
      const c = visibleClusters[idx];
      if (!c) return;
      const bundle = [...new Set([c.url, ...(c.source_pack_urls || []).slice(0, 5)])].slice(0, 20);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function copySearchBundle(idx, btn) {
      const it = visibleSearchItems[idx];
      if (!it) return;
      const primary = it.pack_url || it.distilled_url || it.raw_url;
      const bundle = [...new Set([primary, ...(it.related || []).map(r => r.url)].filter(Boolean))].slice(0, 8);
      copyText(bundle.join("\n") + "\n" + PROMPT_LINE, btn, "Copied!");
    }

    function renderSemanticClusters() {
      const q = document.getElementById("semanticSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("semanticRoot");
      visibleClusters = (DATA.semantic_clusters || []).filter(c => {
        if (!q) return true;
        return (c.label + " " + c.subjects.join(" ") + " " + c.concepts.join(" ")).toLowerCase().includes(q);
      });
      root.innerHTML = visibleClusters.map((c, idx) => `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${esc(c.label)}</div>
              <div class="meta">${c.size} linked docs • Folders: ${esc(c.subjects.join(", "))}</div>
              <div class="meta">${c.concepts.slice(0, 6).map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>
            </div>
            <div class="btns">
              <button class="copy-btn" onclick="copySemanticCluster(${idx}, this)">Copy Cluster</button>
              <button onclick="copySemanticBundle(${idx}, this)">+Source Packs</button>
            </div>
          </div>
        </div>
      `).join("") || '<div class="card meta">No semantic clusters built yet. Run workflow once to generate.</div>';
    }

    function renderDocSearch() {
      const q = document.getElementById("docSearchBox").value.trim().toLowerCase();
      const root = document.getElementById("docSearchRoot");
      const terms = q ? q.split(/\s+/) : [];
      const scored = (DATA.search_items || []).map(it => {
        const hay = (it.title + " " + it.subject + " " + (it.concepts || []).join(" ") + " " + (it.summary || "")).toLowerCase();
        let score = 0;
        if (!terms.length) score = 1;
        else terms.forEach(t => { if (hay.includes(t)) score += (it.title.toLowerCase().includes(t) ? 3 : 1); });
        return { it, score };
      }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);

      visibleSearchItems = scored.map(x => x.it);
      root.innerHTML = visibleSearchItems.map((it, idx) => {
        const rels = (it.related || []).slice(0, 3).map(r =>
          `<li>[${esc(r.subject)}] <a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a> (${Number(r.score).toFixed(2)})</li>`
        ).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">[${esc(it.subject)}] ${esc(it.title)}</div>
                <div class="meta">${esc(it.date)} • ${(it.concepts || []).slice(0, 5).map(c => `<span class="badge">${esc(c)}</span>`).join("")}</div>
                <div class="meta">${esc((it.summary || "").slice(0, 190))}</div>
                ${rels ? `<ul class="rel-list">${rels}</ul>` : ""}
              </div>
              <div class="btns">
                <button class="copy-btn" onclick="copySearchBundle(${idx}, this)">Copy + Related</button>
              </div>
            </div>
          </div>
        `;
      }).join("") || '<div class="card meta">No matching notes found.</div>';
    }

    function renderJourney() {
      const j = DATA.journey || { prelims_days: 0, mains_days: 0, total_distilled: 0, mistakes: [], mocks: [], top_topics: [] };
      document.getElementById("journeyStats").innerHTML = `
        <div class="card"><div class="meta">SBI PO Prelims (Aug 2027)</div><div class="stat-num" style="color:#60a5fa;">${j.prelims_days}d</div></div>
        <div class="card"><div class="meta">SBI PO Mains (Sep 2027)</div><div class="stat-num" style="color:var(--warn);">${j.mains_days}d</div></div>
        <div class="card"><div class="meta">Distilled Chats</div><div class="stat-num" style="color:var(--ok);">${j.total_distilled}</div></div>
        <div class="card"><div class="meta">Tracked Mistakes</div><div class="stat-num">${j.mistakes.length}</div></div>
      `;
      document.getElementById("weakTopicsBox").innerHTML = j.top_topics.length
        ? j.top_topics.map(([k, v]) => `<span class="badge">${esc(k)} (${v}x)</span>`).join("")
        : '<span class="meta">No [TRACK] items logged yet.</span>';

      document.getElementById("mistakesTable").innerHTML =
        "<tr><th>Date</th><th>Subject / Topic</th><th>Platform</th><th>Error</th><th>Drill</th></tr>" +
        (j.mistakes.slice(0, 40).map(m =>
          `<tr><td>${esc(m.date)}</td><td><b>${esc(m.subject)}</b> / ${esc(m.topic)}</td><td>${esc(m.platform)}</td><td>${esc(m.error)}</td><td>${esc(m.action)}</td></tr>`
        ).join("") || '<tr><td colspan="5" class="meta">None yet.</td></tr>');

      document.getElementById("mocksTable").innerHTML =
        "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>Percentile</th><th>Weakest</th></tr>" +
        (j.mocks.slice(0, 30).map(m =>
          `<tr><td>${esc(m.date)}</td><td>${esc(m.platform)}</td><td>${esc(m.exam)}</td><td>${esc(m.score)}</td><td>${esc(m.percentile)}</td><td>${esc(m.weakest_area)}</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No mock scorecards logged yet.</td></tr>');
    }

    /* ===== AUDIO OVERVIEWS & CONVERSATION INITIATION PRACTICE ===== */
    const LS_KEY_API = "ai_kb_browser_gemini_key";
    const LS_KEY_LOGS = "ai_kb_speaking_logs_v1";
    const LS_KEY_INIT = "ai_kb_initiation_mode_v1";
    const LS_KEY_LIVE_ON = "ai_kb_live_coach_on_v1";

    let curScenarioIdx = 0;
    let mediaRecorder = null;
    let recordedChunks = [];
    let recordedBlob = null;
    let recordedMime = "";
    let recStream = null;
    let meterCtx = null;
    let meterTimer = null;
    let recStartedAt = 0;
    let speechLatencySec = null;
    let lastDurationSec = 0;

    // Live WebSocket state
    let liveWs = null;
    let liveAudioCtx = null;
    let livePlayTime = 0;
    let liveTurnChunks = [];
    let liveProcessor = null;
    let liveTurnRecording = false;
    let liveInputRate = 16000;

    function getSpeakingLogs() {
      try { return JSON.parse(localStorage.getItem(LS_KEY_LOGS) || "[]"); }
      catch (e) { return []; }
    }

    function saveSpeakingLogs(arr) {
      localStorage.setItem(LS_KEY_LOGS, JSON.stringify(arr.slice(0, 200)));
    }

    function computeStreak(logs) {
      const days = new Set(logs.map(l => (l.ts || "").slice(0, 10)).filter(Boolean));
      let streak = 0;
      const d = new Date();
      for (let i = 0; i < 60; i++) {
        const iso = d.toISOString().slice(0, 10);
        if (days.has(iso)) streak++;
        else if (i > 0) break;
        d.setDate(d.getDate() - 1);
      }
      return streak;
    }

    function getActiveScenarios() {
      const all = DATA.interview_scenarios || [];
      const initOnly = document.getElementById("initiationToggle").checked;
      if (!initOnly) return all;
      const filtered = all.filter(s => s.id === "ge-first-speaker" || s.id === "panel-intro" || s.id === "casual-small-talk" || s.id === "unfamiliar-rbi");
      return filtered.length ? filtered : all;
    }

    function renderScenario() {
      const list = getActiveScenarios();
      if (!list.length) return;
      curScenarioIdx = curScenarioIdx % list.length;
      const sc = list[curScenarioIdx];
      const initOnly = document.getElementById("initiationToggle").checked;
      document.getElementById("scenarioTitle").textContent = (initOnly ? "🗣️ Opener Drill: " : "🎯 Interview Q: ") + sc.title;
      document.getElementById("scenarioCat").textContent = sc.category;
      document.getElementById("scenarioPrompt").textContent = sc.prompt;
      document.getElementById("scenarioHintBox").innerHTML =
        `<div><b>Framework:</b> ${esc(sc.framework)}</div>` +
        `<div style="margin-top:6px;"><b>Model Opener:</b> ${esc(sc.sample_opener)}</div>`;
    }

    function renderAudioTracks() {
      const root = document.getElementById("audioTracksRoot");
      const tracks = (DATA.audio_manifest && DATA.audio_manifest.tracks) || [];
      if (!tracks.length) {
        root.innerHTML = '<div class="card meta">No audio overviews generated yet. Run the workflow once with GEMINI_API_KEY set to synthesize today\'s 2-speaker MP3 briefings.</div>';
        return;
      }
      root.innerHTML = tracks.map(tr => {
        const src = tr.pages_path || tr.raw_url;
        const lines = (tr.transcript || []).map(l => `<div>${esc(l)}</div>`).join("");
        return `
          <div class="card">
            <div class="row">
              <div>
                <div class="title">${esc(tr.title || tr.label)}</div>
                <div class="meta">${esc(tr.date)} • ${esc(tr.tts_model || "gemini-3.8-flash-tts")} • ${esc(tr.size_kb || "")} KB</div>
                <div class="meta">${(tr.topics || []).map(t => `<span class="badge">${esc(t)}</span>`).join("")}</div>
              </div>
              <div class="btns">
                <a class="part-btn" style="text-decoration:none;color:#93c5fd;" href="${esc(src)}" target="_blank">Download</a>
              </div>
            </div>
            <audio controls preload="none" src="${esc(src)}"></audio>
            ${lines ? `<details><summary>Show 2-Speaker Transcript</summary><div class="meta" style="margin-top:6px;">${lines}</div></details>` : ""}
          </div>
        `;
      }).join("");
    }

    function renderSpeakingStatsAndTable() {
      const logs = getSpeakingLogs();
      const streak = computeStreak(logs);
      const lats = logs.map(l => l.latency).filter(v => typeof v === "number" && v >= 0);
      const avgLat = lats.length ? (lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1) + "s" : "-";
      const avgConf = logs.length ? (logs.reduce((a, b) => a + (b.score || 3), 0) / logs.length).toFixed(1) + "/5" : "-";
      const initCount = logs.filter(l => l.mode === "initiation").length;

      document.getElementById("speakingStats").innerHTML = `
        <div class="card"><div class="meta">Daily Streak</div><div class="stat-num" style="color:var(--ok);">${streak}d</div></div>
        <div class="card"><div class="meta">Initiation Drills</div><div class="stat-num" style="color:#60a5fa;">${initCount}</div></div>
        <div class="card"><div class="meta">Avg Start Delay</div><div class="stat-num" style="color:var(--warn);">${avgLat}</div></div>
        <div class="card"><div class="meta">Avg Confidence</div><div class="stat-num">${avgConf}</div></div>
      `;

      document.getElementById("speakingLogTable").innerHTML =
        "<tr><th>Date</th><th>Mode</th><th>Scenario</th><th>Start Delay</th><th>Duration</th><th>Conf</th></tr>" +
        (logs.slice(0, 25).map(l =>
          `<tr><td>${esc((l.ts || "").slice(0, 10))}</td><td>${esc(l.mode)}</td><td>${esc(l.title)}</td><td>${l.latency !== null && l.latency !== undefined ? l.latency + "s" : "-"}</td><td>${l.duration || 0}s</td><td>${l.score}/5</td></tr>`
        ).join("") || '<tr><td colspan="6" class="meta">No practice sessions logged yet.</td></tr>');
    }

    function updateCoachModeUI() {
      const liveOn = document.getElementById("liveCoachToggle").checked;
      localStorage.setItem(LS_KEY_LIVE_ON, liveOn ? "1" : "0");
      document.getElementById("liveKeyCard").classList.toggle("hidden", !liveOn);
      const savedKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      document.getElementById("liveConnectBtn").classList.toggle("hidden", !(liveOn && savedKey));
      if (recordedBlob && liveOn && savedKey) {
        document.getElementById("aiAnalyzeBtn").classList.remove("hidden");
      } else {
        document.getElementById("aiAnalyzeBtn").classList.add("hidden");
      }
      document.getElementById("keyStatusMsg").textContent = savedKey
        ? "Key saved locally in browser (ready for Gemini 3.8 Flash scoring & Live voice)."
        : "No key saved. Local timer + playback + TTS audio overviews still work fully offline.";
    }

    function pickRecorderMime() {
      if (typeof MediaRecorder === "undefined") return "";
      const cands = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"];
      for (const c of cands) {
        try { if (MediaRecorder.isTypeSupported(c)) return c; } catch (e) {}
      }
      return "";
    }

    async function beginLocalRecording() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        document.getElementById("drillTimerLine").textContent = "Microphone API unavailable in this browser context.";
        return;
      }
      const startBtn = document.getElementById("startDrillBtn");
      const stopBtn = document.getElementById("stopDrillBtn");
      const timerLine = document.getElementById("drillTimerLine");
      startBtn.disabled = true;

      for (let n = 3; n >= 1; n--) {
        timerLine.textContent = `Speak as soon as beep/GO appears... ${n}`;
        await new Promise(r => setTimeout(r, 750));
      }

      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recordedMime = pickRecorderMime();
        mediaRecorder = recordedMime ? new MediaRecorder(recStream, { mimeType: recordedMime }) : new MediaRecorder(recStream);
        recordedChunks = [];
        recordedBlob = null;
        speechLatencySec = null;
        recStartedAt = Date.now();

        mediaRecorder.ondataavailable = ev => { if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data); };
        mediaRecorder.onstop = () => {
          lastDurationSec = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000));
          const mimeOut = (recordedMime || mediaRecorder.mimeType || "audio/webm").split(";")[0];
          recordedBlob = new Blob(recordedChunks, { type: mimeOut });
          const pb = document.getElementById("userPlayback");
          pb.src = URL.createObjectURL(recordedBlob);
          pb.classList.remove("hidden");
          const latTxt = speechLatencySec !== null ? `Started in ${speechLatencySec}s` : "Low mic level";
          timerLine.textContent = `Recorded ${lastDurationSec}s (${latTxt}). Play back or rate below!`;
          updateCoachModeUI();
          stopMicMeter();
        };

        // Acoustic voice-onset detector via AnalyserNode
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          meterCtx = new AudioCtx();
          const src = meterCtx.createMediaStreamSource(recStream);
          const analyser = meterCtx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const dataArr = new Uint8Array(analyser.fftSize);
```
