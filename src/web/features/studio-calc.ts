import {
  CALC_PRESETS,
  applyCalcPreset,
  clampCalcSettings,
  evaluateCalcAnswer,
  formatCalcTrackLog,
  generateCalcQuestion,
  normalizeCalcStore,
  summarizeCalcSession,
  updateCalcStoreAfterSession,
} from "../../research/studio/calc-core.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import { appState, createIdleCalcSession } from "../core/state.js";
import { copyText, domEl } from "../core/helpers.js";
import { saveCalcStore } from "./studio-flashcards.js";
import { markTopicPracticedNow, scheduleBoundaryProactiveCheck } from "./tasks.js";

function clearCalcTimers(): void {
  if (appState.calcFlashTimer) {
    clearTimeout(appState.calcFlashTimer);
    appState.calcFlashTimer = null;
  }
  if (appState.calcTickTimer) {
    clearInterval(appState.calcTickTimer);
    appState.calcTickTimer = null;
  }
}

function advanceCalcQuestion(): void {
  clearCalcTimers();
  const ses = appState.calcSession;
  if (ses.qIndex >= ses.totalQ) {
    const summary = summarizeCalcSession(ses.results, {
      presetId: appState.calcStore?.settings?.presetId || "flash-anzan",
      mode: appState.calcStore?.settings?.mode || "flash",
    });
    ses.phase = "summary";
    ses.summary = summary;
    appState.calcStore = updateCalcStoreAfterSession(appState.calcStore, summary);
    saveCalcStore();
    markTopicPracticedNow("quant");
    if (appState.calcStore?.settings?.presetId) {
      markTopicPracticedNow(String(appState.calcStore.settings.presetId));
    }
    renderCalcPane();
    scheduleBoundaryProactiveCheck({
      kind: "calc_summary",
      prevFocusState: "active_calc",
      focusOverrides: { calcPhase: "summary" },
    });
    return;
  }

  ses.currentQ = generateCalcQuestion(appState.calcStore?.settings || {});
  ses.flashStepIdx = 0;
  ses.questionStartMs = performance.now();
  renderCalcPane();
}

function submitCalcResponse(rawVal: string): void {
  const ses = appState.calcSession;
  if (ses.phase !== "running" || !ses.currentQ) return;
  const elapsedMs = Math.max(100, Math.round(performance.now() - (ses.questionStartMs || performance.now())));
  const evalOut = evaluateCalcAnswer(rawVal, ses.currentQ.answer);
  const ok = Boolean(evalOut?.isCorrect);
  ses.streak = ok ? ses.streak + 1 : 0;
  ses.bestStreak = Math.max(ses.bestStreak || 0, ses.streak);
  const rec = {
    question: ses.currentQ.prompt || ses.currentQ.display || "",
    expected: ses.currentQ.answer,
    entered: rawVal,
    isCorrect: ok,
    ok,
    opsUsed: ses.currentQ.opsUsed || ["+"],
    elapsedMs,
    elapsedSec: Number((elapsedMs / 1000).toFixed(2)),
    steps: ses.currentQ.steps || [],
  };
  ses.results.push(rec);
  ses.lastFeedback = {
    ok,
    expected: ses.currentQ.answer,
    entered: rawVal,
    elapsedMs,
  };
  ses.qIndex += 1;
  advanceCalcQuestion();
}

function startCalcSprint(): void {
  clearCalcTimers();
  const nextSes = createIdleCalcSession(appState.calcStore);
  nextSes.phase = "running";
  appState.calcSession = nextSes;
  scheduleBoundaryProactiveCheck({ focusOverrides: { calcPhase: "running" } });
  advanceCalcQuestion();
}

export function renderCalcPane(): void {
  const pane = domEl("studioCalcPane");
  if (!pane) return;
  const store = normalizeCalcStore(appState.calcStore || {});
  appState.calcStore = store;
  const settings = clampCalcSettings(store.settings || {});
  const ses = appState.calcSession || createIdleCalcSession(store);
  const activePresetId = settings.presetId || "flash-anzan";

  const presetBar = domEl("calcPresetBar");
  if (presetBar) {
    presetBar.innerHTML = (CALC_PRESETS || [])
      .map(
        (p: any) =>
          `<button type="button" class="calc-preset-btn ${activePresetId === p.id ? "active" : ""}" data-calc-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`
      )
      .join("");
    presetBar.querySelectorAll("button[data-calc-preset]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.calcPreset;
        if (!pid) return;
        appState.calcStore = {
          ...store,
          settings: applyCalcPreset(settings, pid),
        };
        saveCalcStore();
        appState.calcSession = createIdleCalcSession(appState.calcStore);
        renderCalcPane();
      });
    });
  }

  const statsGrid = domEl("calcStatsGrid");
  if (statsGrid) {
    const history = Array.isArray(store.recentSessions) ? store.recentSessions : [];
    const last = history[0] || null;
    const totalDone = Number(store.stats?.sessions ?? history.length);
    const bestStreak = Math.max(Number(store.stats?.bestStreak || 0), Number(ses.bestStreak || 0));
    statsGrid.innerHTML = `
      <div class="stat-card"><div class="stat-label">Sprints Done</div><div class="stat-num tabular">${totalDone}</div></div>
      <div class="stat-card"><div class="stat-label">Best Streak</div><div class="stat-num tabular">${bestStreak}</div></div>
      <div class="stat-card"><div class="stat-label">Last Accuracy</div><div class="stat-num tabular">${last ? `${Math.round(last.accuracyPct || 0)}%` : "—"}</div></div>
      <div class="stat-card"><div class="stat-label">Last Speed</div><div class="stat-num tabular">${last?.avgSec ? `${Number(last.avgSec).toFixed(1)}s` : "—"}</div></div>
    `;
  }

  const stage = domEl("calcStageCard");
  if (stage) {
    if (ses.phase === "running" && ses.currentQ) {
      const fbHtml = ses.lastFeedback
        ? `<div class="calc-feedback-pill ${ses.lastFeedback.ok ? "ok" : "bad"}">${
            ses.lastFeedback.ok
              ? `✓ ${(ses.lastFeedback.elapsedMs / 1000).toFixed(1)}s`
              : `✗ Expected ${escapeHtml(ses.lastFeedback.expected)}`
          }</div>`
        : "";
      stage.innerHTML = `
        <div class="stage-head">
          <span class="meta-tag accent">Question ${ses.qIndex + 1} / ${ses.totalQ} · Streak ${ses.streak}</span>
          ${fbHtml}
        </div>
        <div class="calc-display-box">
          <div class="calc-main-number tabular">${escapeHtml(ses.currentQ.prompt || ses.currentQ.display || "")}</div>
        </div>
        <form class="calc-answer-form" id="calcAnswerForm">
          <input type="text" inputmode="decimal" id="calcAnswerInput" class="calc-answer-input" placeholder="Type answer..." autocomplete="off" />
          <button type="submit" class="primary-btn calc-primary-cta">Check</button>
          <button type="button" class="batch-btn" id="calcAbortBtn">End</button>
        </form>
      `;
      const form = domEl("calcAnswerForm");
      const input = domEl("calcAnswerInput") as HTMLInputElement | null;
      if (input) setTimeout(() => input.focus(), 10);
      if (form) {
        form.addEventListener("submit", (e: Event) => {
          e.preventDefault();
          const val = String(input?.value || "").trim();
          if (val) submitCalcResponse(val);
        });
      }
      domEl("calcAbortBtn")?.addEventListener("click", () => {
        clearCalcTimers();
        appState.calcSession = createIdleCalcSession(appState.calcStore);
        renderCalcPane();
      });
    } else if (ses.phase === "summary" && ses.summary) {
      const sum = ses.summary;
      const trackLine = formatCalcTrackLog(sum);
      stage.innerHTML = `
        <div class="stage-head">
          <span class="meta-tag ok">Sprint Complete</span>
          <span class="meta tabular">${sum.correct || 0}/${sum.total || 0} correct · ${Math.round(sum.accuracyPct || 0)}% · Avg ${Number(sum.avgSec || 0).toFixed(1)}s/Q</span>
        </div>
        <div class="calc-recent-list">
          ${(ses.results || [])
            .map(
              (r: any) =>
                `<div class="calc-recent-row ${r.ok ? "ok" : "bad"}"><span>${escapeHtml(r.question)}</span><span class="tabular">${escapeHtml(r.entered)} ${r.ok ? "✓" : `→ ${escapeHtml(r.expected)}`} (${(r.elapsedMs / 1000).toFixed(1)}s)</span></div>`
            )
            .join("")}
        </div>
        <div class="btns" style="margin-top:12px;">
          <button type="button" class="primary-btn" id="calcRestartBtn">Start Another Sprint</button>
          <button type="button" class="batch-btn" id="calcCopyTrackBtn">Copy [TRACK] Summary</button>
        </div>
      `;
      domEl("calcRestartBtn")?.addEventListener("click", () => startCalcSprint());
      domEl("calcCopyTrackBtn")?.addEventListener("click", (e: any) => {
        void copyText(trackLine, e.currentTarget);
      });
    } else {
      const preset = (CALC_PRESETS || []).find((p: any) => p.id === activePresetId) || CALC_PRESETS[0];
      stage.innerHTML = `
        <div class="stage-head">
          <span class="meta-tag accent">${escapeHtml(preset?.label || "Speed Arithmetic")}</span>
          <span class="meta tabular">${settings.questionsPerSession || 15} questions · ${settings.numbersPerQuestion || 12} steps</span>
        </div>
        <div class="calc-display-box">
          <div class="calc-main-number" style="font-size:1.35rem;">${escapeHtml(preset?.subtitle || "Left-to-right mental calculation sprint")}</div>
        </div>
        <div class="btns" style="justify-content:center;margin-top:14px;">
          <button type="button" class="primary-btn calc-primary-cta" id="calcStartBtn">Start ${settings.questionsPerSession || 15}-Q Sprint</button>
        </div>
      `;
      domEl("calcStartBtn")?.addEventListener("click", () => startCalcSprint());
    }
  }

  const configPanel = domEl("calcConfigPanel");
  if (configPanel) {
    const qCounts = [10, 15, 25];
    const recentRuns = Array.isArray(store.recentSessions) ? store.recentSessions : [];
    configPanel.innerHTML = `
      <div class="section-title" style="margin-top:0;">Sprint Config</div>
      <div class="calc-section-group">
        <div class="meta">Questions per session</div>
        <div class="calc-ops-row">
          ${qCounts
            .map(
              n =>
                `<button type="button" class="calc-op-btn ${settings.questionsPerSession === n ? "active" : ""}" data-calc-qcount="${n}">${n}</button>`
            )
            .join("")}
        </div>
      </div>
      <div class="calc-section-group" style="margin-top:10px;">
        <div class="meta">Recent Runs</div>
        <div class="calc-recent-list">
          ${
            recentRuns.slice(0, 4).length
              ? recentRuns
                  .slice(0, 4)
                  .map(
                    (h: any) =>
                      `<div class="calc-recent-row"><span>${escapeHtml(h.presetLabel || h.presetId || "sprint")}</span><span class="tabular">${Math.round(h.accuracyPct || 0)}% · ${Number(h.avgSec || 0).toFixed(1)}s</span></div>`
                  )
                  .join("")
              : `<div class="meta">No sprints completed yet.</div>`
          }
        </div>
      </div>
    `;
    configPanel.querySelectorAll("button[data-calc-qcount]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const count = Number(btn.dataset.calcQcount || 15);
        appState.calcStore = {
          ...store,
          settings: clampCalcSettings({ ...settings, questionsPerSession: count }),
        };
        saveCalcStore();
        appState.calcSession = createIdleCalcSession(appState.calcStore);
        renderCalcPane();
      });
    });
  }
}
