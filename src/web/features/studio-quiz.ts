import {
  appState,
  getTwinDrillEntry,
  markTwinDrillCleared,
  recordTwinDrillPending,
  safeDel,
  safeSet,
} from "../core/state.js";
import { copyText, domEl } from "../core/helpers.js";
import {
  buildQuizMistakeFlashcards,
  buildTwinDrillPrompt,
  escapeHtml,
  evaluateQuizAttempt,
  formatStudyRichText,
  isTwinDrillSubject,
  subjectLabel,
} from "../../research/studio/studio-core.js";
import { openProjectTutorWithSeed } from "./search.js";
import { stopStudioTimers } from "./navigation.js";
import {
  renderFlashcardsPane,
  renderStudioStats,
  saveQuizMistakeFlashcards,
} from "./studio-flashcards.js";
import { renderCalcPane } from "./studio-calc.js";
import { markTopicPracticedNow, scheduleBoundaryProactiveCheck } from "./tasks.js";

function saveQuizState(): void {
  const key = appState.QUIZ_STORE_KEY || "ai_kb_quiz_v1::latest";
  safeSet(key, JSON.stringify(appState.quizState || { answers: {}, checked: {}, timings: {}, confidence: {} }));
}

export function switchStudioSubMode(sub: string): void {
  const target = sub === "quiz" || sub === "calc" ? sub : "flashcards";
  appState.studioSubMode = target;
  stopStudioTimers();

  const tabMap: Array<[string, string, string]> = [
    ["flashcards", "tabFlashcardsBtn", "studioFlashcardsPane"],
    ["quiz", "tabQuizBtn", "studioQuizPane"],
    ["calc", "tabCalcBtn", "studioCalcPane"],
  ];
  for (const [key, btnId, paneId] of tabMap) {
    const active = key === target;
    const btn = domEl(btnId);
    const pane = domEl(paneId);
    if (btn) {
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    }
    if (pane) pane.classList.toggle("hidden", !active);
  }

  renderStudioStats();
  if (target === "quiz") renderQuizPane();
  else if (target === "calc") renderCalcPane();
  else renderFlashcardsPane();
  scheduleBoundaryProactiveCheck({ focusOverrides: { studioSubMode: target } });
}

function getFilteredQuizItems(): any[] {
  const items = Array.isArray(appState.parsedBrief?.items) ? appState.parsedBrief.items : [];
  const filter = appState.quizSectionFilter || "all";
  if (filter === "all") return items;
  return items.filter((it: any) => it.kind === filter);
}

function stopQuizTimer(): void {
  if (appState.quizTimerHandle) {
    clearInterval(appState.quizTimerHandle);
    appState.quizTimerHandle = null;
  }
}

function renderQuizSummaryBox(items: any[]): void {
  const box = domEl("quizSummaryContainer");
  if (!box) return;
  if (!appState.quizShowSummary) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const evalRes = evaluateQuizAttempt(
    items,
    appState.quizState?.answers || {},
    appState.quizState?.timings || {},
    45,
    appState.quizState?.confidence || {}
  );
  if (evalRes.flashcards?.length) {
    saveQuizMistakeFlashcards(evalRes.flashcards);
  }
  const trackText = (evalRes.trackLogs || []).join("\n");
  box.innerHTML = `
    <div class="card">
      <div class="stage-head">
        <strong>Session Summary (${appState.parsedBrief?.date || "Latest Brief"})</strong>
        <span class="meta tabular">${evalRes.correct}/${evalRes.attempted} correct (${evalRes.accuracyPct}%) · Avg ${evalRes.avgSec}s/Q</span>
      </div>
      <div class="meta" style="margin-bottom:8px;">
        Generated ${evalRes.flashcards?.length || 0} remediation flashcard(s) from missed or slow (>45s) questions.
      </div>
      ${
        trackText
          ? `<pre class="artifact-source-pre" style="max-height:180px;">${escapeHtml(trackText)}</pre>`
          : `<div class="meta">No missed or slow drills recorded in this attempt.</div>`
      }
      <div class="btns" style="margin-top:10px;">
        ${trackText ? `<button type="button" class="batch-btn" id="quizCopyTrackBtn">Copy Weak [TRACK]</button>` : ""}
        <button type="button" class="primary-btn" id="quizJumpFlashcardsBtn">Drill Mistakes in Flashcards</button>
      </div>
    </div>
  `;
  domEl("quizCopyTrackBtn")?.addEventListener("click", (e: any) => void copyText(trackText, e.currentTarget));
  domEl("quizJumpFlashcardsBtn")?.addEventListener("click", () => {
    appState.fcTypeFilter = "mistake";
    const sel = domEl("fcTypeFilter") as HTMLSelectElement | null;
    if (sel) sel.value = "mistake";
    switchStudioSubMode("flashcards");
  });
}

export function renderQuizPane(): void {
  const stage = domEl("quizStageCard");
  const sidebar = domEl("quizSidebarPanel");
  if (!stage) return;
  stopQuizTimer();

  const filterSel = domEl("quizSectionFilter") as HTMLSelectElement | null;
  if (filterSel && !filterSel.dataset.bound) {
    filterSel.dataset.bound = "1";
    filterSel.addEventListener("change", () => {
      appState.quizSectionFilter = filterSel.value || "all";
      appState.quizCurrentId = "";
      renderQuizPane();
    });
  }
  const sumBtn = domEl("quizSummaryToggleBtn");
  if (sumBtn) {
    sumBtn.setAttribute("aria-pressed", String(Boolean(appState.quizShowSummary)));
  }
  if (sumBtn && !sumBtn.dataset.bound) {
    sumBtn.dataset.bound = "1";
    sumBtn.addEventListener("click", () => {
      appState.quizShowSummary = !appState.quizShowSummary;
      sumBtn.setAttribute("aria-pressed", String(Boolean(appState.quizShowSummary)));
      renderQuizPane();
      if (appState.quizShowSummary) {
        scheduleBoundaryProactiveCheck({
          kind: "quiz_summary",
          prevFocusState: "active_quiz",
          focusOverrides: { quizSummaryOpen: true },
        });
      } else {
        scheduleBoundaryProactiveCheck({ focusOverrides: { quizSummaryOpen: false } });
      }
    });
  }
  const resetBtn = domEl("quizResetBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "1";
    resetBtn.addEventListener("click", () => {
      safeDel(appState.QUIZ_STORE_KEY || "ai_kb_quiz_v1::latest");
      appState.quizState = { answers: {}, checked: {}, timings: {}, confidence: {} };
      appState.quizShowSummary = false;
      appState.quizActiveStartMs = Date.now();
      renderStudioStats();
      renderQuizPane();
    });
  }

  const items = getFilteredQuizItems();
  if (!items.length) {
    stage.innerHTML = `<div class="card"><div class="meta">No Daily Brief items available for this filter.</div></div>`;
    if (sidebar) sidebar.replaceChildren();
    renderQuizSummaryBox([]);
    return;
  }

  if (!items.some((it: any) => it.id === appState.quizCurrentId)) {
    appState.quizCurrentId = items[0].id;
    appState.quizActiveStartMs = Date.now();
  }
  const item = items.find((it: any) => it.id === appState.quizCurrentId) || items[0];
  const answers = appState.quizState?.answers || {};
  const checked = appState.quizState?.checked || {};
  const timings = appState.quizState?.timings || {};
  const confidences = appState.quizState?.confidence || {};
  const picked = answers[item.id] || "";
  const curConf = confidences[item.id] || "";
  const isRevealed = Boolean(checked[item.id]);
  const isItemMissed = isRevealed && Boolean(picked) && (item.correctKey ? picked !== item.correctKey : picked === "SELF_MISS");
  const canTwinDrill = isItemMissed && isTwinDrillSubject(item.subject || item.subjectLabel);
  const twinEntry = canTwinDrill ? getTwinDrillEntry(item.subject || item.subjectLabel, item.title || item.id) : null;
  const isTwinCleared = twinEntry?.status === "cleared";
  const options = Array.isArray(item.options) ? item.options : [];

  stage.innerHTML = `
    <div class="stage-head">
      <div class="btns">
        <span class="meta-tag accent">${escapeHtml(item.label || item.id)}</span>
        <span class="meta-tag">${escapeHtml(item.subjectLabel || subjectLabel(item.subject))}</span>
        <span class="meta">${escapeHtml(item.title || "")}</span>
      </div>
      <span class="meta tabular" id="quizElapsedMeta">${
        timings[item.id] ? `${Number(timings[item.id]).toFixed(1)}s` : "0s"
      }</span>
    </div>
    <div class="fc-front" style="font-size:0.98rem;">${formatStudyRichText(item.promptMarkdown || "").replace(/\n/g, "<br>")}</div>
    <div class="btns" style="margin-top:10px;align-items:center;">
      <span class="meta">Confidence (optional):</span>
      ${(["High", "Med", "Low"] as const)
        .map(
          lvl =>
            `<button type="button" class="meta-tag ${curConf === lvl ? (lvl === "High" ? "err" : lvl === "Med" ? "warn" : "accent") : ""}" data-quiz-conf="${lvl}" aria-pressed="${curConf === lvl}">${lvl}</button>`
        )
        .join("")}
    </div>
    ${
      options.length
        ? `<div class="opts" style="margin-top:10px;">
            ${options
              .map((opt: any) => {
                let cls = "opt-btn";
                if (picked === opt.key) cls += " picked";
                if (isRevealed && item.correctKey) {
                  if (opt.key === item.correctKey) cls += " correct";
                  else if (picked === opt.key) cls += " wrong";
                }
                return `<button type="button" class="${cls}" data-quiz-opt="${escapeHtml(opt.key)}"><strong>(${escapeHtml(opt.key)})</strong> ${formatStudyRichText(opt.text)}</button>`;
              })
              .join("")}
          </div>`
        : `<div class="btns" style="margin-top:10px;">
            <button type="button" class="opt-btn ${picked === "SELF_OK" ? "correct" : ""}" data-quiz-self="SELF_OK">Solved Correctly</button>
            <button type="button" class="opt-btn ${picked === "SELF_MISS" ? "wrong" : ""}" data-quiz-self="SELF_MISS">Missed / Need Trap Review</button>
          </div>`
    }
    <div class="btns" style="margin-top:12px;">
      <button type="button" class="primary-btn" id="quizCheckBtn">${isRevealed ? "Hide Solution" : "Check Solution"}</button>
      <button type="button" class="batch-btn" id="quizNextBtn">Next Item →</button>
      <button type="button" class="batch-btn" id="quizAskTutorBtn">Ask Tutor</button>
    </div>
    ${
      isRevealed
        ? `<div class="fc-back" style="margin-top:12px;">
            ${
              curConf
                ? `<div style="margin-bottom:6px;"><span class="meta-tag ${isItemMissed && curConf === "High" ? "err" : curConf === "High" ? "accent" : curConf === "Med" ? "warn" : ""}">${
                    isItemMissed && curConf === "High" ? "⚡ High-Conf Miss" : `Conf: ${escapeHtml(curConf)}`
                  }</span></div>`
                : ""
            }
            ${
              isItemMissed && item.distractorBugs?.[String(picked).toUpperCase()]
                ? `<div style="margin-bottom:6px;"><strong>Trap (${escapeHtml(String(picked).toUpperCase())}):</strong> ${escapeHtml(item.distractorBugs[String(picked).toUpperCase()])}</div>`
                : ""
            }
            ${item.headingAnswer ? `<div><strong>Expected:</strong> ${escapeHtml(item.headingAnswer)}</div>` : ""}
            ${item.trigger ? `<div style="margin-top:6px;"><strong>5-Second Trigger:</strong> ${formatStudyRichText(item.trigger)}</div>` : ""}
            ${item.thoughtProcess ? `<div style="margin-top:6px;">${formatStudyRichText(item.thoughtProcess).replace(/\n/g, "<br>")}</div>` : ""}
            ${
              canTwinDrill
                ? `<div class="btns" style="margin-top:10px;align-items:center;">
                    <span class="meta-tag ${isTwinCleared ? "accent" : "warn"}">${isTwinCleared ? "✓ Twin Cleared" : "Twin Needed"}</span>
                    <button type="button" class="primary-btn" id="quizTwinDrillBtn">Twin Drill</button>
                    ${
                      isTwinCleared
                        ? ""
                        : `<button type="button" class="batch-btn" id="quizTwinClearBtn">Mark Twin Solved</button>`
                    }
                  </div>`
                : ""
            }
          </div>`
        : ""
    }
  `;

  if (!isRevealed) {
    appState.quizActiveStartMs = appState.quizActiveStartMs || Date.now();
    appState.quizTimerHandle = setInterval(() => {
      const el = domEl("quizElapsedMeta");
      if (el) el.textContent = `${Math.max(0, Math.floor((Date.now() - appState.quizActiveStartMs) / 1000))}s`;
    }, 500);
  }

  stage.querySelectorAll("button[data-quiz-conf]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const lvl = String(btn.dataset.quizConf || "");
      if (!appState.quizState.confidence) appState.quizState.confidence = {};
      if (appState.quizState.confidence[item.id] === lvl) delete appState.quizState.confidence[item.id];
      else appState.quizState.confidence[item.id] = lvl;
      saveQuizState();
      renderQuizPane();
    });
  });

  stage.querySelectorAll("button[data-quiz-opt], button[data-quiz-self]").forEach((btn: any) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.quizOpt || btn.dataset.quizSelf;
      if (!val) return;
      const elapsedSec = timings[item.id] || Math.max(1, Number(((Date.now() - (appState.quizActiveStartMs || Date.now())) / 1000).toFixed(1)));
      appState.quizState.answers[item.id] = val;
      appState.quizState.timings[item.id] = elapsedSec;
      appState.quizState.checked[item.id] = true;
      saveQuizState();
      const mistakeCards = buildQuizMistakeFlashcards(
        items,
        appState.quizState.answers,
        appState.quizState.timings,
        45,
        appState.quizState.confidence || {}
      );
      if (mistakeCards.length) saveQuizMistakeFlashcards(mistakeCards);
      const allAnswered = items.length > 0 && items.every((it: any) => Boolean(appState.quizState?.checked?.[it.id]));
      if (allAnswered) {
        appState.quizShowSummary = true;
      }
      const isItemCorrect = item.correctKey ? val === item.correctKey : val !== "SELF_MISS";
      if (!isItemCorrect && isTwinDrillSubject(item.subject || item.subjectLabel)) {
        recordTwinDrillPending({
          subject: item.subject || item.subjectLabel,
          topic: item.title || item.id,
        });
      }
      if (isItemCorrect || allAnswered) {
        if (item.subject) markTopicPracticedNow(String(item.subject));
        if (item.topic) markTopicPracticedNow(String(item.topic));
      }
      renderStudioStats();
      renderQuizPane();
      if (allAnswered) {
        scheduleBoundaryProactiveCheck({
          kind: "quiz_completed",
          prevFocusState: "active_quiz",
          focusOverrides: { quizSummaryOpen: true },
        });
      } else {
        scheduleBoundaryProactiveCheck({ focusOverrides: { quizSummaryOpen: false } });
      }
    });
  });

  domEl("quizCheckBtn")?.addEventListener("click", () => {
    appState.quizState.checked[item.id] = !isRevealed;
    saveQuizState();
    renderQuizPane();
  });

  domEl("quizNextBtn")?.addEventListener("click", () => {
    const idx = items.findIndex((x: any) => x.id === item.id);
    const next = items[(idx + 1) % items.length];
    appState.quizCurrentId = next?.id || "";
    appState.quizActiveStartMs = Date.now();
    renderQuizPane();
  });

  domEl("quizAskTutorBtn")?.addEventListener("click", () => {
    void openProjectTutorWithSeed({
      prompt: `Walk me through the 5-second exam trigger and common trap for this Daily Brief item (${item.title}):\n${item.promptMarkdown}`,
      topicScope: item.topicKey || "",
    });
  });

  domEl("quizTwinDrillBtn")?.addEventListener("click", () => {
    const subj = item.subjectLabel || subjectLabel(item.subject);
    const topic = item.title || item.id;
    const misconception =
      picked && item.distractorBugs && typeof item.distractorBugs === "object"
        ? String(item.distractorBugs[String(picked).toUpperCase()] || "").trim()
        : "";
    recordTwinDrillPending({ subject: subj, topic });
    void openProjectTutorWithSeed({
      prompt: buildTwinDrillPrompt({
        subject: subj,
        topic,
        promptMarkdown: item.promptMarkdown,
        picked,
        expected: item.correctKey || item.headingAnswer || "",
        misconception,
        trigger: item.trigger || "",
      }),
      topicScope: item.topicKey || "",
    });
  });

  domEl("quizTwinClearBtn")?.addEventListener("click", () => {
    markTwinDrillCleared({
      subject: item.subject || item.subjectLabel,
      topic: item.title || item.id,
    });
    renderQuizPane();
  });

  if (sidebar) {
    sidebar.innerHTML = `
      <div class="section-title" style="margin-top:0;">Brief Items (${items.length})</div>
      ${items
        .map((it: any) => {
          const ans = answers[it.id];
          const rev = checked[it.id];
          const ok = rev && (it.correctKey ? ans === it.correctKey : ans === "SELF_OK");
          const status = rev ? (ok ? "✓" : "✗") : "•";
          return `
            <button type="button" class="deck-item ${it.id === item.id ? "active" : ""}" data-quiz-jump="${escapeHtml(it.id)}" style="width:100%;text-align:left;">
              <div class="deck-item-title">${status} ${escapeHtml(it.label || it.id)} · ${escapeHtml(it.title || "")}</div>
              <div class="meta">${escapeHtml(it.subjectLabel || subjectLabel(it.subject))}</div>
            </button>
          `;
        })
        .join("")}
    `;
    sidebar.querySelectorAll("button[data-quiz-jump]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.quizCurrentId = btn.dataset.quizJump || "";
        appState.quizActiveStartMs = Date.now();
        renderQuizPane();
      });
    });
  }

  renderQuizSummaryBox(items);
}
