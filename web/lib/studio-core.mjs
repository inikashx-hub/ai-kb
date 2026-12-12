// Pure study studio, markdown brief/mastery parsers, SM-2 spaced repetition, and quiz evaluation.
// Designed for zero-dependency usage in both browser ES modules and Node.js unit tests.

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function replaceLatexTokens(expr) {
  return expr
    .replace(/\\text\{([^}]*)\}/g, "$1")
    .replace(/\\implies/g, "⇒")
    .replace(/\\Rightarrow/g, "⇒")
    .replace(/\\leftrightarrow/g, "↔")
    .replace(/\\rightarrow/g, "→")
    .replace(/\\to\b/g, "→")
    .replace(/\\leftarrow/g, "←")
    .replace(/\\cap/g, "∩")
    .replace(/\\cup/g, "∪")
    .replace(/\\emptyset/g, "∅")
    .replace(/\\Delta/g, "Δ")
    .replace(/\\times/g, "×")
    .replace(/\\div/g, "÷")
    .replace(/\\cdot/g, "·")
    .replace(/\\approx/g, "≈")
    .replace(/\\neq/g, "≠")
    .replace(/\\ge\b/g, "≥")
    .replace(/\\le\b/g, "≤")
    .replace(/\\%/g, "%")
    .replace(/\\mathbf\{([^}]*)\}/g, "$1")
    .replace(/\\_/g, "_");
}

export function formatStudyRichText(raw) {
  const escaped = escapeHtml(raw);
  // Protect inline code spans first
  const codeSlots = [];
  let text = escaped.replace(/`([^`]+)`/g, (_m, inner) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code class="inline-code">${inner}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Render lightweight inline $math$ expressions cleanly without external scripts
  text = text.replace(/\$([^$\n]{1,120})\$/g, (_m, inner) => {
    const cleanMath = replaceLatexTokens(inner).trim();
    return `<span class="math-inline">${cleanMath}</span>`;
  });

  // Bold & Italic markdown
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");

  // Restore inline code
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeSlots[Number(i)] || "");
  return text;
}

export function stripHtmlComments(text) {
  return String(text || "").replace(/<!--[\s\S]*?-->/g, "").trim();
}

export function inferSubjectFromText(text) {
  const low = String(text || "").toLowerCase();
  if (/(quant|profit|loss|ratio|weighted|alligation|percentage|data sufficiency|compound|time and work|speed)/.test(low)) {
    return "maths";
  }
  if (/(reasoning|syllogism|puzzle|seating|inequality|coding|blood relation|direction)/.test(low)) {
    return "reasoning";
  }
  if (/(english|adjective|verb|grammar|error spotting|cloze|parajumble|reading comprehension)/.test(low)) {
    return "english";
  }
  return "general-awareness";
}

export function subjectLabel(slug) {
  const map = {
    maths: "Maths",
    reasoning: "Reasoning",
    english: "English",
    "general-awareness": "General Awareness",
    distilled: "Distilled",
    miscellaneous: "Miscellaneous",
  };
  return map[slug] || String(slug || "General").replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

export function parseDailyBriefMarkdown(mdText) {
  const raw = String(mdText || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return { date: "", items: [] };

  const titleDateM = raw.match(/^#\s+Daily[^\n]*\((\d{4}-\d{2}-\d{2})\)/m);
  const date = titleDateM ? titleDateM[1] : "";

  const sec3Split = raw.split(/^##\s+3\.\s+[^\n]*$/m);
  const questionsPart = sec3Split[0] || raw;
  const solutionsPart = sec3Split.slice(1).join("\n");

  const items = [];
  const blockRegex = /(?:^|\n)###\s+(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)\s*(?:[:.\u2014\u2013-]\s*([^\n]+)|\(([^)\n]+)\)|([^\n]*))\n([\s\S]*?)(?=\n###\s+(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d|\n##\s+\d+\.|\s*$)/g;

  let m;
  while ((m = blockRegex.exec(questionsPart)) !== null) {
    const rawKind = m[1].toLowerCase();
    const num = Number(m[2]);
    const rawSubtitle = (m[3] || m[4] || m[5] || "")
      .trim()
      .replace(/^[:.\u2014\u2013-]\s*/, "")
      .replace(/^\((.+)\)$/, "$1")
      .trim();
    const body = m[6] || "";
    const kind = rawKind === "drill" ? "drill" : "ga";
    const id = `${kind}-${num}`;

    const lines = body.split("\n");
    const promptLines = [];
    const options = [];

    for (const ln of lines) {
      const trimmed = ln.trim();
      if (trimmed === "---") continue;
      if (/^\*Your Thought Process:\*/i.test(trimmed)) continue;
      const optM = trimmed.match(/^(?:[-*]\s*)?\*{0,2}\(([A-E])\)\*{0,2}\s+(.+)$/);
      if (optM) {
        options.push({ key: optM[1].toUpperCase(), text: optM[2].trim() });
      } else {
        promptLines.push(ln.replace(/\s+$/, ""));
      }
    }

    const promptMarkdown = promptLines.join("\n").replace(/^\n+|\n+$/g, "").trim();
    const topicHint = rawSubtitle || `${kind === "drill" ? "Trap Drill" : "GA Question"} ${num}`;
    const subject = kind === "ga" ? "general-awareness" : inferSubjectFromText(`${topicHint} ${promptMarkdown}`);

    items.push({
      id,
      kind,
      num,
      label: `${rawKind === "drill" ? "Drill " : "GA Q"}${num}`,
      title: topicHint,
      subject,
      subjectLabel: subjectLabel(subject),
      promptMarkdown,
      options,
      correctKey: "",
      headingAnswer: "",
      thoughtProcess: "",
      trigger: "",
    });
  }

  const applySolution = (id, solHeader, solBody) => {
    const item = items.find(x => x.id === id);
    if (!item) return;

    const cleanHeader = String(solHeader || "").replace(/^\*{1,2}|\*{1,2}$/g, "").trim();
    const hdrKeyM = cleanHeader.match(/\(([A-E])\)/);
    const bodyAnsM = solBody.match(/(?:^|\n)\s*[-*]\s*\*\*Answer:\*\*\s*\*{0,2}\(([A-E])\)/i);
    const headingKey = (hdrKeyM ? hdrKeyM[1] : bodyAnsM ? bodyAnsM[1] : "").toUpperCase();
    item.headingAnswer = cleanHeader || (bodyAnsM ? `(${bodyAnsM[1].toUpperCase()})` : "");

    // Explicit **Correct Answer:** **(C) ...** or true-answer self-correction overrides heading key
    const overrideM =
      solBody.match(/\*\*Correct Answer:\*\*\s*\*{0,2}\(([A-E])\)/i) ||
      solBody.match(/Option\s*\*{0,2}\(([A-E])\)\*{0,2}[^.\n]*|(?:\*{0,2}\(([A-E])\)\*{0,2}\s+is the true answer)/i);
    const overrideKey = overrideM ? (overrideM[1] || overrideM[2] || "").toUpperCase() : "";
    item.correctKey = overrideKey || headingKey;

    const trigM = solBody.match(/(?:^|\n)\s*[-*]\s*\*\*(?:(?:5-Second\s+)?Trigger|Fact Check):\*\*\s*([\s\S]*?)(?=\n(?:\s*[-*]\s*\*\*|####|###|---)|\s*$)/i);
    if (trigM) {
      item.trigger = trigM[1].trim().replace(/^\*|\*$/g, "").trim();
    }

    const tpLines = [];
    for (const ln of solBody.split("\n")) {
      const t = ln.trim();
      if (!t || t === "---") continue;
      if (/^[-*]\s*\*\*Answer:\*\*/i.test(t)) continue;
      if (/^[-*]\s*\*\*(?:5-Second\s+)?Trigger:\*\*/i.test(t)) continue;
      if (/^[-*]\s*\*\*Thought Process:\*\*\s*$/i.test(t)) continue;
      tpLines.push(ln.replace(/^\s*[-*]\s+/, "• "));
    }
    item.thoughtProcess = tpLines.join("\n").trim();
  };

  if (solutionsPart.trim()) {
    const legacySolRegex = /(?:^|\n)####\s+(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)(?:\s*:\s*([^\n]+))?\s*\n([\s\S]*?)(?=\n####\s+(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d+|\n###\s+|\n---+\s*\n>\s*Generated|\s*$)/g;
    let sm;
    while ((sm = legacySolRegex.exec(solutionsPart)) !== null) {
      const kind = sm[1].toLowerCase() === "drill" ? "drill" : "ga";
      applySolution(`${kind}-${Number(sm[2])}`, (sm[3] || "").trim(), (sm[4] || "").trim());
    }

    const numberedSolRegex = /(?:^|\n)\d+\.\s+\*\*(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)\s*(?:[\u2014\u2013:-]\s*)?(?:Answer:\s*)?([^\n]+?)(?:\*\*)?\s*\n([\s\S]*?)(?=\n\d+\.\s+\*\*(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d+|\n###\s+|\n---+\s*(?:\n|$)|\s*$)/g;
    let nm;
    while ((nm = numberedSolRegex.exec(solutionsPart)) !== null) {
      const kind = nm[1].toLowerCase() === "drill" ? "drill" : "ga";
      applySolution(`${kind}-${Number(nm[2])}`, nm[3].trim(), (nm[4] || "").trim());
    }
  }

  return { date, items };
}

export function extractMasteryCardsFromMarkdown(mdText, meta = {}) {
  const clean = stripHtmlComments(mdText).replace(/\r\n/g, "\n");
  if (!clean) return [];

  const metaCommentM = String(mdText || "").match(/<!--\s*mastery-meta:\s*(\{[\s\S]*?\})\s*-->/);
  let parsedMeta = {};
  if (metaCommentM) {
    try {
      parsedMeta = JSON.parse(metaCommentM[1]);
    } catch {}
  }

  const subject = meta.subject || parsedMeta.subject || "general";
  const topic = meta.topic_label || parsedMeta.topic_label || "Topic Mastery";
  const topicKey = meta.topic_key || (parsedMeta.exam && parsedMeta.subject && parsedMeta.topic_slug
    ? `${parsedMeta.exam}/${parsedMeta.subject}/${parsedMeta.topic_slug}`
    : "");

  const cards = [];

  // 1. Parse Section 2: Thought-Process Habits vs. 5-Second Optimal Triggers table
  const sec2M = clean.match(/##\s*2\.\s*[^\n]*\n([\s\S]*?)(?=\n##\s*3\.|\s*$)/);
  if (sec2M) {
    const lines = sec2M[1].split("\n");
    let idx = 0;
    for (const ln of lines) {
      const t = ln.trim();
      if (!t.startsWith("|") || !t.endsWith("|")) continue;
      const cells = t.slice(1, -1).split("|").map(c => c.trim());
      if (cells.length < 2) continue;
      if (/^[:\-\s]+$/.test(cells[0]) || /slow\s*\/\s*intuitive habit/i.test(cells[0])) continue;
      const habit = cells[0];
      const trigger = cells[1];
      const source = (cells[2] || "[S1]").replace(/`/g, "");
      if (!habit || !trigger) continue;
      idx++;
      cards.push({
        id: `tm-habit::${topicKey || topic}::${idx}`,
        type: "habit",
        typeLabel: "5-Second Trigger",
        subject,
        subjectLabel: subjectLabel(subject),
        topic,
        topicKey,
        front: `Slow Habit: ${habit}`,
        hint: "What is the 5-second exam scan trigger to override this habit?",
        back: trigger,
        trigger,
        provenance: source,
        url: meta.url || "",
      });
    }
  }

  // 2. Parse Section 4: Active Trap & Mistake Ledger
  const sec4M = clean.match(/##\s*4\.\s*[^\n]*\n([\s\S]*?)(?=\n##\s*5\.|\s*$)/);
  if (sec4M) {
    const lines = sec4M[1].split("\n");
    let idx = 0;
    for (const ln of lines) {
      const m = ln.trim().match(/^\d+\.\s+\*\*([^*]+)\*\*:?\s*(.+)$/);
      if (!m) continue;
      idx++;
      const trapTitle = m[1].replace(/:$/, "").trim();
      let detail = m[2].trim();
      const provM = detail.match(/(\[S\d+[^\]]*\])/);
      const prov = provM ? provM[1] : "[S1]";
      detail = detail.replace(/`?\[S\d+[^\]]*\]`?\s*$/, "").trim();
      cards.push({
        id: `tm-trap::${topicKey || topic}::${idx}`,
        type: "trap",
        typeLabel: "Active Trap",
        subject,
        subjectLabel: subjectLabel(subject),
        topic,
        topicKey,
        front: `Trap Alert: ${trapTitle}`,
        hint: `Topic: ${topic} — Spot the rule boundary & common substitution trap.`,
        back: detail,
        trigger: trapTitle,
        provenance: prov,
        url: meta.url || "",
      });
    }
  }

  return cards;
}

export function buildFlashcardDeck({ journalRecords = [], masteryDocs = [] } = {}) {
  const cards = [];
  const seenIds = new Set();
  const seenFronts = new Set();

  const pushCard = (c) => {
    if (!c || !c.front || !c.back) return;
    const frontKey = `${c.subject}::${c.front.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 140)}`;
    if (seenIds.has(c.id) || seenFronts.has(frontKey)) return;
    seenIds.add(c.id);
    seenFronts.add(frontKey);
    cards.push(c);
  };

  for (const rec of journalRecords) {
    const subj = rec.subject || "general";
    const topic = rec.topic_label || rec.title || "Study Unit";
    const date = rec.date || "";

    (rec.mistakes || []).forEach((m, i) => {
      pushCard({
        id: `j-mistake::${rec.doc_id || topic}::${i + 1}`,
        type: "mistake",
        typeLabel: "Mistake Fix",
        subject: m.subject || subj,
        subjectLabel: subjectLabel(m.subject || subj),
        topic: m.topic || topic,
        topicKey: rec.topic_key || "",
        front: `Recurring Mistake (${m.error || "Trap"}) in ${m.topic || topic}: What went wrong & what is your action drill?`,
        hint: m.platform ? `Logged on ${m.platform}${date ? ` (${date})` : ""}` : "Recall error pattern + fix",
        back: m.action || m.error || "Review solved turn carefully.",
        trigger: m.action || m.error || "",
        provenance: date ? `[${date}]` : "[Journal]",
        url: rec.url || "",
      });
    });

    (rec.thought_shifts || []).forEach((ts, i) => {
      if (!ts?.habit || !ts?.trigger) return;
      pushCard({
        id: `j-shift::${rec.doc_id || topic}::${i + 1}`,
        type: "habit",
        typeLabel: "5-Second Trigger",
        subject: subj,
        subjectLabel: subjectLabel(subj),
        topic: ts.subtype || topic,
        topicKey: rec.topic_key || "",
        front: `Slow Habit: ${ts.habit}`,
        hint: `Subtype: ${ts.subtype || topic}`,
        back: ts.trigger,
        trigger: ts.trigger,
        provenance: date ? `[${date}]` : "[Journal]",
        url: rec.url || "",
      });
    });

    (rec.active_recall || []).forEach((ar, i) => {
      if (!ar?.q || !ar?.a) return;
      pushCard({
        id: `j-recall::${rec.doc_id || topic}::${i + 1}`,
        type: "recall",
        typeLabel: "Active Recall",
        subject: subj,
        subjectLabel: subjectLabel(subj),
        topic,
        topicKey: rec.topic_key || "",
        front: ar.q,
        hint: ar.why || `Topic: ${topic}`,
        back: ar.a + (ar.why ? `\n\nWhy/Trap: ${ar.why}` : ""),
        trigger: ar.why || "",
        provenance: date ? `[${date}]` : "[Journal]",
        url: rec.url || "",
      });
    });
  }

  for (const mdDoc of masteryDocs) {
    const extracted = extractMasteryCardsFromMarkdown(mdDoc.markdown || "", mdDoc);
    extracted.forEach(pushCard);
  }

  return cards;
}

export function addDaysIso(dateStr, days) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ""))
    ? new Date(`${dateStr}T00:00:00Z`)
    : new Date();
  const next = new Date(base.getTime() + Number(days || 0) * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export function scheduleCardSM2(prevState, rating, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const prev = {
    reps: Number(prevState?.reps || 0),
    intervalDays: Number(prevState?.intervalDays || 0),
    easeFactor: Number(prevState?.easeFactor || 2.5),
    lapses: Number(prevState?.lapses || 0),
    dueDate: prevState?.dueDate || today,
    lastReviewed: prevState?.lastReviewed || "",
    lastRating: prevState?.lastRating || "",
    requeue: Boolean(prevState?.requeue),
  };

  if (rating === "again") {
    return {
      reps: 0,
      intervalDays: 0,
      easeFactor: Number(Math.max(1.3, prev.easeFactor - 0.2).toFixed(2)),
      lapses: prev.lapses + 1,
      dueDate: today,
      lastReviewed: today,
      lastRating: "again",
      requeue: true,
    };
  }

  let intervalDays = 1;
  let easeFactor = prev.easeFactor;
  if (rating === "hard") {
    if (prev.reps === 0) intervalDays = 1;
    else if (prev.reps === 1) intervalDays = 2;
    else intervalDays = Math.max(2, Math.round(prev.intervalDays * 1.2));
    easeFactor = Math.max(1.3, prev.easeFactor - 0.15);
  } else if (rating === "good") {
    if (prev.reps === 0) intervalDays = 1;
    else if (prev.reps === 1) intervalDays = 6;
    else intervalDays = Math.max(2, Math.round(prev.intervalDays * prev.easeFactor));
  } else if (rating === "easy") {
    if (prev.reps === 0) intervalDays = 4;
    else if (prev.reps === 1) intervalDays = 10;
    else intervalDays = Math.max(4, Math.round(prev.intervalDays * prev.easeFactor * 1.3));
    easeFactor = Math.min(3.0, prev.easeFactor + 0.15);
  }

  return {
    reps: prev.reps + 1,
    intervalDays,
    easeFactor: Number(easeFactor.toFixed(2)),
    lapses: prev.lapses,
    dueDate: addDaysIso(today, intervalDays),
    lastReviewed: today,
    lastRating: rating,
    requeue: false,
  };
}

export function previewSM2Intervals(prevState, todayStr) {
  const fmt = (d) => (d <= 0 ? "Re-queue" : `${d}d`);
  return {
    again: "Re-queue",
    hard: fmt(scheduleCardSM2(prevState, "hard", todayStr).intervalDays),
    good: fmt(scheduleCardSM2(prevState, "good", todayStr).intervalDays),
    easy: fmt(scheduleCardSM2(prevState, "easy", todayStr).intervalDays),
  };
}

export function isCardDue(state, todayStr) {
  if (!state) return true;
  if (state.requeue) return true;
  if (!state.dueDate) return true;
  return state.dueDate <= todayStr;
}

export function sortStudyQueue(cards, progressMap = {}, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const typeWeight = { mistake: 0, trap: 1, habit: 2, recall: 3 };
  return [...cards].sort((a, b) => {
    const sa = progressMap[a.id];
    const sb = progressMap[b.id];
    const da = isCardDue(sa, today);
    const db = isCardDue(sb, today);
    if (da !== db) return da ? -1 : 1;
    const ra = sa?.requeue ? 1 : 0;
    const rb = sb?.requeue ? 1 : 0;
    if (ra !== rb) return rb - ra;
    if (!da && !db) {
      const cmp = (sa?.dueDate || "").localeCompare(sb?.dueDate || "");
      if (cmp !== 0) return cmp;
    }
    const ta = typeWeight[a.type] ?? 9;
    const tb = typeWeight[b.type] ?? 9;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });
}

export function computeDeckStats(cards, progressMap = {}, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  let due = 0;
  let mastered = 0;
  let reviewedToday = 0;
  for (const c of cards) {
    const st = progressMap[c.id];
    if (isCardDue(st, today)) due++;
    if (st && !st.requeue && Number(st.intervalDays || 0) >= 6) mastered++;
    if (st && st.lastReviewed === today) reviewedToday++;
  }
  return { total: cards.length, due, mastered, reviewedToday };
}

export function formatTrackLog({ subject, topic, platform = "Daily Brief", error, action }) {
  const clean = (v, fb) => String(v || fb).replace(/[|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return `[TRACK | Subject: ${clean(subject, "General")} | Topic: ${clean(topic, "Practice")} | Platform: ${clean(platform, "Daily Brief")} | Error: ${clean(error, "Needs review")} | Action: ${clean(action, "Drill 5s trigger")}]`;
}

export function evaluateQuizAttempt(items, answersMap = {}, timingsMap = {}, slowThresholdSec = 45) {
  let attempted = 0;
  let correct = 0;
  let totalSec = 0;
  const details = [];
  const trackLogs = [];

  for (const item of items) {
    const picked = answersMap[item.id] || "";
    const elapsedSec = Number(timingsMap[item.id] || 0);
    if (picked) {
      attempted++;
      totalSec += elapsedSec;
      const isCorrect = item.correctKey ? picked === item.correctKey : false;
      if (isCorrect) correct++;
      const isSlow = elapsedSec > slowThresholdSec;
      if (!isCorrect || isSlow) {
        const errTxt = !isCorrect
          ? `Picked (${picked}), expected (${item.correctKey || "?"}) in ${elapsedSec.toFixed(1)}s`
          : `Solved slowly (${elapsedSec.toFixed(1)}s > ${slowThresholdSec}s)`;
        trackLogs.push(
          formatTrackLog({
            subject: item.subjectLabel || subjectLabel(item.subject),
            topic: item.title,
            platform: "Daily Practice Brief",
            error: errTxt,
            action: item.trigger || `Review ${item.label} thought process`,
          })
        );
      }
      details.push({ id: item.id, picked, expected: item.correctKey, isCorrect, elapsedSec, isSlow });
    }
  }

  return {
    total: items.length,
    attempted,
    correct,
    accuracyPct: attempted > 0 ? Math.round((correct / attempted) * 100) : 0,
    totalSec: Number(totalSec.toFixed(1)),
    avgSec: attempted > 0 ? Number((totalSec / attempted).toFixed(1)) : 0,
    details,
    trackLogs,
  };
}

const STUDIO_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "your", "when",
  "what", "which", "where", "how", "why", "who", "are", "was", "were", "have",
  "has", "had", "not", "but", "about", "part", "chapter", "distilled", "daily",
  "practice", "brief", "drill", "question", "pattern", "analysis", "study",
]);

function cleanStudioSearchTokens(raw = "", maxWords = 8) {
  const tokens = String(raw || "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-zA-Z0-9.%/-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const picked = [];
  const seen = new Set();
  for (const tok of tokens) {
    const clean = tok.replace(/^[./-]+|[./-]+$/g, "");
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (clean.length < 2 || STUDIO_STOPWORDS.has(low) || seen.has(low)) continue;
    seen.add(low);
    picked.push(clean);
    if (picked.length >= Math.max(1, Number(maxWords) || 8)) break;
  }
  return picked.join(" ");
}

export function normalizeStudioSearchSubject(raw = "") {
  const low = String(raw || "").trim().toLowerCase();
  if (!low) return "all-study";
  if (low === "general awareness" || low === "general-awareness" || low === "ga") return "general-awareness";
  if (low === "maths" || low === "quant" || low === "quantitative aptitude") return "maths";
  if (low === "reasoning") return "reasoning";
  if (low === "english") return "english";
  if (["all", "all-study", "miscellaneous"].includes(low)) return low;
  return inferSubjectFromText(low);
}

export function resolveStudioRetrievalConfig(input = {}) {
  const kind = String(input?.kind || "quiz_item").trim();
  const isSpeedDrill = kind === "calc_summary" || kind === "speed_drill";
  const explicitSubject = input?.subject ? normalizeStudioSearchSubject(input.subject) : "";
  const fallbackSubj = isSpeedDrill
    ? "maths"
    : inferSubjectFromText(
        `${input?.title || ""} ${input?.topic || ""} ${input?.front || ""} ${input?.promptMarkdown || ""}`
      );
  const subject = explicitSubject && explicitSubject !== "all-study"
    ? explicitSubject
    : fallbackSubj || "all-study";

  let intent = "studio_remediate";
  let intentLabel = "Trap Remediation";
  if (isSpeedDrill) {
    intent = "studio_problems";
    intentLabel = "Speed & Shortcut Drills";
  } else if (subject === "general-awareness" || kind === "quiz_ga") {
    intent = "studio_verify_ga";
    intentLabel = "GA Fact Verify";
  }

  const explicitOutcome = String(input?.outcomeFilter || "").trim().toUpperCase();
  const inferredWeak =
    kind === "quiz_batch_summary" ||
    Boolean(input?.isWeak) ||
    String(input?.type || "").toLowerCase() === "mistake" ||
    Boolean(input?.missed);
  const outcomeFilter = explicitOutcome || (inferredWeak ? "WEAK" : "");

  const rawQueryParts =
    kind === "calc_summary"
      ? [
          input?.presetLabel || "mental math calculation",
          input?.weakestOp ? `${input.weakestOp} shortcut percentage` : "speed shortcut",
        ]
      : kind === "quiz_batch_summary"
        ? (Array.isArray(input?.items) ? input.items.slice(0, 4).map(it => it.title || it.label || "") : [])
        : [
            input?.topic || input?.title || "",
            input?.hint || input?.trigger || "",
            input?.front || input?.promptMarkdown || "",
          ];

  const query =
    cleanStudioSearchTokens(rawQueryParts.filter(Boolean).join(" "), 8) ||
    String(input?.topic || input?.title || "SBI PO traps").trim().slice(0, 80);

  return {
    kind,
    subject,
    intent,
    intentLabel,
    outcomeFilter,
    query,
  };
}

