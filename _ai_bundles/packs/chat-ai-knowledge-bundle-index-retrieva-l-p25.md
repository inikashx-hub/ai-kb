# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 25/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 25/31]

```python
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
          let hotTicks = 0;

          meterTimer = setInterval(() => {
            analyser.getByteTimeDomainData(dataArr);
            let sum = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const v = (dataArr[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArr.length);
            document.getElementById("micMeter").style.width = Math.min(100, Math.round(rms * 350)) + "%";
            if (speechLatencySec === null && rms > 0.025) {
              hotTicks++;
              if (hotTicks >= 2) {
                speechLatencySec = Number(((Date.now() - recStartedAt) / 1000).toFixed(1));
              }
            } else if (rms <= 0.025) {
              hotTicks = 0;
            }
            const elapsed = Math.round((Date.now() - recStartedAt) / 1000);
            const initMode = document.getElementById("initiationToggle").checked;
            const latStr = speechLatencySec !== null ? `Voice detected at ${speechLatencySec}s` : "Speak now!";
            timerLine.textContent = `GO! Recording ${elapsed}s${initMode ? "/30s target" : ""} • ${latStr}`;
          }, 80);
        }

        mediaRecorder.start(250);
        startBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");
      } catch (err) {
        timerLine.textContent = "Mic error: " + err.message;
      } finally {
        startBtn.disabled = false;
      }
    }

    function stopMicMeter() {
      if (meterTimer) { clearInterval(meterTimer); meterTimer = null; }
      if (meterCtx) { try { meterCtx.close(); } catch (e) {} meterCtx = null; }
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      document.getElementById("micMeter").style.width = "0%";
      document.getElementById("startDrillBtn").classList.remove("hidden");
      document.getElementById("stopDrillBtn").classList.add("hidden");
    }

    function stopLocalRecording() {
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
      } else {
        stopMicMeter();
      }
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || "");
          resolve(res.split(",")[1] || "");
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }

    async function analyzeRecordedWithGemini() {
      const apiKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      if (!apiKey || !recordedBlob) return;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.innerHTML = "Analyzing your spoken initiation with <code>gemini-3.8-flash</code>...";

      const sc = getActiveScenarios()[curScenarioIdx] || {};
      const initMode = document.getElementById("initiationToggle").checked;
      const audioB64 = await blobToBase64(recordedBlob);
      const mimeType = (recordedBlob.type || "audio/webm").split(";")[0];

      const prompt =
        `You are an SBI PO interview & conversation initiation coach.\n` +
        `Scenario: ${sc.prompt || ""}\n` +
        `Mode: ${initMode ? "Conversation Initiation (first 5-30 seconds)" : "Full Interview Answer"}\n` +
        `Measured mic onset delay: ${speechLatencySec !== null ? speechLatencySec + "s" : "unknown"}\n` +
        `Evaluate the user's spoken audio and return JSON with keys:\n` +
        `transcript, opener_score (1-10), confidence_score (1-10), filler_words (array), ` +
        `feedback (concise actionable critique), better_opener (ideal 2-sentence opener), partner_reply (in-character response + follow-up question).`;

      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{
                role: "user",
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: mimeType, data: audioB64 } }
                ]
              }],
              generationConfig: { responseMimeType: "application/json" }
            })
          }
        );
        const raw = await resp.json();
        if (!resp.ok) throw new Error((raw.error && raw.error.message) || resp.statusText);
        const txt = raw.candidates[0].content.parts[0].text;
        const fb = JSON.parse(txt);
        box.innerHTML =
          `<div><b>Opener Score:</b> ${esc(fb.opener_score)}/10 • <b>Confidence:</b> ${esc(fb.confidence_score)}/10</div>` +
          `<div class="meta" style="margin-top:4px;"><b>Transcript:</b> "${esc(fb.transcript)}"</div>` +
          `<div style="margin-top:6px;"><b>Fillers:</b> ${esc((fb.filler_words || []).join(", ") || "None detected")}</div>` +
          `<div style="margin-top:6px;"><b>Coaching:</b> ${esc(fb.feedback)}</div>` +
          `<div style="margin-top:6px;"><b>Stronger Opener:</b> ${esc(fb.better_opener)}</div>` +
          `<div style="margin-top:6px;color:#93c5fd;"><b>Partner Reply:</b> ${esc(fb.partner_reply)}</div>`;

        if (fb.partner_reply && window.speechSynthesis) {
          const u = new SpeechSynthesisUtterance(fb.partner_reply);
          u.rate = 1.02;
          window.speechSynthesis.speak(u);
        }
      } catch (err) {
        box.innerHTML = `<span style="color:#fca5a5;">Coach error: ${esc(err.message)}</span>`;
      }
    }

    /* ===== GEMINI 3.8 LIVE WEBSOCKET ROLEPLAY (Turn-Based clientContent, Browser-Only) ===== */
    function downsampleFloat32ToInt16(floatArr, inRate, outRate) {
      if (inRate === outRate) {
        const out = new Int16Array(floatArr.length);
        for (let i = 0; i < floatArr.length; i++) {
          const s = Math.max(-1, Math.min(1, floatArr[i]));
          out[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return out;
      }
      const ratio = inRate / outRate;
      const newLen = Math.round(floatArr.length / ratio);
      const out = new Int16Array(newLen);
      for (let i = 0; i < newLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = floatArr[idx] || 0;
        const b = floatArr[Math.min(floatArr.length - 1, idx + 1)] || a;
        const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      return out;
    }

    function bytesToBase64(bytes) {
      let bin = "";
      const step = 8192;
      for (let i = 0; i < bytes.length; i += step) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
      }
      return btoa(bin);
    }

    function playPcm24kBase64(b64) {
      if (!liveAudioCtx) return;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const pcm16 = new Int16Array(bytes.buffer);
      const f32 = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) f32[i] = pcm16[i] / 32768.0;
      const buf = liveAudioCtx.createBuffer(1, f32.length, 24000);
      buf.getChannelData(0).set(f32);
      const src = liveAudioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(liveAudioCtx.destination);
      const now = liveAudioCtx.currentTime;
      if (livePlayTime < now) livePlayTime = now;
      src.start(livePlayTime);
      livePlayTime += buf.duration;
    }

    async function connectLiveRoleplay() {
      const apiKey = (localStorage.getItem(LS_KEY_API) || "").trim();
      if (!apiKey) return;
      const model = document.getElementById("liveModelSelect").value || "gemini-3.8-live";
      const sc = getActiveScenarios()[curScenarioIdx] || {};
      const initMode = document.getElementById("initiationToggle").checked;
      const box = document.getElementById("aiFeedbackBox");
      box.classList.remove("hidden");
      box.innerHTML = `Connecting to <code>${esc(model)}</code>...`;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      liveAudioCtx = new AudioCtx();
      await liveAudioCtx.resume();
      liveInputRate = liveAudioCtx.sampleRate || 48000;
      livePlayTime = 0;

      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
      liveWs = new WebSocket(wsUrl);

      liveWs.onopen = () => {
        const sys =
          `You are roleplaying a realistic conversation partner / SBI PO interviewer for: "${sc.prompt || "General conversation"}". ` +
          `${initMode ? "Let the user initiate first! Reply warmly and concisely (2-3 sentences), give brief encouragement if they hesitated, and ask one natural open-ended follow-up so they practice continuing." : "Conduct a crisp SBI PO interview turn."}`;
        liveWs.send(JSON.stringify({
          setup: {
            model: "models/" + model,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: sys }] },
            outputAudioTranscription: {}
          }
        }));
      };

      liveWs.onmessage = async ev => {
        const rawText = ev.data instanceof Blob ? await ev.data.text() : ev.data;
        let msg = {};
        try { msg = JSON.parse(rawText); } catch (e) { return; }
        if (msg.setupComplete) {
          box.innerHTML = `<b>Connected to ${esc(model)}!</b> Tap <b>Record &amp; Send Turn</b> to speak first.`;
          document.getElementById("liveConnectBtn").classList.add("hidden");
          document.getElementById("liveSendTurnBtn").classList.remove("hidden");
          document.getElementById("liveDisconnectBtn").classList.remove("hidden");
          return;
        }
        const scObj = msg.serverContent;
        if (!scObj) return;
        if (scObj.outputTranscription && scObj.outputTranscription.text) {
          box.innerHTML += `<span>${esc(scObj.outputTranscription.text)}</span>`;
        }
        const parts = (scObj.modelTurn && scObj.modelTurn.parts) || [];
        parts.forEach(p => {
          if (p.inlineData && p.inlineData.data) playPcm24kBase64(p.inlineData.data);
        });
        if (scObj.turnComplete) {
          box.innerHTML += "<hr style='border-color:#283454;'>";
        }
      };

      liveWs.onerror = () => {
        box.innerHTML += `<div style="color:#fca5a5;">Live WebSocket error. Check key/model permissions.</div>`;
      };
      liveWs.onclose = () => disconnectLiveRoleplay();
    }

    async function toggleLiveSpeakTurn() {
      const btn = document.getElementById("liveSendTurnBtn");
      const box = document.getElementById("aiFeedbackBox");
      if (!liveTurnRecording) {
        try {
          recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const src = liveAudioCtx.createMediaStreamSource(recStream);
          liveProcessor = liveAudioCtx.createScriptProcessor(4096, 1, 1);
          liveTurnChunks = [];
          liveProcessor.onaudioprocess = e => {
            liveTurnChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
          };
          src.connect(liveProcessor);
          liveProcessor.connect(liveAudioCtx.destination);
          liveTurnRecording = true;
          btn.textContent = "📤 Tap to Send Spoken Turn";
        } catch (err) {
          box.innerHTML += `<div style="color:#fca5a5;">Mic error: ${esc(err.message)}</div>`;
        }
      } else {
        liveTurnRecording = false;
        btn.textContent = "🎙️ Record & Send Turn";
        if (liveProcessor) { try { liveProcessor.disconnect(); } catch (e) {} liveProcessor = null; }
        if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }

        const totalLen = liveTurnChunks.reduce((a, b) => a + b.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        liveTurnChunks.forEach(c => { merged.set(c, offset); offset += c.length; });
        const pcm16 = downsampleFloat32ToInt16(merged, liveInputRate, 16000);
        const b64 = bytesToBase64(new Uint8Array(pcm16.buffer));
        if (liveWs && liveWs.readyState === 1 && b64) {
          box.innerHTML += `<div class="meta"><i>[You spoke ${Math.round(totalLen / liveInputRate)}s]</i></div><div><b>Partner:</b> </div>`;
          liveWs.send(JSON.stringify({
            clientContent: {
              turns: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/pcm;rate=16000", data: b64 } }] }],
              turnComplete: true
            }
          }));
        }
      }
    }

    function disconnectLiveRoleplay() {
      liveTurnRecording = false;
      if (liveProcessor) { try { liveProcessor.disconnect(); } catch (e) {} liveProcessor = null; }
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      if (liveWs) { try { liveWs.close(); } catch (e) {} liveWs = null; }
      if (liveAudioCtx) { try { liveAudioCtx.close(); } catch (e) {} liveAudioCtx = null; }
      document.getElementById("liveSendTurnBtn").classList.add("hidden");
      document.getElementById("liveSendTurnBtn").textContent = "🎙️ Record & Send Turn";
      document.getElementById("liveDisconnectBtn").classList.add("hidden");
      updateCoachModeUI();
    }

    function logPracticeScore(score) {
      const sc = getActiveScenarios()[curScenarioIdx] || { title: "Drill" };
      const initMode = document.getElementById("initiationToggle").checked;
      const logs = getSpeakingLogs();
      logs.unshift({
        ts: new Date().toISOString(),
        mode: initMode ? "initiation" : "interview",
        title: sc.title,
        latency: speechLatencySec,
        duration: lastDurationSec,
        score: score
      });
      saveSpeakingLogs(logs);
      renderSpeakingStatsAndTable();
      document.getElementById("drillTimerLine").textContent = `Logged ${score}/5! Streak updated.`;
    }

    function initAudioAndInterview() {
      const initEl = document.getElementById("initiationToggle");
      const liveEl = document.getElementById("liveCoachToggle");
      initEl.checked = localStorage.getItem(LS_KEY_INIT) !== "0";
      liveEl.checked = localStorage.getItem(LS_KEY_LIVE_ON) === "1";

      initEl.addEventListener("change", () => {
        localStorage.setItem(LS_KEY_INIT, initEl.checked ? "1" : "0");
        curScenarioIdx = 0;
        renderScenario();
      });
      liveEl.addEventListener("change", updateCoachModeUI);

      document.getElementById("saveBrowserKeyBtn").onclick = () => {
        const val = document.getElementById("browserApiKey").value.trim();
        if (val) localStorage.setItem(LS_KEY_API, val);
        document.getElementById("browserApiKey").value = "";
        updateCoachModeUI();
      };
      document.getElementById("clearBrowserKeyBtn").onclick = () => {
        localStorage.removeItem(LS_KEY_API);
        disconnectLiveRoleplay();
        updateCoachModeUI();
      };
      document.getElementById("nextScenarioBtn").onclick = () => {
        curScenarioIdx++;
        renderScenario();
      };
      document.getElementById("toggleHintBtn").onclick = () => {
        document.getElementById("scenarioHintBox").classList.toggle("hidden");
      };
      document.getElementById("startDrillBtn").onclick = beginLocalRecording;
      document.getElementById("stopDrillBtn").onclick = stopLocalRecording;
      document.getElementById("aiAnalyzeBtn").onclick = analyzeRecordedWithGemini;
      document.getElementById("liveConnectBtn").onclick = connectLiveRoleplay;
      document.getElementById("liveSendTurnBtn").onclick = toggleLiveSpeakTurn;
      document.getElementById("liveDisconnectBtn").onclick = disconnectLiveRoleplay;
      document.getElementById("exportTrackBtn").onclick = () => {
        const sc = getActiveScenarios()[curScenarioIdx] || { title: "Initiation Drill" };
        const logs = getSpeakingLogs();
        const latest = logs[0] || { score: 3, latency: speechLatencySec };
        const tag = `[TRACK | Subject: Interview | Topic: ${sc.title} | Platform: Self | Error: ${latest.score <= 2 ? "Time-Trap" : "Fluency-Practice"} | Action: Practice 30s opener daily (start delay ${latest.latency ?? "-"}s, confidence ${latest.score}/5)]`;
        copyText(tag, document.getElementById("exportTrackBtn"), "Copied [TRACK]!");
      };

      renderScenario();
      renderAudioTracks();
      renderSpeakingStatsAndTable();
      updateCoachModeUI();
    }

    document.getElementById("searchBox").addEventListener("input", renderList);
    document.getElementById("semanticSearchBox").addEventListener("input", renderSemanticClusters);
    document.getElementById("docSearchBox").addEventListener("input", renderDocSearch);
    document.getElementById("mixClearBtn").onclick = () => { selected.clear(); updateMixBar(); renderList(); };
    document.getElementById("mixCopyBtn").onclick = () => {
      const urls = [];
      let hasIndex = false;
      DATA.packs.forEach(p => {
        if (selected.has(p.name)) {
          if (p.index_urls && p.index_urls.length > 0) hasIndex = true;
          urls.push(...effectiveUrls(p));
        }
      });
      const suffix = hasIndex ? TOPIC_INDEX_LINE : PROMPT_LINE;
      copyText([...new Set(urls)].join("\n") + "\n" + suffix, document.getElementById("mixCopyBtn"), "Copied!");
    };

    try {
      renderQuick();
      renderTabs();
      renderList();
      renderSemanticClusters();
      renderDocSearch();
      renderJourney();
      initAudioAndInterview();
    } catch (err) {
      document.getElementById("subInfo").textContent = "Render error: " + err.message;
    }
  </script>
</body>
</html>
"""

def build_one_tap_html(data_payload: dict) -> str:
    safe_json = json.dumps(data_payload, ensure_ascii=False).replace("</", "<\\/")
    return HTML_TEMPLATE.replace("__DATA_JSON__", safe_json)

def main():
    scan_dirs = [d for d in (Path("core"), Path("chats"), Path("kb"), Path("distilled")) if d.exists()]
    if not scan_dirs:
        raise SystemExit("Missing 'chats/' or 'core/' directory.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(COLD_DIR, ignore_errors=True)
    shutil.rmtree(TOPICS_DIR, ignore_errors=True)
    shutil.rmtree(PACKS_DIR, ignore_errors=True)
    shutil.rmtree(SEMANTIC_DIR, ignore_errors=True)
    COLD_DIR.mkdir(parents=True, exist_ok=True)
    TOPICS_DIR.mkdir(parents=True, exist_ok=True)
    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    SEMANTIC_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    graph = load_json_safe(GRAPH_PATH, {"clusters": [], "duplicates": [], "neighbors": {}, "docs": {}})
    audio_manifest = load_json_safe(
        AUDIO_MANIFEST_PATH,
        load_json_safe(AUDIO_MANIFEST_TRACKER, {"last_generated_date": "", "tracks": []}),
    )

    git_recent_dates = get_git_recent_dates(RECENT_DAYS)
    hot_core_items = []
    recent_docs = []
    distilled_by_source: dict[str, dict] = {}
    cold_groups: dict[str, list[dict]] = {}
    auto_packs: dict[str, list[dict]] = {}
    pack_meta: dict[str, dict] = {}

    def register_pack_meta(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str):
        if pname not in pack_meta:
            pack_meta[pname] = {
                "subject_slug": subj_slug,
                "subject_label": subj_label,
                "title": title,
                "sort_key": sort_key,
                "files": [],
            }

    def add_pack_item(pname: str, subj_slug: str, subj_label: str, title: str, sort_key: str, item: dict, source_title: str):
        register_pack_meta(pname, subj_slug, subj_label, title, sort_key)
        if source_title and source_title not in pack_meta[pname]["files"]:
            pack_meta[pname]["files"].append(source_title)
        auto_packs.setdefault(pname, []).append(item)

    root_kb_books = [
        p for d in (Path("kb"),) if d.exists()
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    ]
    multi_root_kb_books = len(root_kb_books) > 1

    distilled_to_source = {
        rec.get("distilled_path"): rel_p
        for rel_p, rec in journal.get("chats", {}).items()
        if rec.get("distilled_path")
    }

    for root_dir in scan_dirs:
        for path in sorted(root_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in ALLOWED_EXTS:
                continue

            raw_text = path.read_text(encoding="utf-8", errors="ignore")
            meta, body = parse_frontmatter(raw_text)
            body = clean_chat_wrapper(body)
```
