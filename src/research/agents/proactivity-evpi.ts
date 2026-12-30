import {
  normalizeProactivityCalibration,
  normalizeStudyTelemetrySnapshot,
} from "./proactivity-signals.js";
import { evaluateClarificationNeed } from "./proactivity-triage.js";

export interface EvpiClarificationChoice {
  id: string;
  label: string;
  description: string;
  argsPatch: Record<string, unknown>;
  isDefault?: boolean;
}

export interface AssessQueryClarificationEvpiOptions {
  queryText?: string;
  topicScope?: string;
  domainPack?: { id?: string; [key: string]: unknown } | null;
  toolsEnabled?: boolean;
  threadRole?: string;
  isAutonomous?: boolean;
  isBackground?: boolean;
  clarificationResolved?: boolean;
  priorTurnsCount?: number;
  lastAssistantAskedQuestion?: boolean;
  hasSleepDirectServe?: boolean;
  knowledgeGraphContext?: string;
  codingSessionActive?: boolean;
}

export function assessQueryClarificationEvpi({
  queryText = '',
  topicScope = '',
  domainPack = null,
  toolsEnabled = true,
  threadRole = 'worker',
  isAutonomous = false,
  isBackground = false,
  clarificationResolved = false,
  priorTurnsCount = 0,
  lastAssistantAskedQuestion = false,
  hasSleepDirectServe = false,
  knowledgeGraphContext = '',
  codingSessionActive = false,
}: AssessQueryClarificationEvpiOptions = {}): {
  shouldAsk: boolean;
  action: 'ask_kb_wait' | 'act_autonomously';
  reason: string;
  evpi: number;
  ambiguityScore: number;
  infoAsymmetry: number;
  preferenceKind: string;
  question: string;
  detail: string;
  choiceOptions: EvpiClarificationChoice[];
} {
  const emptyResult = (reason: string) => ({
    shouldAsk: false,
    action: 'act_autonomously' as const,
    reason,
    evpi: 0,
    ambiguityScore: 0,
    infoAsymmetry: 0,
    preferenceKind: '',
    question: '',
    detail: '',
    choiceOptions: [] as EvpiClarificationChoice[],
  });

  if (clarificationResolved || isAutonomous || isBackground || threadRole === 'side' || toolsEnabled === false || hasSleepDirectServe) {
    return emptyResult('bypass_gate');
  }

  const cleanQuery = String(queryText || '').trim();
  if (!cleanQuery) return emptyResult('empty_query');
  if (lastAssistantAskedQuestion && Number(priorTurnsCount) > 0) {
    return emptyResult('replying_to_assistant_question');
  }
  if (/^\/(?:btw|diff|dispatch|synthesize)\b/i.test(cleanQuery)) {
    return emptyResult('explicit_slash_command');
  }
  if (/^(?:(?:hi|hello|hey|ok|okay|thanks|thank you|yes|no|sure|cool|done|got it)[\s,!.]*){1,3}$/i.test(cleanQuery)) {
    return emptyResult('trivial_greeting_or_ack');
  }

  // Strip optional /code or /web prefix for intent inspection
  const isCodeCmd = /^\/code\b/i.test(cleanQuery);
  const bodyQuery = cleanQuery.replace(/^\/(?:code|web|test)\b\s*/i, '').trim() || cleanQuery;
  const words = bodyQuery.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  // Explicit constraint / specificity signals (when present, the user already told us how to run)
  const hasFileOrUrl = /(?:[a-z0-9_-]+\.[a-z]{1,6}\b|https?:\/\/|src\/|web\/|server\/|["'`][^"'`]{3,}["'`])/i.test(bodyQuery);
  const hasNumericScope = /\b\d+\s*(?:questions?|mcqs?|drills?|examples?|steps?|days?|hours?|items?|minutes?|sets?|%)\b/i.test(bodyQuery);
  const hasExplicitModeOrFormat =
    /\b(?:prelims|mains|step-by-step|step by step|table|matrix|json|markdown|cheat\s*sheet|flashcards?|formula\s*sheet|diagnos(?:e|is)|audit|hotfix|root\s*cause|unit\s*test|only\s+(?:mcqs?|hints?|formulas?|table|matrix|json|code|brief|summary|steps?)|vs\.?|versus)\b/i.test(
      bodyQuery
    );
  const hasSpecificActionTarget =
    /\b(?:explain|solve|calculate|compute|prove|derive|translate|convert|list)\s+(?:the|how|why|what)\b/i.test(bodyQuery) &&
    wordCount >= 7;

  let specificityReduction = 0;
  if (hasFileOrUrl) specificityReduction += 0.35;
  if (hasNumericScope) specificityReduction += 0.25;
  if (hasExplicitModeOrFormat) specificityReduction += 0.35;
  if (hasSpecificActionTarget) specificityReduction += 0.2;
  if (String(topicScope || '').trim()) specificityReduction += 0.14;
  if (wordCount >= 14) specificityReduction += 0.28;
  else if (wordCount >= 10) specificityReduction += 0.16;

  // Underspecification signals
  const broadIntentRe =
    /\b(?:help|practice|drill|study|review|prepare|improve|summarize|compare|analyze|analyse|plan|fix|debug|refactor|build|create|check|notes|mock|mocks|weak|topics?)\b/i;
  const hasBroadIntent = broadIntentRe.test(bodyQuery);
  const isCodingIntent =
    isCodeCmd ||
    Boolean(codingSessionActive && /\b(?:bug|fix|refactor|test|code|patch|module|endpoint|ui|error|build|lint)\b/i.test(bodyQuery)) ||
    /\b(?:fix\s+(?:the|this)?\s*bug|refactor|code\s+review|debug\s+(?:this|the)?\s*(?:app|issue|error))\b/i.test(bodyQuery);
  const isWorkspaceWriteIntent =
    /\b(?:draft\s+(?:an?\s+)?email|send\s+(?:an?\s+)?email|schedule\s+(?:a\s+)?(?:meeting|study|session|mock|revision|review)|calendar\s+event|save\s+(?:to\s+)?drive)\b/i.test(
      bodyQuery
    );
  const isComparisonOrReviewIntent =
    /\b(?:compare|summarize|summary|review|analyze|analyse|weak\s*(?:area|topic)|mistake|mock|progress|study\s*plan)\b/i.test(bodyQuery);

  let ambiguityScore = 0.22;
  let infoAsymmetry = 0.25;

  if (wordCount <= 3) {
    ambiguityScore = 0.78;
    infoAsymmetry = 0.76;
  } else if (wordCount <= 6 && (hasBroadIntent || isCodingIntent || isComparisonOrReviewIntent || isWorkspaceWriteIntent)) {
    ambiguityScore = 0.72;
    infoAsymmetry = 0.72;
  } else if (wordCount <= 9 && (hasBroadIntent || isCodingIntent || isComparisonOrReviewIntent || isWorkspaceWriteIntent)) {
    ambiguityScore = 0.62;
    infoAsymmetry = 0.65;
  }

  // Knowing-but-Not-Showing (arXiv:2605.25284): injected RAG/KG context spans multiple paths -> don't silently guess
  const kgText = String(knowledgeGraphContext || '').trim();
  if (kgText && !String(topicScope || '').trim() && wordCount <= 9 && !hasExplicitModeOrFormat && !hasFileOrUrl && !hasNumericScope) {
    const kgLines = kgText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.startsWith('-') || l.startsWith('*') || /^\[S\d+\]/.test(l));
    if (kgLines.length >= 2) {
      ambiguityScore = Math.min(0.92, Math.max(ambiguityScore + 0.14, 0.62));
      infoAsymmetry = Math.min(0.92, Math.max(infoAsymmetry + 0.16, 0.66));
    }
  }

  ambiguityScore = Math.max(0, Math.min(1, Number((ambiguityScore - specificityReduction).toFixed(3))));
  infoAsymmetry = Math.max(0, Math.min(1, Number((infoAsymmetry - specificityReduction * 0.7).toFixed(3))));

  const reversibility = isCodingIntent || isWorkspaceWriteIntent ? 'costly' : 'multi_step';
  const evalOut = evaluateClarificationNeed({
    ambiguityScore,
    reversibility,
    infoAsymmetry,
    expectedSteps: isCodingIntent ? 5 : 4,
  });

  if (evalOut.action !== 'ask_kb_wait') {
    return {
      shouldAsk: false,
      action: 'act_autonomously',
      reason: evalOut.reason,
      evpi: evalOut.evpi,
      ambiguityScore,
      infoAsymmetry,
      preferenceKind: '',
      question: '',
      detail: '',
      choiceOptions: [],
    };
  }

  const packId = String(domainPack?.id || '').toLowerCase();
  const shortTopic = bodyQuery.slice(0, 48);
  let preferenceKind = 'evpi_study_scope';
  let question = `Before searching your KB on "${shortTopic}", which focus fits best?`;
  let detail = 'Quick 1-tap check before multi-step KB search — pick the depth & format you want.';
  let choiceOptions: EvpiClarificationChoice[] = [];

  if (isCodingIntent || packId.includes('coding')) {
    preferenceKind = 'evpi_coding_scope';
    question = `Before running worktree tools on "${shortTopic}", how should I approach this?`;
    detail = 'Pick scope first so the coding agent avoids unnecessary multi-file edits.';
    choiceOptions = [
      {
        id: 'evpi_code_diagnose',
        label: 'Diagnose Root Cause Only',
        description: 'Inspect files & diagnostics without modifying code yet',
        isDefault: true,
        argsPatch: {
          depth: 'diagnose',
          preferArtifact: false,
          promptDirective: 'Inspect the relevant files and diagnostics first, explain the root cause with exact line citations, and do NOT modify files yet.',
        },
      },
      {
        id: 'evpi_code_minimal_fix',
        label: 'Targeted Minimal Patch',
        description: 'Apply the smallest safe fix + run verification checks',
        argsPatch: {
          depth: 'patch',
          preferArtifact: false,
          promptDirective: 'Locate the root cause, apply the smallest surgical fix, and run diagnostics/tests to verify.',
        },
      },
      {
        id: 'evpi_code_audit_tests',
        label: 'Full Audit + Tests',
        description: 'Trace edge cases, fix, and add or update unit tests',
        argsPatch: {
          depth: 'deep',
          preferArtifact: false,
          promptDirective: 'Audit edge cases across callers, apply the fix, add/update tests, and verify lint + test checks.',
        },
      },
    ];
  } else if (isWorkspaceWriteIntent) {
    preferenceKind = 'evpi_workspace_scope';
    question = `Before drafting or scheduling "${shortTopic}", which mode do you prefer?`;
    detail = 'Clarify output style before calling Workspace tools.';
    choiceOptions = [
      {
        id: 'evpi_ws_draft',
        label: 'Prepare Editable Draft',
        description: 'Draft cleanly here first before any Workspace write',
        isDefault: true,
        argsPatch: {
          depth: 'concise',
          preferArtifact: false,
          promptDirective: 'Prepare a crisp editable draft first and pause for confirmation before writing to Workspace.',
        },
      },
      {
        id: 'evpi_ws_context',
        label: 'Check Calendar/Inbox First',
        description: 'Read recent Workspace context to ground details before acting',
        argsPatch: {
          depth: 'grounded',
          preferArtifact: false,
          promptDirective: 'Read relevant Workspace Calendar/Gmail/Tasks context first, then propose exact fields.',
        },
      },
    ];
  } else if (isComparisonOrReviewIntent || packId.includes('research')) {
    preferenceKind = 'evpi_review_format';
    question = `How should I structure "${shortTopic}"?`;
    detail = 'Pick output shape so KB retrieval targets the right evidence.';
    choiceOptions = [
      {
        id: 'evpi_rev_brief',
        label: 'Concise Action Brief',
        description: 'Top weak spots + 3 immediate next steps in under 1 min',
        isDefault: true,
        argsPatch: {
          depth: 'concise',
          preferArtifact: false,
          promptDirective: 'Give a crisp executive brief of top findings and 3 concrete next actions grounded in [S#] citations.',
        },
      },
      {
        id: 'evpi_rev_matrix',
        label: 'Comparison Table Artifact',
        description: 'Structured side-by-side markdown/HTML table for quick review',
        argsPatch: {
          depth: 'structured',
          preferArtifact: true,
          promptDirective: 'Retrieve KB & mistake radar evidence and produce a structured comparison table inside <kb-artifact>.',
        },
      },
      {
        id: 'evpi_rev_deep',
        label: 'Full Diagnostic + Drills',
        description: 'Trace recurring mistake patterns and generate 3 targeted drills',
        argsPatch: {
          depth: 'deep',
          preferArtifact: true,
          promptDirective: 'Analyze recurring mistake history and mastery gaps in depth, then generate 3 targeted practice drills.',
        },
      },
    ];
  } else {
    // Default study / KB pack choices (Prelims/Concise vs Drills vs Mains/Deep)
    const isBankingOrExam = !packId || packId.includes('sbi') || packId.includes('exam') || packId.includes('study');
    choiceOptions = [
      {
        id: 'evpi_study_concept',
        label: isBankingOrExam ? 'Concept + Prelims Traps' : 'Concise Concept Brief',
        description: 'Core rules, shortcuts & top exam traps grounded in KB',
        isDefault: true,
        argsPatch: {
          depth: 'concise',
          preferArtifact: false,
          promptDirective: 'Focus on crisp core concepts, formulas/shortcuts, and common traps from the KB with [S#] citations.',
        },
      },
      {
        id: 'evpi_study_drills',
        label: '3 Timed Practice Drills',
        description: 'Hands-on questions with step-by-step solutions',
        argsPatch: {
          depth: 'drill',
          preferArtifact: true,
          promptDirective: 'Generate 3 targeted practice drills with difficulty progression and step-by-step solutions grounded in the KB.',
        },
      },
      {
        id: 'evpi_study_deep',
        label: isBankingOrExam ? 'Mains-Level Deep Dive' : 'Full Mastery Synthesis',
        description: 'Multi-source KB synthesis + weak-area check',
        argsPatch: {
          depth: 'deep',
          preferArtifact: true,
          promptDirective: 'Run a thorough multi-source KB + weak-radar synthesis at Mains/advanced depth with edge-case examples.',
        },
      },
    ];
  }

  return {
    shouldAsk: true,
    action: 'ask_kb_wait',
    reason: evalOut.reason,
    evpi: evalOut.evpi,
    ambiguityScore,
    infoAsymmetry,
    preferenceKind,
    question,
    detail,
    choiceOptions,
  };
}

export function applyEvpiChoiceToTurnParams({
  choice = null,
  choiceId = '',
  pendingAction = null,
  promptText = '',
  topicScope = '',
  preferArtifact = false,
}: {
  choice?: Partial<EvpiClarificationChoice> | null;
  choiceId?: string;
  pendingAction?: { choiceOptions?: EvpiClarificationChoice[] } | null;
  promptText?: string;
  topicScope?: string;
  preferArtifact?: boolean;
} = {}) {
  const options: EvpiClarificationChoice[] = Array.isArray(pendingAction?.choiceOptions)
    ? pendingAction.choiceOptions
    : [];
  const cleanId = String(choiceId || choice?.id || '').trim();
  const resolvedChoice =
    choice && typeof choice === 'object'
      ? choice
      : options.find(o => o.id === cleanId || o.label === cleanId) || options[0] || null;
  const patch = resolvedChoice?.argsPatch && typeof resolvedChoice.argsPatch === 'object' ? resolvedChoice.argsPatch : {};
  const label = String(resolvedChoice?.label || cleanId || 'Selected preference').trim();
  const directive = String(patch.promptDirective || resolvedChoice?.description || '').trim();
  const basePrompt = String(promptText || '').trim();
  const note = directive ? `[Clarification Choice: ${label} — ${directive}]` : `[Clarification Choice: ${label}]`;
  const augmentedPrompt = basePrompt ? `${basePrompt}\n\n${note}` : note;

  return {
    applied: Boolean(resolvedChoice),
    selectedOption: resolvedChoice,
    augmentedPrompt,
    topicScope: typeof patch.topicScope === 'string' && patch.topicScope ? patch.topicScope : String(topicScope || ''),
    preferArtifact: typeof patch.preferArtifact === 'boolean' ? patch.preferArtifact : Boolean(preferArtifact),
    depth: String(patch.depth || ''),
  };
}

/**
 * Derive an AeroSketch longitudinal observation vector from workspace study telemetry
 * and current quota summary.
 */
export function summarizeTelemetryForAeroSketch({
  telemetry = {},
  quotaSummary = null,
  queryHardness = 0.45,
  retrievalLatencyMs = 0,
  tsMs = Date.now(),
}: {
  telemetry?: Record<string, unknown>;
  quotaSummary?: { peakRatio?: unknown } | null;
  queryHardness?: number;
  retrievalLatencyMs?: number;
  tsMs?: number;
} = {}) {
  const norm = normalizeStudyTelemetrySnapshot(telemetry, tsMs);
  const mocks = Array.isArray(norm.mocks) ? norm.mocks : [];
  const mistakes = Array.isArray(norm.mistakes) ? norm.mistakes : [];
  const finiteMockAccs = mocks
    .map((m: { accuracyPct?: unknown }) => Number(m?.accuracyPct))
    .filter((v) => Number.isFinite(v))
    .map((v) => Math.max(0, Math.min(100, v)));
  const avgMockAcc = finiteMockAccs.length
    ? finiteMockAccs.reduce((acc, v) => acc + v, 0) / finiteMockAccs.length
    : null;
  const mockErrorRate = avgMockAcc !== null ? Math.max(0, Math.min(1, (100 - avgMockAcc) / 100)) : 0;
  const tagErrorRate = Math.min(1, mistakes.length / 20);
  const mistakeRate = avgMockAcc !== null
    ? Number((mockErrorRate * 0.65 + tagErrorRate * 0.35).toFixed(4))
    : Number(tagErrorRate.toFixed(4));

  const primaryTopic = norm.topTopics?.[0] as string | { topic?: unknown; subject?: unknown } | undefined;
  const topicLabel = typeof primaryTopic === 'string'
    ? primaryTopic
    : String(primaryTopic?.topic || primaryTopic?.subject || '').slice(0, 80);

  const qPeak = Number(quotaSummary?.peakRatio ?? 0);
  const quotaPressure = Math.max(0, Math.min(1, Number.isFinite(qPeak) ? qPeak : 0));

  return {
    tsMs: Math.trunc(Number(tsMs) || Date.now()),
    mistakeRate,
    queryHardness: Math.max(0, Math.min(1, Number(queryHardness) || 0)),
    retrievalLatencyMs: Math.max(0, Number(retrievalLatencyMs) || 0),
    budgetUtil: Math.min(1, (norm.dueCards || 0) / 40),
    quotaPressure,
    selectivityInv: 0,
    topic: topicLabel,
    source: 'proactive_telemetry',
  };
}

/**
 * Feedback-Driven Adaptive Timing with Lightweight State Bounds (arXiv:2511.18842):
 * Computes a bounded dwell delay (ms) before surfacing a boundary nudge using
 * recent acceptance/dismissal feedback, consecutive dismissals, and posture.
 */
export function computeAdaptiveNudgeDelayMs(
  calibration: Record<string, unknown> = {},
  { minMs = 450, baseMs = 950, maxMs = 5500 }: { minMs?: number; baseMs?: number; maxMs?: number } = {}
): number {
  const cal = normalizeProactivityCalibration(calibration);
  const rawMin = Number(minMs);
  const rawMax = Number(maxMs);
  const rawBase = Number(baseMs);
  const lo = Math.max(200, Number.isFinite(rawMin) ? rawMin : 450);
  const hi = Math.max(lo, Number.isFinite(rawMax) ? rawMax : 5500);
  const base = Math.max(lo, Math.min(hi, Number.isFinite(rawBase) ? rawBase : 950));

  const totalFeedback = cal.acceptedCount + cal.deferredCount + cal.dismissedCount;
  const smoothedAcceptance = (cal.acceptedCount + 1.5) / (totalFeedback + 3);
  // Logistic-style bounded adjustment around neutral 0.5 acceptance
  const feedbackLogit = Math.log(smoothedAcceptance / Math.max(0.01, 1 - smoothedAcceptance));
  const acceptanceScale = Math.max(0.55, Math.min(1.65, 1 - feedbackLogit * 0.28));

  const postureMult = cal.posture === 'proactive' ? 0.65 : cal.posture === 'conservative' ? 1.45 : 1.0;
  const dismissalPenalty = Math.min(2.2, 1 + cal.consecutiveDismissals * 0.32);
  const rawDelay = base * acceptanceScale * cal.interruptionSensitivity * postureMult * dismissalPenalty;

  return Math.round(Math.max(lo, Math.min(hi, rawDelay)));
}

const ACTIVE_FOCUS_STATES = new Set(['active_quiz', 'active_calc', 'active_voice', 'chat_streaming']);
const BOUNDARY_EVENT_KINDS = new Set([
  'chat_turn_complete',
  'quiz_summary',
  'quiz_completed',
  'calc_summary',
  'flashcards_cleared',
  'voice_completed',
  'mode_return_home',
]);

/**
 * Workflow-Boundary Gating (arXiv:2601.10253):
 * Suppresses mid-task interruptions and only emits boundary triggers when transitioning
 * out of an active focus state or landing on an explicit completion boundary.
 */
export function detectWorkflowBoundaryTransition({
  prevFocusState = 'idle',
  nextFocusState = 'idle',
  eventKind = '',
  calibration = {},
}: {
  prevFocusState?: string;
  nextFocusState?: string;
  eventKind?: string;
  calibration?: Record<string, unknown>;
} = {}) {
  const cal = normalizeProactivityCalibration(calibration);
  const prev = String(prevFocusState || 'idle').trim() || 'idle';
  const next = cal.dndEnabled ? 'dnd' : (String(nextFocusState || 'idle').trim() || 'idle');
  const kind = String(eventKind || '').trim().toLowerCase();
  const dwellDelayMs = computeAdaptiveNudgeDelayMs(cal);

  if (cal.dndEnabled || next === 'dnd') {
    return {
      isBoundary: false,
      boundaryKind: '',
      suppressReason: 'dnd_active',
      dwellDelayMs,
    };
  }

  if (ACTIVE_FOCUS_STATES.has(next)) {
    return {
      isBoundary: false,
      boundaryKind: '',
      suppressReason: `mid_task_${next}`,
      dwellDelayMs,
    };
  }

  if (ACTIVE_FOCUS_STATES.has(prev) && next === 'idle') {
    const resolvedKind =
      kind ||
      (prev === 'active_quiz'
        ? 'quiz_completed'
        : prev === 'active_calc'
          ? 'calc_summary'
          : prev === 'active_voice'
            ? 'voice_completed'
            : 'chat_turn_complete');
    return {
      isBoundary: true,
      boundaryKind: resolvedKind,
      suppressReason: '',
      dwellDelayMs,
    };
  }

  if (BOUNDARY_EVENT_KINDS.has(kind)) {
    return {
      isBoundary: true,
      boundaryKind: kind,
      suppressReason: '',
      dwellDelayMs,
    };
  }

  return {
    isBoundary: false,
    boundaryKind: '',
    suppressReason: 'no_boundary_transition',
    dwellDelayMs,
  };
}

/**
 * Build a normalized local studyState snapshot from client Studio/Quiz/Calc/SM-2 state
 * so workflow-boundary proactivity works offline without extra server round-trips.
 */
export function buildLocalStudyStateSnapshot({
  quizItems = [],
  quizState = {},
  calcStore = {},
  dueCards = 0,
  recentPracticedTopics = {},
  ingestedEvents = [],
  domainPack = null,
  nowMs = Date.now(),
}: {
  quizItems?: Array<{ id?: string; correctKey?: string; subject?: string; title?: string; topic?: string; label?: string }>;
  quizState?: { answers?: Record<string, unknown>; checked?: Record<string, unknown>; timings?: Record<string, unknown> };
  calcStore?: { recentSessions?: Array<{ accuracyPct?: unknown; presetId?: string; mode?: string }> };
  dueCards?: number;
  recentPracticedTopics?: Record<string, number>;
  ingestedEvents?: unknown[];
  domainPack?: { id?: string; [key: string]: unknown } | null;
  nowMs?: number;
} = {}) {
  const items = Array.isArray(quizItems) ? quizItems : [];
  const answers = quizState?.answers && typeof quizState.answers === 'object' ? quizState.answers : {};
  const checked = quizState?.checked && typeof quizState.checked === 'object' ? quizState.checked : {};
  const timings = quizState?.timings && typeof quizState.timings === 'object' ? quizState.timings : {};

  const mistakes: Array<{ subject: string; topic: string; tag: string; note: string }> = [];
  for (const it of items) {
    if (!it?.id || !checked[it.id]) continue;
    const ans = answers[it.id];
    const isWrong = it.correctKey ? ans !== it.correctKey : ans === 'SELF_MISS';
    const isSlow = Number(timings[it.id] || 0) > 45;
    if (isWrong || isSlow) {
      mistakes.push({
        subject: String(it.subject || 'General').slice(0, 60),
        topic: String(it.title || it.topic || it.label || 'Brief Item').slice(0, 80),
        tag: isWrong ? 'quiz_miss' : 'slow_solve',
        note: isWrong ? 'Missed in timed brief' : `Slow (${timings[it.id]}s)`,
      });
    }
  }

  const recentCalc = Array.isArray(calcStore?.recentSessions) ? calcStore.recentSessions : [];
  const mocks: Array<{ title: string; section: string; subject: string; weakest_area: string; accuracyPct: number }> = [];
  const calcHistory: Array<{ mode: string; topic: string; accuracyPct: number }> = [];
  for (const ses of recentCalc.slice(0, 8)) {
    const acc = Number(ses?.accuracyPct ?? 100);
    const presetLabel = String(ses?.presetId || 'Speed Arithmetic').slice(0, 60);
    calcHistory.push({
      mode: String(ses?.mode || 'Calc').slice(0, 40),
      topic: presetLabel,
      accuracyPct: acc,
    });
    if (Number.isFinite(acc) && acc < 75) {
      mocks.push({
        title: `Quant Sectional Mock (${presetLabel})`,
        section: 'Quant',
        subject: 'Quant',
        weakest_area: 'Speed Arithmetic',
        accuracyPct: acc,
      });
      mistakes.push({
        subject: 'Quant',
        topic: `Quant Speed Arithmetic (${presetLabel})`,
        tag: 'calc_accuracy_dip',
        note: `Rapid Calc accuracy ${Math.round(acc)}%`,
      });
    }
  }

  let nextMilestoneDays = 0;
  let milestoneLabel = '';
  const milestones = Array.isArray(domainPack?.milestones) ? domainPack.milestones : [];
  for (const m of milestones) {
    const ms = Date.parse(m?.targetDateIso || '');
    if (Number.isFinite(ms) && ms > nowMs) {
      const days = Math.ceil((ms - nowMs) / 86_400_000);
      if (!nextMilestoneDays || days < nextMilestoneDays) {
        nextMilestoneDays = days;
        milestoneLabel = String(m?.label || m?.shortLabel || '').slice(0, 80);
      }
    }
  }

  return {
    mistakes,
    mocks,
    calcHistory,
    dueCards: Number.isFinite(Number(dueCards)) ? Math.max(0, Number(dueCards)) : 0,
    pendingReviews: Number.isFinite(Number(dueCards)) ? Math.max(0, Number(dueCards)) : 0,
    nextMilestoneDays,
    prelimsDays: nextMilestoneDays,
    milestoneLabel,
    historySignals: {
      recentPracticedTopics: recentPracticedTopics && typeof recentPracticedTopics === 'object' ? recentPracticedTopics : {},
    },
    ingestedEvents: Array.isArray(ingestedEvents) ? ingestedEvents : [],
  };
}

// ---------------------------------------------------------------------------
// Step 6: Socratic "Productive Friction" (arXiv:2506.13358 & arXiv:2410.04596)
// ---------------------------------------------------------------------------

