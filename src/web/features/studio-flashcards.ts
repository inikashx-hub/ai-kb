import {
  DATA,
  PROJECT_QUIZ_FLASHCARDS_KEY,
  SM2_STORE_KEY,
  appState,
  flashcardDeck,
  getActiveDomainPack,
  loadSm2Progress,
  safeDel,
  safeGet,
  safeSet,
  todayIso,
} from "../core/state.js";
import { getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { copyText, domEl, pluralize } from "../core/helpers.js";
import {
  computeDeckStats,
  escapeHtml,
  formatStudyRichText,
  formatTrackLog,
  previewSM2Intervals,
  scheduleCardSM2,
  sortStudyQueue,
  subjectLabel,
} from "../../research/studio/studio-core.js";
import { openProjectTutorWithSeed } from "./search.js";
import { markTopicPracticedNow, scheduleBoundaryProactiveCheck } from "./tasks.js";

export function saveCalcStore(): void {
  if (appState.calcStore) {
    safeSet("ai_kb_calc_v1", JSON.stringify(appState.calcStore));
  }
}

export function saveSm2Progress(map: Record<string, any>): void {
  safeSet(SM2_STORE_KEY, JSON.stringify(map || {}));
}

export function loadQuizMistakeFlashcards(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROJECT_QUIZ_FLASHCARDS_KEY, "[]"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveQuizMistakeFlashcards(cards: any[]): void {
  const existing = loadQuizMistakeFlashcards();
  const byId = new Map<string, any>();
  for (const c of existing) if (c?.id) byId.set(c.id, c);
  for (const c of cards || []) if (c?.id) byId.set(c.id, c);
  safeSet(PROJECT_QUIZ_FLASHCARDS_KEY, JSON.stringify(Array.from(byId.values()).slice(0, 120)));
}

export function getCombinedFlashcardDeck(): any[] {
  const extra = loadQuizMistakeFlashcards();
  const seen = new Set<string>();
  const out: any[] = [];
  for (const c of [...extra, ...(Array.isArray(flashcardDeck) ? flashcardDeck : [])]) {
    if (!c?.id || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

export function renderSubInfo(): void {
  const el = domEl("subInfo");
  if (!el) return;
  const topics = Array.isArray(DATA.topics) ? DATA.topics.length : 0;
  const packs = Array.isArray(DATA.packs) ? DATA.packs.length : 0;
  const scope = getPackFunctionScope(getActiveDomainPack());
  if (!scope.showCardsDueStat) {
    el.textContent = `${pluralize(topics, "topic")} · ${pluralize(packs, "doc")}`;
    return;
  }
  const stats = computeDeckStats(getCombinedFlashcardDeck(), loadSm2Progress(), todayIso());
  el.textContent = `${pluralize(topics, "topic")} · ${pluralize(packs, "pack")} · ${pluralize(stats.due, "card due", "cards due")}`;
}

export function renderStudioStats(): void {
  const root = domEl("studioStats");
  if (!root) return;
  const deck = getCombinedFlashcardDeck();
  const progress = loadSm2Progress();
  const stats = computeDeckStats(deck, progress, todayIso());
  const quizItems = Array.isArray(appState.parsedBrief?.items) ? appState.parsedBrief.items : [];
  const quizAnswered = quizItems.filter((it: any) => Boolean(appState.quizState?.answers?.[it.id])).length;
  const calcDone = Number(appState.calcStore?.stats?.sessions || appState.calcStore?.recentSessions?.length || 0);
  root.innerHTML = `
    <div class="stat-card"><div class="stat-label">Cards Due</div><div class="stat-num tabular">${stats.due}</div></div>
    <div class="stat-card"><div class="stat-label">Reviewed Today</div><div class="stat-num tabular">${stats.reviewedToday}</div></div>
    <div class="stat-card"><div class="stat-label">Mastered (6d+)</div><div class="stat-num tabular">${stats.mastered} / ${stats.total}</div></div>
    <div class="stat-card"><div class="stat-label">Brief &amp; Calc</div><div class="stat-num tabular">${quizAnswered}/${quizItems.length} · ${calcDone} sprints</div></div>
  `;
}

function populateFlashcardSubjectFilter(deck: any[]): void {
  const sel = domEl("fcSubjectFilter") as HTMLSelectElement | null;
  if (!sel) return;
  const current = appState.fcSubjectFilter || "all";
  const subjects = Array.from(new Set(deck.map((c: any) => c.subject).filter(Boolean)));
  sel.innerHTML = [
    `<option value="all">All Subjects (${deck.length})</option>`,
    ...subjects.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(subjectLabel(s))}</option>`),
  ].join("");
  sel.value = subjects.includes(current) || current === "all" ? current : "all";
}

function stopFcTimer(): void {
  if (appState.fcTimerHandle) {
    clearInterval(appState.fcTimerHandle);
    appState.fcTimerHandle = null;
  }
}

export function renderFlashcardsPane(): void {
  const stage = domEl("fcStageCard");
  const queuePanel = domEl("fcQueuePanel");
  if (!stage) return;
  stopFcTimer();

  const deck = getCombinedFlashcardDeck();
  populateFlashcardSubjectFilter(deck);
  const progress = loadSm2Progress();
  const today = todayIso();

  let filtered = deck.filter((c: any) => {
    if (appState.fcSubjectFilter !== "all" && c.subject !== appState.fcSubjectFilter) return false;
    if (appState.fcTypeFilter !== "all" && c.type !== appState.fcTypeFilter) return false;
    return true;
  });

  if (appState.fcDueOnly) {
    const dueSorted = sortStudyQueue(filtered, progress, today).filter((c: any) => {
      const st = progress[c.id];
      return !st || st.requeue || !st.dueDate || st.dueDate <= today;
    });
    filtered = dueSorted;
  } else {
    filtered = sortStudyQueue(filtered, progress, today);
  }

  appState.fcQueue = filtered;
  if (!filtered.some((c: any) => c.id === appState.fcCurrentId)) {
    appState.fcCurrentId = filtered[0]?.id || "";
    appState.fcFlipped = false;
    appState.fcHintShown = false;
    appState.fcStartMs = Date.now();
  }

  const card = filtered.find((c: any) => c.id === appState.fcCurrentId) || null;
  if (!card) {
    const isEmptyDeck = deck.length === 0;
    stage.innerHTML = isEmptyDeck
      ? `
        <div class="stage-head">
          <span class="meta-tag">No Cards Yet</span>
          <span class="meta">Flashcards appear after you review drills or briefs</span>
        </div>
        <div class="fc-front">No flashcards loaded for this pack yet. Start a Timed Quiz or Rapid Calc sprint to build your deck.</div>
        <div class="btns" style="margin-top:12px;">
          <button type="button" class="primary-btn" id="fcStartQuizBtn">Start Timed Quiz</button>
        </div>
      `
      : `
        <div class="stage-head">
          <span class="meta-tag ok">Queue Clear</span>
          <span class="meta">0 cards remaining for current filter</span>
        </div>
        <div class="fc-front">All due cards reviewed for now! Uncheck "Due Only" to browse mastered cards or switch to Timed Quiz / Rapid Calc.</div>
        <div class="btns" style="margin-top:12px;">
          <button type="button" class="primary-btn" id="fcShowAllBtn">Show All Cards (${deck.length})</button>
        </div>
      `;
    if (isEmptyDeck) {
      domEl("fcStartQuizBtn")?.addEventListener("click", () => {
        domEl("tabQuizBtn")?.click();
      });
    } else {
      domEl("fcShowAllBtn")?.addEventListener("click", () => {
        appState.fcDueOnly = false;
        const dueCheck = domEl("fcDueOnlyCheck") as HTMLInputElement | null;
        if (dueCheck) dueCheck.checked = false;
        renderFlashcardsPane();
      });
    }
  } else {
    const st = progress[card.id] || null;
    const intervals = previewSM2Intervals(st, today);
    const frontHtml = formatStudyRichText(card.front || "");
    const hintHtml = formatStudyRichText(card.hint || "");
    const backHtml = formatStudyRichText(card.back || "").replace(/\n/g, "<br>");
    stage.innerHTML = `
      <div class="stage-head">
        <div class="btns">
          <span class="meta-tag accent">${escapeHtml(card.typeLabel || card.type || "Recall")}</span>
          <span class="meta-tag">${escapeHtml(card.subjectLabel || subjectLabel(card.subject))}</span>
          <span class="meta">${escapeHtml(card.topic || "")}</span>
        </div>
        <span class="meta tabular" id="fcElapsedMeta">0s</span>
      </div>
      <div class="fc-front">${frontHtml}</div>
      ${
        appState.fcHintShown && card.hint
          ? `<div class="fc-hint">${hintHtml}</div>`
          : ""
      }
      ${
        appState.fcFlipped
          ? `
            <div class="fc-back">${backHtml}</div>
            <div class="sm2-row">
              <button type="button" class="sm2-btn again" data-sm2="again"><strong>Again</strong><span class="meta">${escapeHtml(intervals.again)}</span></button>
              <button type="button" class="sm2-btn hard" data-sm2="hard"><strong>Hard</strong><span class="meta">${escapeHtml(intervals.hard)}</span></button>
              <button type="button" class="sm2-btn good" data-sm2="good"><strong>Good</strong><span class="meta">${escapeHtml(intervals.good)}</span></button>
              <button type="button" class="sm2-btn easy" data-sm2="easy"><strong>Easy</strong><span class="meta">${escapeHtml(intervals.easy)}</span></button>
            </div>
          `
          : `
            <div class="btns" style="margin-top:14px;">
              <button type="button" class="primary-btn" id="fcFlipBtn">Reveal Answer</button>
              ${card.hint ? `<button type="button" class="batch-btn" id="fcHintBtn">${appState.fcHintShown ? "Hide Hint" : "Show Hint"}</button>` : ""}
              <button type="button" class="batch-btn" id="fcAskTutorBtn">Drill in Tutor</button>
            </div>
          `
      }
      <div class="meta" style="margin-top:12px;">${escapeHtml(card.provenance || "")}</div>
    `;

    appState.fcStartMs = appState.fcStartMs || Date.now();
    appState.fcTimerHandle = setInterval(() => {
      const em = domEl("fcElapsedMeta");
      if (em) em.textContent = `${Math.max(0, Math.floor((Date.now() - appState.fcStartMs) / 1000))}s`;
    }, 500);

    domEl("fcFlipBtn")?.addEventListener("click", () => {
      appState.fcFlipped = true;
      renderFlashcardsPane();
    });
    domEl("fcHintBtn")?.addEventListener("click", () => {
      appState.fcHintShown = !appState.fcHintShown;
      renderFlashcardsPane();
    });
    domEl("fcAskTutorBtn")?.addEventListener("click", () => {
      void openProjectTutorWithSeed({
        prompt: `Drill me on this concept and its 5-second exam trigger:\n${card.front}`,
        topicScope: card.topicKey || "",
      });
    });
    stage.querySelectorAll("button[data-sm2]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const rating = btn.dataset.sm2;
        const map = loadSm2Progress();
        map[card.id] = scheduleCardSM2(map[card.id], rating, todayIso());
        saveSm2Progress(map);
        if (rating === "good" || rating === "easy") {
          const subj = String(card.subject || card.topicKey || card.topic || "").trim();
          if (subj) markTopicPracticedNow(subj);
        }
        appState.fcFlipped = false;
        appState.fcHintShown = false;
        appState.fcStartMs = Date.now();
        const nextIdx = filtered.findIndex((x: any) => x.id === card.id) + 1;
        appState.fcCurrentId = filtered[nextIdx]?.id || "";
        const queueCleared = !appState.fcCurrentId && Boolean(appState.fcDueOnly);
        if (queueCleared) {
          markTopicPracticedNow("flashcards");
          markTopicPracticedNow("revision");
        }
        renderStudioStats();
        renderSubInfo();
        renderFlashcardsPane();
        if (queueCleared) {
          scheduleBoundaryProactiveCheck({
            kind: "flashcards_cleared",
            prevFocusState: "active_flashcards",
          });
        }
      });
    });
  }

  if (queuePanel) {
    queuePanel.innerHTML = `
      <div class="section-title" style="margin-top:0;">Study Queue (${filtered.length})</div>
      ${
        filtered.length
          ? filtered
              .slice(0, 30)
              .map(
                (c: any, idx: number) => `
                  <button type="button" class="deck-item ${c.id === appState.fcCurrentId ? "active" : ""}" data-fc-jump="${escapeHtml(c.id)}" style="width:100%;text-align:left;">
                    <div class="deck-item-title">${idx + 1}. ${escapeHtml(c.topic || c.front.slice(0, 60))}</div>
                    <div class="meta">${escapeHtml(c.subjectLabel || c.subject)} · ${escapeHtml(c.typeLabel || c.type)}</div>
                  </button>
                `
              )
              .join("")
          : `<div class="meta">Queue empty.</div>`
      }
    `;
    queuePanel.querySelectorAll("button[data-fc-jump]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.fcCurrentId = btn.dataset.fcJump || "";
        appState.fcFlipped = false;
        appState.fcHintShown = false;
        appState.fcStartMs = Date.now();
        renderFlashcardsPane();
      });
    });
  }
}

export function initStudioSideEffects(): void {
  if (appState.studioInited) return;
  appState.studioInited = true;

  const subjSel = domEl("fcSubjectFilter") as HTMLSelectElement | null;
  if (subjSel && !subjSel.dataset.bound) {
    subjSel.dataset.bound = "1";
    subjSel.addEventListener("change", () => {
      appState.fcSubjectFilter = subjSel.value || "all";
      renderFlashcardsPane();
    });
  }
  const typeSel = domEl("fcTypeFilter") as HTMLSelectElement | null;
  if (typeSel && !typeSel.dataset.bound) {
    typeSel.dataset.bound = "1";
    typeSel.addEventListener("change", () => {
      appState.fcTypeFilter = typeSel.value || "all";
      renderFlashcardsPane();
    });
  }
  const dueCheck = domEl("fcDueOnlyCheck") as HTMLInputElement | null;
  if (dueCheck && !dueCheck.dataset.bound) {
    dueCheck.dataset.bound = "1";
    dueCheck.checked = Boolean(appState.fcDueOnly);
    dueCheck.addEventListener("change", () => {
      appState.fcDueOnly = Boolean(dueCheck.checked);
      renderFlashcardsPane();
    });
  }
  domEl("fcShuffleBtn")?.addEventListener("click", () => {
    const q = [...(appState.fcQueue || [])];
    if (q.length > 1) {
      const idx = Math.floor(Math.random() * q.length);
      appState.fcCurrentId = q[idx]?.id || "";
      appState.fcFlipped = false;
      appState.fcHintShown = false;
      renderFlashcardsPane();
    }
  });
  domEl("fcResetBtn")?.addEventListener("click", () => {
    safeDel(SM2_STORE_KEY);
    appState.fcCurrentId = "";
    appState.fcFlipped = false;
    renderStudioStats();
    renderSubInfo();
    renderFlashcardsPane();
  });
  domEl("studioCopyWeakBtn")?.addEventListener("click", (e: any) => {
    const progress = loadSm2Progress();
    const deck = getCombinedFlashcardDeck();
    const weak = deck
      .filter((c: any) => {
        const st = progress[c.id];
        return c.type === "mistake" || (st && (st.lapses > 0 || st.lastRating === "again"));
      })
      .slice(0, 10)
      .map((c: any) =>
        formatTrackLog({
          subject: c.subjectLabel || c.subject,
          topic: c.topic,
          platform: "Active Recall Studio",
          error: c.front.slice(0, 120),
          action: c.trigger || "Drill 5s trigger",
        })
      );
    const out = weak.length
      ? weak.join("\n")
      : formatTrackLog({
          subject: "Mixed",
          topic: "Active Recall Studio",
          error: "Routine review completed",
          action: "Continue spaced repetition queue",
        });
    void copyText(out, e.currentTarget);
  });

  renderStudioStats();
  renderSubInfo();
}
