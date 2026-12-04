# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 32/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 32/40]

```python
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
            parts = path.parts

            if root_dir.name == "distilled":
                m_src = re.search(r"<!--\s*source-path:\s*(.+?)\s*-->", raw_text)
                m_src_line = re.search(r"-\s*\*\*Source:\*\*\s*`([^`]+)`", raw_text)
                rel_dist = path.as_posix()
                src_rel = (
                    m_src.group(1).strip() if m_src
                    else (m_src_line.group(1).strip() if m_src_line
                          else distilled_to_source.get(rel_dist, f"chats/{path.relative_to(root_dir).as_posix()}"))
                )
                clean_body = re.sub(
                    rf"\n?{re.escape(SEMANTIC_HEADER_START)}[\s\S]*?{re.escape(SEMANTIC_HEADER_END)}\n?",
                    "\n",
                    body,
                )
                clean_body = re.sub(r"^(?:<!--.*?-->\s*\n)+", "", clean_body, flags=re.MULTILINE).strip()
                info = extract_doc_info(path, clean_body)
                distilled_by_source[src_rel] = {
                    "path": path,
                    "body": clean_body,
                    "body_bytes": utf8_len(clean_body),
                    "title": info["title"],
                }
                item = {
                    "path": path,
                    "body": clean_body,
                    "part_label": "",
                    "title": info["title"],
                    "updated_date": info["updated_date"],
                    "prompts": info["prompts"],
                    "sections": info["sections"],
                    "preview": info["preview"],
                }
                add_pack_item("distilled-all", "distilled", "Distilled", "Distilled (All)", "00_distilled_00", item, info["title"])
                if len(parts) > 2:
                    sub_slug, sub_label = normalize_subject(parts[1], "miscellaneous")
                    pname = f"distilled-{sub_slug}"
                    add_pack_item(pname, "distilled", "Distilled", f"Distilled: {sub_label}", f"00_distilled_01_{sub_slug}", item, info["title"])
                continue

            is_chat_doc = bool(re.search(r"^##\s+(User|Model)\s*$", body, re.MULTILINE))
            known_chapters = [] if is_chat_doc else extract_toc_chapters(body)
            top_info = extract_doc_info(path, body, known_chapters=known_chapters)

            is_hot = (
                root_dir.name == "core"
                or (root_dir.name == "kb" and len(parts) > 2 and parts[1] == "core")
                or meta.get("tier") == "hot"
            )

            body_bytes = utf8_len(body)
            if top_info["updated_date"] is not None:
                is_recent = (TODAY - top_info["updated_date"]).days <= RECENT_DAYS
                sort_d = top_info["updated_date"]
            elif path in git_recent_dates:
                is_recent = True
                sort_d = git_recent_dates[path]
            else:
                is_recent = False
                sort_d = date.min

            if is_recent:
                recent_docs.append({
                    "path": path,
                    "title": top_info["title"],
                    "body": body,
                    "body_bytes": body_bytes,
                    "sort_d": sort_d,
                    "prompts": top_info["prompts"],
                    "sections": top_info["sections"],
                })

            if is_hot:
                for idx, part_body in enumerate(split_plain_large_body(body, MAX_PART_BYTES - 1500), start=1):
                    hot_core_items.append(
                        {
                            "path": path,
                            "body": part_body,
                            "part_label": f"[Part {idx}]" if idx > 1 else "",
                            "title": top_info["title"],
                            "updated_date": top_info["updated_date"],
                            "prompts": top_info["prompts"],
                            "sections": top_info["sections"],
                            "preview": top_info["preview"],
                        }
                    )
                continue

            if root_dir.name == "chats":
                if len(parts) > 2:
                    group_key = sanitize_slug(parts[1])
                elif top_info["updated_date"] is not None:
                    group_key = f"chats-{top_info['updated_date'].strftime('%Y-%m')}"
                else:
                    group_key = "chats-general"
            else:
                raw_sub = parts[1] if len(parts) > 2 else "general"
                group_key = sanitize_slug(raw_sub)

            if known_chapters and body_bytes > MAX_PART_BYTES:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "general-awareness")
                    book_prefix = "" if subj_slug == "general-awareness" and not multi_root_kb_books else f"{subj_slug}-"
                else:
                    subj_slug, subj_label = normalize_subject("general-awareness", "general-awareness")
                    book_prefix = f"{sanitize_slug(path.stem)[:16]}-" if multi_root_kb_books else ""

                rank = subject_rank_prefix(subj_slug)
                ch_chunks = split_compendium_by_chapters(body, MAX_PART_BYTES - 1500, known_chapters)
                total_parts = len(ch_chunks)
                for idx, ch in enumerate(ch_chunks, start=1):
                    part_label = f"[Part {idx}/{total_parts} — {ch['title']}]"
                    part_info = extract_doc_info(
                        path, ch["text"], fallback_title=top_info["title"], known_chapters=known_chapters
                    )
                    item = {
                        "path": path,
                        "body": ch["text"],
                        "part_label": part_label,
                        "title": top_info["title"],
                        "updated_date": top_info["updated_date"],
                        "prompts": part_info["prompts"],
                        "sections": [ch["title"]] if ch["num"] > 0 else part_info["sections"],
                        "preview": part_info["preview"],
                    }
                    cold_groups.setdefault(group_key, []).append(item)

                    add_pack_item(
                        subj_slug, subj_slug, subj_label,
                        f"{subj_label} (All)", f"{rank}_{subj_slug}_00",
                        item, top_info["title"],
                    )
                    if ch["num"] > 0:
                        ch_pack = f"{book_prefix}{make_chapter_slug(ch['num'], ch['raw_name'])}"
                        add_pack_item(
                            ch_pack, subj_slug, subj_label,
                            ch["title"], f"{rank}_{subj_slug}_01_{ch['num']:02d}",
                            item, top_info["title"],
                        )
            else:
                if len(parts) > 2:
                    subj_slug, subj_label = normalize_subject(parts[1], "miscellaneous")
                    rank = subject_rank_prefix(subj_slug)
                    if len(parts) > 3:
                        topic_slug = sanitize_slug(parts[2])
                        sub_pack = f"{subj_slug}-{topic_slug}"
                        sub_title = f"{subj_label}: {prettify_label(parts[2])}"
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
                    else:
                        sub_pack = None
                        sub_title = None
                        sub_sort = None
                else:
                    default_subj = "general-awareness" if root_dir.name == "kb" else "miscellaneous"
                    subj_slug, subj_label = normalize_subject("", default_subj)
                    rank = subject_rank_prefix(subj_slug)
                    if body_bytes > MAX_PART_BYTES:
                        sub_pack = f"chat-{sanitize_slug(path.stem)[:36]}"
                        sub_title = top_info["title"]
                        sub_sort = f"{rank}_{subj_slug}_01_{sub_pack}"
```
