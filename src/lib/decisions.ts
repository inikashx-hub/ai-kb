export const DECISIONS_MODEL = "gemini-decision-1" as const;

export const ALLOWED_AUDIO_MIME_TYPES = new Set<string>([
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "audio/aac",
  "audio/flac",
]);

export const MAX_AUDIO_B64_CHARS = 24 * 1024 * 1024;
export const MAX_BLITZ_CLIPS = 6;

export interface ScoreCriterionSpec {
  label: string;
  type: "score";
  instructions: string;
  criteria: string[];
}

export interface BinaryCriterionSpec {
  label: string;
  type: "noul";
  instructions: string;
  criteria: {
    true_description: string;
    false_description: string;
  };
}

export type AudioRubricCriterionSpec = ScoreCriterionSpec | BinaryCriterionSpec;

export const AUDIO_RUBRIC_SPEC: Record<string, AudioRubricCriterionSpec> = {
  initiation_clarity: {
    label: "First-5s Initiation",
    type: "score",
    instructions:
      "Rate the candidate's vocal initiation and opening fluency against the prompt and measured onset latency (0 = freeze/unintelligible, 4 = instant confident opener).",
    criteria: [
      "No coherent start: long dead silence, freeze, or completely unintelligible response.",
      "Severe hesitation: delayed opening (>2.5s), repeated 'umm/uhh', or restarts before forming the first point.",
      "Tentative start: begins understandably within ~1.5-2.5s but uses mild filler or vague throat-clearing.",
      "Prompt confident start: begins within ~1s with a clear opening sentence and minimal hesitation.",
      "Instant executive opener: speaks immediately (<0.8s) with a crisp, poised, direct thesis sentence.",
    ],
  },
  structure_obq_prep: {
    label: "O-B-Q / P-R-E-P Structure",
    type: "score",
    instructions:
      "Rate how clearly the spoken response follows a structured SBI PO interview framework such as O-B-Q or P-R-E-P (0 = disorganized, 4 = crisp structured arc).",
    criteria: [
      "Disorganized: rambling or single-word fragments with no logical frame.",
      "Weak structure: jumps between disconnected thoughts without an opening stance or reason.",
      "Partial structure: gives a relevant point or example, but lacks clear O-B-Q or P-R-E-P progression.",
      "Clear structure: states stance, supports with concrete reason/example, and stays focused.",
      "Sharp SBI PO panel structure: crisp Answer-First, O-B-Q, or P-R-E-P arc with tight conclusion.",
    ],
  },
  domain_sharpness: {
    label: "Domain & Reasoning Sharpness",
    type: "score",
    instructions:
      "Rate the banking, situational, or analytical substance of the spoken answer relative to the interview prompt (0 = off-topic/inaccurate, 4 = panel-ready precision).",
    criteria: [
      "Off-topic or factually inaccurate: misses the banking or interview prompt entirely.",
      "Generic platitudes: surface-level claims without banking awareness, ownership, or concrete substance.",
      "Adequate relevance: addresses the prompt sensibly, though lacks specific terminology or crisp examples.",
      "Strong domain clarity: demonstrates accurate banking or role reasoning and concrete supporting detail.",
      "Panel-ready precision: authoritative banking or situational insight, balanced judgment, and concise ownership.",
    ],
  },
  excessive_fillers: {
    label: "Filler / Hesitation Check",
    type: "noul",
    instructions:
      "Does the spoken audio contain noticeable hesitation, long pauses, self-corrections, or verbal fillers ('um', 'uh', 'like', 'basically', 'you know')?",
    criteria: {
      true_description:
        "Noticeable hesitation, long pause, stammer, or repeated filler words appear.",
      false_description:
        "Flow is clean and fluent with minimal or no distracting fillers.",
    },
  },
  direct_answer_first: {
    label: "Direct Answer First",
    type: "noul",
    instructions:
      "Did the candidate answer the core question directly in their opening statement rather than stalling with preamble?",
    criteria: {
      true_description:
        "Opening statement directly addresses the prompt or takes a clear stance.",
      false_description:
        "Candidate stalls, repeats the question, or rambles before reaching the point.",
    },
  },
};

export interface ValidatedAudioPayload {
  prompt: string;
  title: string;
  mimeType: string;
  audioB64: string;
  onsetDelaySec: number | null;
  durationSec: number | null;
  initiationFocus: boolean;
}

export type ValidationResult<T> =
  | { ok: true; value: T; status?: number; error?: string }
  | { ok: false; value?: T; status: number; error: string };

export interface ValidatedBlitzPayload {
  clips: ValidatedAudioPayload[];
  initiationFocus: boolean;
}

export interface AudioRubricDimensionResult {
  key: string;
  label: string;
  rawScore: number;
  score5: number;
  confidence: number;
  topLevelIndex: number | string | null;
  topLevelLabel: string;
  probabilities: Record<string, number>;
}

export interface AudioRubricCheckResult {
  key: string;
  label: string;
  probability: number;
  confidence: number;
  detected: boolean;
}

export interface ParsedAudioRubricResult {
  model: string;
  overallScore5: number;
  recommendedLogScore: number;
  dimensions: Record<string, AudioRubricDimensionResult>;
  checks: Record<string, AudioRubricCheckResult>;
}

export class DecisionsApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function normalizeAudioMimeType(rawMime?: string | null): string {
  const base = String(rawMime || "").split(";")[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIME_TYPES.has(base) ? base : "";
}

export function validateSingleAudioPayload(body: any): ValidationResult<ValidatedAudioPayload> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }

  const prompt = String(body.prompt || "").trim().slice(0, 1200);
  if (!prompt) {
    return { ok: false, status: 400, error: "Missing interview prompt text." };
  }

  const mimeType = normalizeAudioMimeType(body.mimeType || "audio/webm");
  if (!mimeType) {
    return { ok: false, status: 400, error: "Unsupported audio mimeType." };
  }

  const audioB64 = String(body.audioB64 || "").replace(/\s+/g, "");
  if (!audioB64 || audioB64.length < 32) {
    return { ok: false, status: 400, error: "Recorded audio payload is empty or too short." };
  }
  if (audioB64.length > MAX_AUDIO_B64_CHARS) {
    return { ok: false, status: 413, error: "Audio payload exceeds maximum allowed size." };
  }
  if (!/^[A-Za-z0-9+/=_-]+$/.test(audioB64)) {
    return { ok: false, status: 400, error: "Audio payload is not valid base64." };
  }

  const title = String(body.title || "Interview Drill").trim().slice(0, 200) || "Interview Drill";
  const onsetRaw = body.onsetDelaySec;
  const onsetDelaySec =
    typeof onsetRaw === "number" && Number.isFinite(onsetRaw) && onsetRaw >= 0 && onsetRaw <= 120
      ? Number(onsetRaw.toFixed(2))
      : null;

  const durRaw = body.durationSec;
  const durationSec =
    typeof durRaw === "number" && Number.isFinite(durRaw) && durRaw >= 0 && durRaw <= 600
      ? Number(durRaw.toFixed(1))
      : null;

  const initiationFocus = Boolean(body.initiationFocus);

  return {
    ok: true,
    value: {
      prompt,
      title,
      mimeType,
      audioB64,
      onsetDelaySec,
      durationSec,
      initiationFocus,
    },
  };
}

export function validateBlitzPayload(body: any): ValidationResult<ValidatedBlitzPayload> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }
  if (!Array.isArray(body.clips) || body.clips.length === 0) {
    return { ok: false, status: 400, error: "Expected non-empty clips array." };
  }
  if (body.clips.length > MAX_BLITZ_CLIPS) {
    return {
      ok: false,
      status: 400,
      error: `Blitz batch cannot exceed ${MAX_BLITZ_CLIPS} clips.`,
    };
  }

  const initiationFocus = Boolean(body.initiationFocus);
  const normalizedClips: ValidatedAudioPayload[] = [];
  for (let i = 0; i < body.clips.length; i++) {
    const check = validateSingleAudioPayload({
      ...body.clips[i],
      initiationFocus,
    });
    if (!check.ok) {
      return {
        ok: false,
        status: check.status,
        error: `Clip ${i + 1}: ${check.error}`,
      };
    }
    normalizedClips.push(check.value);
  }
  return { ok: true, value: { clips: normalizedClips, initiationFocus } };
}

export function buildAudioRubricRequest(inputSpec: ValidatedAudioPayload) {
  const contextPayload = {
    exam: "SBI PO Interview & Communication",
    drill_title: inputSpec.title,
    interview_prompt: inputSpec.prompt,
    initiation_focus: inputSpec.initiationFocus,
    measured_onset_delay_sec: inputSpec.onsetDelaySec,
    measured_duration_sec: inputSpec.durationSec,
  };

  const questions: Record<string, { type: string; instructions: string; criteria: unknown }> = {};
  for (const [key, qSpec] of Object.entries(AUDIO_RUBRIC_SPEC)) {
    questions[key] = {
      type: qSpec.type,
      instructions: qSpec.instructions,
      criteria: qSpec.criteria,
    };
  }

  return {
    model: DECISIONS_MODEL,
    input: [
      {
        type: "text",
        text:
          "Evaluate this SBI PO candidate audio response strictly against the prompt and measured timing metadata.\n" +
          JSON.stringify(contextPayload) +
          "\n",
      },
      {
        type: "audio",
        data: inputSpec.audioB64,
        mime_type: inputSpec.mimeType,
      },
    ],
    questions,
  };
}

function pickTopProbEntry(
  probabilities?: Record<string, number> | null,
  legend?: Record<string, string> | null
): { levelIndex: number | string | null; levelLabel: string } {
  const entries = Object.entries(probabilities || {});
  if (!entries.length) {
    return { levelIndex: null, levelLabel: "" };
  }
  entries.sort(([, a], [, b]) => Number(b) - Number(a));
  const topKey = entries[0][0];
  return {
    levelIndex: Number.isNaN(Number(topKey)) ? topKey : Number(topKey),
    levelLabel: legend && legend[topKey] ? String(legend[topKey]) : "",
  };
}

export function parseAudioRubricAnswers(
  result: any,
  options: { initiationFocus?: boolean } = {}
): ParsedAudioRubricResult {
  const initiationFocus = Boolean(options.initiationFocus);
  const answers = result && result.answers;
  if (!answers || typeof answers !== "object") {
    const feedback = result && result.prompt_feedback ? JSON.stringify(result.prompt_feedback) : "";
    throw new DecisionsApiError(
      feedback
        ? `Decisions API returned no answers (prompt feedback: ${feedback}).`
        : "Decisions API returned an empty answers object.",
      502
    );
  }

  const requiredScoreKeys = ["initiation_clarity", "structure_obq_prep", "domain_sharpness"] as const;
  const dimensions: Record<string, AudioRubricDimensionResult> = {};
  for (const key of requiredScoreKeys) {
    const ans = answers[key];
    if (!ans || ans.type !== "score" || typeof ans.score !== "number") {
      throw new DecisionsApiError(`Decisions API response missing score dimension '${key}'.`, 502);
    }
    const spec = AUDIO_RUBRIC_SPEC[key] as ScoreCriterionSpec;
    const maxIdx = spec.criteria.length - 1;
    const normalized = Math.max(0, Math.min(1, ans.score / maxIdx));
    const score5 = Number((1 + normalized * 4).toFixed(2));
    const { levelIndex, levelLabel } = pickTopProbEntry(ans.probabilities, ans.legend);
    dimensions[key] = {
      key,
      label: spec.label,
      rawScore: Number(ans.score.toFixed(3)),
      score5,
      confidence: Number((ans.confidence ?? 0).toFixed(3)),
      topLevelIndex: levelIndex,
      topLevelLabel: levelLabel,
      probabilities: ans.probabilities || {},
    };
  }

  const checks: Record<string, AudioRubricCheckResult> = {};
  for (const key of ["excessive_fillers", "direct_answer_first"] as const) {
    const ans = answers[key];
    if (!ans || ans.type !== "noul" || typeof ans.noul !== "number") {
      throw new DecisionsApiError(`Decisions API response missing binary check '${key}'.`, 502);
    }
    checks[key] = {
      key,
      label: AUDIO_RUBRIC_SPEC[key].label,
      probability: Number(ans.noul.toFixed(3)),
      confidence: Number((ans.confidence ?? Math.max(ans.noul, 1 - ans.noul)).toFixed(3)),
      detected: ans.noul >= 0.55,
    };
  }

  const weights = initiationFocus
    ? { initiation_clarity: 0.35, structure_obq_prep: 0.35, domain_sharpness: 0.3 }
    : { initiation_clarity: 0.25, structure_obq_prep: 0.35, domain_sharpness: 0.4 };

  const overallScore5 = Number(
    (
      dimensions.initiation_clarity.score5 * weights.initiation_clarity +
      dimensions.structure_obq_prep.score5 * weights.structure_obq_prep +
      dimensions.domain_sharpness.score5 * weights.domain_sharpness
    ).toFixed(2)
  );

  const recommendedLogScore = Math.max(1, Math.min(5, Math.round(overallScore5)));

  return {
    model: DECISIONS_MODEL,
    overallScore5,
    recommendedLogScore,
    dimensions,
    checks,
  };
}
