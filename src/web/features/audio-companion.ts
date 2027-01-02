import {
  COACH_MODE_STORE,
  DATA,
  G4_RATE_STORE,
  INIT_TOGGLE_STORE,
  LIVE_TOGGLE_STORE,
  PHONIC_MINTER_STORE,
  PHONIC_TOKEN_STORE,
  SAVED_TRACKS_KEY,
  SPEAK_LOGS_KEY,
  appState,
  safeDel,
  safeGet,
  safeSet,
  todayIso,
} from "../core/state.js";
import {
  blobToBase64,
  copyText,
  domEl,
  resolveAudioFallbackUrl,
  resolveAudioTrackUrl,
  resolveSiteUrl,
  sanitizeSafeUrl,
  speakLocal,
} from "../core/helpers.js";
import { escapeHtml, formatTrackLog, subjectLabel } from "../../research/studio/studio-core.js";
import { parseSseLines } from "../../research/workspace/browser-stream.js";
import { loadBrowserKeyPool } from "./keys.js";
import { switchMode } from "./navigation.js";
import { edgeAuthHeaders } from "./tutor-storage.js";
import { callBrowserGeminiGenerate } from "./tutor-chat/ambient-gemini.js";
import { isSseContentType, shouldFallbackToBrowserKeys } from "./tutor-chat/sse-error.js";

let scenarioIdx = 0;
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let recordedBlob: Blob | null = null;
let drillStartMs = 0;
let firstSoundMs = 0;
let audioStream: MediaStream | null = null;
let lite4gHistory: Array<{ role: string; parts: any[] }> = [];

function getScenarios(): any[] {
  const list = Array.isArray(DATA.audio_scenarios) && DATA.audio_scenarios.length ? DATA.audio_scenarios : [];
  if (list.length) return list;
  return [
    {
      id: "default-intro",
      title: "Panel Introduction & Banking Motivation",
      category: "HR / Interview Rapid-Fire",
      prompt: "Introduce yourself in 45 seconds and explain why transitioning into banking aligns with your analytical background.",
      framework: "Present role/strength -> Quantitative/problem-solving proof -> Why SBI PO & long-term branch leadership.",
    },
  ];
}

function loadSpeakLogs(): any[] {
  try {
    const raw = JSON.parse(safeGet(SPEAK_LOGS_KEY, "[]"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveSpeakLogs(logs: any[]): void {
  safeSet(SPEAK_LOGS_KEY, JSON.stringify((Array.isArray(logs) ? logs : []).slice(0, 60)));
}

function renderSpeakingStats(): void {
  const root = domEl("speakingStats");
  if (!root) return;
  const logs = loadSpeakLogs();
  const count = logs.length;
  const avgScore = count
    ? (logs.reduce((s, l) => s + Number(l.score || 0), 0) / count).toFixed(1)
    : "—";
  const withDelay = logs.filter(l => typeof l.onsetDelaySec === "number");
  const avgDelay = withDelay.length
    ? `${(withDelay.reduce((s, l) => s + Number(l.onsetDelaySec || 0), 0) / withDelay.length).toFixed(2)}s`
    : "—";
  root.innerHTML = `
    <div class="stat-card"><div class="stat-label">Drills Logged</div><div class="stat-num tabular">${count}</div></div>
    <div class="stat-card"><div class="stat-label">Avg Confidence</div><div class="stat-num tabular">${avgScore} / 5</div></div>
    <div class="stat-card"><div class="stat-label">Avg Start Delay</div><div class="stat-num tabular">${avgDelay}</div></div>
  `;
}

function renderScenarioCard(): void {
  const scenarios = getScenarios();
  if (scenarioIdx < 0) scenarioIdx = scenarios.length - 1;
  if (scenarioIdx >= scenarios.length) scenarioIdx = 0;
  const sc = scenarios[scenarioIdx];
  const titleEl = domEl("scenarioTitle");
  const catEl = domEl("scenarioCat");
  const promptEl = domEl("scenarioPrompt");
  const hintEl = domEl("scenarioHintBox");
  if (titleEl) titleEl.textContent = sc.title || `Scenario ${scenarioIdx + 1}`;
  if (catEl) catEl.textContent = `${sc.category || "Interview Drill"} · ${scenarioIdx + 1} / ${scenarios.length}`;
  if (promptEl) promptEl.textContent = sc.prompt || "";
  if (hintEl) hintEl.textContent = sc.framework || sc.hint || "Structure: 1-sentence thesis -> 2 concrete facts -> crisp conclusion.";
}

function renderAudioTracks(): void {
  const root = domEl("audioTracksRoot");
  if (!root) return;
  const tracks = Array.isArray(DATA.audio_tracks) ? DATA.audio_tracks : [];
  if (!tracks.length) {
    root.innerHTML = `<div class="card"><div class="meta">No pre-generated daily audio overviews bundled yet.</div></div>`;
    return;
  }
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  root.innerHTML = tracks
    .map((tr: any, i: number) => {
      const src = sanitizeSafeUrl(resolveAudioTrackUrl(tr, { b2BaseUrl: DATA.b2_base_url || "", hostname: host }));
      const fallback = sanitizeSafeUrl(resolveAudioFallbackUrl(tr, src));
      return `
        <div class="card">
          <div class="row">
            <div>
              <div class="title">${escapeHtml(tr.title || tr.name || `Overview ${i + 1}`)}</div>
              <div class="meta">${escapeHtml(tr.subject_label || subjectLabel(tr.subject || ""))} · ${escapeHtml(tr.duration_label || tr.date || "Zero-Quota Audio")}</div>
            </div>
          </div>
          ${src ? `<audio controls preload="none" src="${escapeHtml(src)}" data-fallback-src="${escapeHtml(fallback)}" style="width:100%;margin-top:8px;"></audio>` : ""}
        </div>
      `;
    })
    .join("");

  root.querySelectorAll("audio[data-fallback-src]").forEach((aud: any) => {
    aud.addEventListener("error", () => {
      const fb = sanitizeSafeUrl(aud.dataset.fallbackSrc);
      if (fb && aud.src !== fb) {
        aud.dataset.fallbackSrc = "";
        aud.src = fb;
      }
    });
  });
}

export function refreshLiveCoachVisibility(): void {
  const liveOn = safeGet(LIVE_TOGGLE_STORE, "0") === "1";
  const mode = safeGet(COACH_MODE_STORE, "rapid-deck");
  const liveToggle = domEl("liveCoachToggle") as HTMLInputElement | null;
  const liveCard = domEl("liveKeyCard");
  const coachSel = domEl("coachModeSelect") as HTMLSelectElement | null;
  const g4Wrap = domEl("g4RateWrap");
  const phonicDetails = domEl("phonicConfigDetails");
  const statusMsg = domEl("audioKeysStatusMsg");

  if (liveToggle) liveToggle.checked = liveOn;
  if (liveCard) liveCard.classList.toggle("hidden", !liveOn);
  if (coachSel) coachSel.value = mode;
  if (g4Wrap) g4Wrap.classList.toggle("hidden", mode !== "gemini4-live" && mode !== "lite-4g");
  if (phonicDetails) phonicDetails.classList.toggle("hidden", mode !== "phonic-11");

  const keyCount = loadBrowserKeyPool().length;
  const serverOk = Boolean(appState.serverProjectHealth?.serverAiAvailable);
  if (statusMsg) {
    const modeNote =
      liveOn && (mode === "gemini4-live" || mode === "phonic-11")
        ? " Real-time voice call buttons are unavailable in this build — use Rapid-Fire recording or 4G Lite text replies."
        : liveOn && mode === "lite-4g"
          ? " Use the text reply box below for 4G Lite turns (voice turn streaming is unavailable)."
          : "";
    statusMsg.textContent = serverOk
      ? `Server AI Ready (${keyCount} browser key(s) also loaded for direct fallback).${modeNote}`
      : keyCount
        ? `${keyCount} browser key(s) ready in Keys tab.${modeNote}`
        : `No keys saved yet — click Manage Keys or use Rapid-Fire Local Deck (0 ms).${modeNote}`;
  }

  domEl("aiAnalyzeBtn")?.classList.toggle("hidden", !liveOn || !recordedBlob);
  domEl("decisionScoreBtn")?.classList.toggle("hidden", !liveOn || !recordedBlob);
  domEl("lite4gStartBtn")?.classList.toggle("hidden", !liveOn || mode !== "lite-4g");
  domEl("lite4gTurnBtn")?.classList.add("hidden");
  domEl("lite4gStopBtn")?.classList.toggle("hidden", !liveOn || mode !== "lite-4g");
  domEl("lite4gFallbackRow")?.classList.toggle("hidden", !liveOn || mode !== "lite-4g");
  domEl("liveConnectBtn")?.classList.add("hidden");
  domEl("livePttBtn")?.classList.add("hidden");
  domEl("liveDisconnectBtn")?.classList.add("hidden");
}

async function startRecordingDrill(): Promise<void> {
  const line = domEl("drillTimerLine");
  const startBtn = domEl("startDrillBtn");
  const stopBtn = domEl("stopDrillBtn");
  const fbBox = domEl("aiFeedbackBox");
  if (fbBox) fbBox.classList.add("hidden");
  recordedBlob = null;
  recordedChunks = [];
  drillStartMs = performance.now();
  firstSoundMs = 0;

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    if (line) line.textContent = "Microphone unavailable in this browser — speak aloud against the framework or type a 4G Lite reply.";
    return;
  }

  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(audioStream);
    mediaRecorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        if (!firstSoundMs) firstSoundMs = performance.now();
        recordedChunks.push(ev.data);
      }
    };
    mediaRecorder.onstop = () => {
      recordedBlob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType || "audio/webm" });
      const player = domEl("userPlayback") as HTMLAudioElement | null;
      if (player) {
        player.src = URL.createObjectURL(recordedBlob);
        player.classList.remove("hidden");
      }
      audioStream?.getTracks().forEach(t => t.stop());
      audioStream = null;
      startBtn?.classList.remove("hidden");
      stopBtn?.classList.add("hidden");
      if (line) {
        const durSec = ((performance.now() - drillStartMs) / 1000).toFixed(1);
        line.textContent = `Recorded ${durSec}s clip. Click Audit Answer or Rubric Score, or log confidence 1-5.`;
      }
      refreshLiveCoachVisibility();
    };
    mediaRecorder.start(250);
    startBtn?.classList.add("hidden");
    stopBtn?.classList.remove("hidden");
    if (line) line.textContent = "Recording... Start speaking immediately to minimize onset delay.";
  } catch (err: unknown) {
    if (line) line.textContent = err instanceof Error ? err.message : "Could not access microphone.";
  }
}

async function auditOrScoreRecording(endpoint: string): Promise<void> {
  const fbBox = domEl("aiFeedbackBox");
  if (!recordedBlob || !fbBox) return;
  const sc = getScenarios()[scenarioIdx];
  fbBox.classList.remove("hidden");
  fbBox.textContent = "Evaluating spoken clip...";
  try {
    const audioB64 = await blobToBase64(recordedBlob);
    const onsetDelaySec = firstSoundMs ? Number(((firstSoundMs - drillStartMs) / 1000).toFixed(2)) : 0.8;
    const durationSec = Number(((performance.now() - drillStartMs) / 1000).toFixed(1));
    const resp = await fetch(resolveSiteUrl(endpoint.replace(/^\/+/, "")), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        title: sc?.title || "Interview Drill",
        prompt: sc?.prompt || "",
        mimeType: recordedBlob.type || "audio/webm",
        audioB64,
        onsetDelaySec,
        durationSec,
        initiationFocus: (domEl("initiationToggle") as HTMLInputElement | null)?.checked !== false,
      }),
    });
    const respCt = resp.headers.get("content-type");
    const data = String(respCt || "").toLowerCase().includes("application/json")
      ? await resp.json().catch(() => ({}))
      : {};
    if (!resp.ok || !String(respCt || "").toLowerCase().includes("application/json")) {
      const browserKeys = loadBrowserKeyPool();
      if (endpoint === "api/audio/audit" && browserKeys.length > 0 && shouldFallbackToBrowserKeys(resp.status, respCt, data)) {
        const res = await callBrowserGeminiGenerate({
          keys: browserKeys,
          primaryModel: "gemini-helium",
          systemInstruction:
            "You are a concise interview coach. Critique the spoken answer for clarity, structure, filler words, and opening delay. Keep it actionable in 4-6 bullet points.",
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType: recordedBlob.type || "audio/webm",
                    data: audioB64,
                  },
                },
                {
                  text: `Scenario: ${sc?.title || "Interview Drill"}\nPrompt: ${sc?.prompt || ""}\nOnset delay: ${onsetDelaySec}s\nDuration: ${durationSec}s\nGive crisp feedback on this recorded answer.`,
                },
              ],
            },
          ],
        });
        fbBox.innerHTML = escapeHtml(res.text || "No feedback returned.").replace(/\n/g, "<br>");
        return;
      }
      fbBox.textContent = data?.error || `Audio request failed (${resp.status})`;
      return;
    }
    if (data?.feedback) {
      fbBox.innerHTML = escapeHtml(data.feedback).replace(/\n/g, "<br>");
    } else if (data?.overallScore5 !== undefined) {
      fbBox.innerHTML = `<strong>Rubric Score: ${escapeHtml(String(data.overallScore5))} / 5</strong><div class="meta" style="margin-top:6px;">${escapeHtml(JSON.stringify(data.answers || data))}</div>`;
    } else {
      fbBox.textContent = JSON.stringify(data);
    }
  } catch (err: unknown) {
    fbBox.textContent = err instanceof Error ? err.message : "Failed to evaluate audio clip.";
  }
}

async function sendLite4gTextTurn(): Promise<void> {
  const input = domEl("lite4gTextInput") as HTMLInputElement | null;
  const fbBox = domEl("aiFeedbackBox");
  const text = String(input?.value || "").trim();
  if (!text || !fbBox) return;
  const sc = getScenarios()[scenarioIdx];
  lite4gHistory.push({ role: "user", parts: [{ text }] });
  if (input) input.value = "";
  fbBox.classList.remove("hidden");
  fbBox.textContent = "Streaming 4G Lite follow-up...";
  try {
    const resp = await fetch(resolveSiteUrl("api/audio/lite-4g"), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ scenarioPrompt: sc?.prompt || "Introduce yourself", history: lite4gHistory }),
    });
    const respCt = resp.headers.get("content-type");
    if (!resp.ok || !resp.body || !isSseContentType(respCt)) {
      const errData = String(respCt || "").toLowerCase().includes("application/json")
        ? await resp.json().catch(() => ({}))
        : {};
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0 && shouldFallbackToBrowserKeys(resp.status, respCt, errData)) {
        const res = await callBrowserGeminiGenerate({
          keys: browserKeys,
          primaryModel: "gemini-helium",
          systemInstruction: `You are a brisk interview panelist conducting a 4G Lite text drill. Prompt: ${sc?.prompt || "Introduce yourself"}. Ask one sharp follow-up and give one line of coaching.`,
          contents: lite4gHistory,
        });
        if (res.text) {
          fbBox.textContent = res.text;
          lite4gHistory.push({ role: "model", parts: [{ text: res.text }] });
          speakLocal(res.text);
        } else {
          fbBox.textContent = "No reply returned from Gemini.";
        }
        return;
      }
      fbBox.textContent = errData?.error || `4G Lite failed (${resp.status})`;
      return;
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      const events = parseSseLines(lines.join("\n"));
      for (const ev of events) {
        if (ev?.chunk) {
          full += ev.chunk;
          fbBox.textContent = full;
        } else if (ev?.error) {
          fbBox.textContent = ev.error;
        }
      }
    }
    if (full) {
      lite4gHistory.push({ role: "model", parts: [{ text: full }] });
      speakLocal(full);
    }
  } catch (err: unknown) {
    fbBox.textContent = err instanceof Error ? err.message : "4G Lite stream error.";
  }
}

export function initAudioAndSpeakingUI(): void {
  renderScenarioCard();
  renderSpeakingStats();
  renderAudioTracks();
  refreshLiveCoachVisibility();

  const initToggle = domEl("initiationToggle") as HTMLInputElement | null;
  if (initToggle && !initToggle.dataset.bound) {
    initToggle.dataset.bound = "1";
    initToggle.checked = safeGet(INIT_TOGGLE_STORE, "1") !== "0";
    initToggle.addEventListener("change", () => safeSet(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0"));
  }
  const liveToggle = domEl("liveCoachToggle") as HTMLInputElement | null;
  if (liveToggle && !liveToggle.dataset.bound) {
    liveToggle.dataset.bound = "1";
    liveToggle.addEventListener("change", () => {
      safeSet(LIVE_TOGGLE_STORE, liveToggle.checked ? "1" : "0");
      refreshLiveCoachVisibility();
    });
  }
  const coachSel = domEl("coachModeSelect") as HTMLSelectElement | null;
  if (coachSel && !coachSel.dataset.bound) {
    coachSel.dataset.bound = "1";
    coachSel.addEventListener("change", () => {
      safeSet(COACH_MODE_STORE, coachSel.value || "rapid-deck");
      refreshLiveCoachVisibility();
    });
  }
  const g4Sel = domEl("g4SampleRateSelect") as HTMLSelectElement | null;
  if (g4Sel && !g4Sel.dataset.bound) {
    g4Sel.dataset.bound = "1";
    g4Sel.value = safeGet(G4_RATE_STORE, "16000");
    g4Sel.addEventListener("change", () => safeSet(G4_RATE_STORE, g4Sel.value || "16000"));
  }

  domEl("openKeysFromAudioBtn")?.addEventListener("click", () => switchMode("keys", { backFrom: "audio" }));
  domEl("speakPromptBtn")?.addEventListener("click", () => speakLocal(getScenarios()[scenarioIdx]?.prompt || ""));
  domEl("prevScenarioBtn")?.addEventListener("click", () => {
    scenarioIdx -= 1;
    renderScenarioCard();
  });
  domEl("nextScenarioBtn")?.addEventListener("click", () => {
    scenarioIdx += 1;
    renderScenarioCard();
  });
  domEl("toggleHintBtn")?.addEventListener("click", () => {
    domEl("scenarioHintBox")?.classList.toggle("hidden");
  });

  domEl("startDrillBtn")?.addEventListener("click", () => void startRecordingDrill());
  domEl("stopDrillBtn")?.addEventListener("click", () => {
    if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
  });
  domEl("aiAnalyzeBtn")?.addEventListener("click", () => void auditOrScoreRecording("api/audio/audit"));
  domEl("decisionScoreBtn")?.addEventListener("click", () => void auditOrScoreRecording("api/decisions/score-audio"));

  domEl("lite4gStartBtn")?.addEventListener("click", () => {
    lite4gHistory = [];
    const sc = getScenarios()[scenarioIdx];
    speakLocal(sc?.prompt || "");
    const line = domEl("drillTimerLine");
    if (line) line.textContent = "4G Lite Panelist active. Type or speak your reply.";
  });
  domEl("lite4gSendTextBtn")?.addEventListener("click", () => void sendLite4gTextTurn());
  domEl("lite4gStopBtn")?.addEventListener("click", () => {
    lite4gHistory = [];
    const line = domEl("drillTimerLine");
    if (line) line.textContent = "Ended 4G round.";
  });

  domEl("savePhonicBtn")?.addEventListener("click", () => {
    const tok = String((domEl("phonicSessionToken") as HTMLInputElement | null)?.value || "").trim();
    const minter = String((domEl("phonicMinterUrl") as HTMLInputElement | null)?.value || "").trim();
    if (tok) safeSet(PHONIC_TOKEN_STORE, tok);
    if (minter) safeSet(PHONIC_MINTER_STORE, minter);
    const st = domEl("phonicStatusMsg");
    if (st) st.textContent = tok ? "Saved Phonic config locally." : "Cleared empty token.";
  });
  domEl("clearPhonicBtn")?.addEventListener("click", () => {
    safeDel(PHONIC_TOKEN_STORE);
    safeDel(PHONIC_MINTER_STORE);
    const st = domEl("phonicStatusMsg");
    if (st) st.textContent = "Cleared Phonic credentials.";
  });

  document.querySelectorAll("#view-audio button[data-score]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const score = Number(btn.dataset.score || 3);
      const sc = getScenarios()[scenarioIdx];
      const onsetDelaySec = firstSoundMs && drillStartMs ? Number(((firstSoundMs - drillStartMs) / 1000).toFixed(2)) : undefined;
      const logs = loadSpeakLogs();
      logs.unshift({
        date: todayIso(),
        title: sc?.title || "Interview Drill",
        score,
        onsetDelaySec,
      });
      saveSpeakLogs(logs);
      try {
        const tracks = JSON.parse(safeGet(SAVED_TRACKS_KEY, "[]"));
        if (Array.isArray(tracks)) {
          tracks.unshift({
            date: todayIso(),
            subject: "Interview",
            topic: sc?.title || "Spoken Drill",
            platform: "Audio Companion",
            error: `Confidence ${score}/5${onsetDelaySec !== undefined ? ` · Onset ${onsetDelaySec}s` : ""}`,
            action: sc?.framework || "Reduce first-5s pause",
          });
          safeSet(SAVED_TRACKS_KEY, JSON.stringify(tracks.slice(0, 60)));
        }
      } catch {}
      renderSpeakingStats();
    });
  });

  domEl("copySpeakingTrackBtn")?.addEventListener("click", (e: any) => {
    const logs = loadSpeakLogs().slice(0, 5);
    const lines = logs.length
      ? logs.map(l =>
          formatTrackLog({
            subject: "Interview",
            topic: l.title || "Speaking Drill",
            platform: "Audio Companion",
            error: `Confidence ${l.score}/5${l.onsetDelaySec !== undefined ? ` (onset ${l.onsetDelaySec}s)` : ""}`,
            action: l.score < 4 ? "Drill 5s opening hook aloud" : "Maintain pace & precision",
          })
        )
      : [
          formatTrackLog({
            subject: "Interview",
            topic: getScenarios()[scenarioIdx]?.title || "Rapid-Fire Drill",
            platform: "Audio Companion",
            error: "Practice session",
            action: "Record 45s crisp response",
          }),
        ];
    void copyText(lines.join("\n"), e.currentTarget);
  });
}
