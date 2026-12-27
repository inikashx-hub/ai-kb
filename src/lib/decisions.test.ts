import test from "node:test";
import assert from "node:assert/strict";
import {
  AUDIO_RUBRIC_SPEC,
  DECISIONS_MODEL,
  DecisionsApiError,
  MAX_AUDIO_B64_CHARS,
  buildAudioRubricRequest,
  normalizeAudioMimeType,
  parseAudioRubricAnswers,
  validateBlitzPayload,
  validateSingleAudioPayload,
} from "./decisions.js";

const SAMPLE_B64 = Buffer.from("sbi-po-decisions-audio-bytes-0123456789").toString("base64");

test("DecisionsApiError preserves statusCode and message", () => {
  const err = new DecisionsApiError("Upstream failure", 503);
  assert.ok(err instanceof Error);
  assert.equal(err.statusCode, 503);
  assert.equal(err.message, "Upstream failure");

  const def = new DecisionsApiError("Default status");
  assert.equal(def.statusCode, 502);
});

test("normalizeAudioMimeType normalizes parameters, casing, and rejects unsupported types", () => {
  assert.equal(normalizeAudioMimeType("  AUDIO/MP4 ; codecs=mp4a.40.2 "), "audio/mp4");
  assert.equal(normalizeAudioMimeType("audio/flac"), "audio/flac");
  assert.equal(normalizeAudioMimeType("video/mp4"), "");
  assert.equal(normalizeAudioMimeType(null), "");
});

test("validateSingleAudioPayload rejects non-objects, oversized base64, and normalizes timing bounds", () => {
  assert.equal(validateSingleAudioPayload(null).status, 400);
  assert.equal(validateSingleAudioPayload([]).status, 400);

  const shortAudio = validateSingleAudioPayload({
    prompt: "Explain CASA ratio.",
    mimeType: "audio/webm",
    audioB64: "AAAA",
  });
  assert.equal(shortAudio.ok, false);
  assert.equal(shortAudio.status, 400);

  const oversized = validateSingleAudioPayload({
    prompt: "Explain CASA ratio.",
    mimeType: "audio/webm",
    audioB64: "A".repeat(MAX_AUDIO_B64_CHARS + 1),
  });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.status, 413);

  const outOfRangeTiming = validateSingleAudioPayload({
    title: "   ",
    prompt: "  Why SBI PO?  ",
    mimeType: "audio/wav",
    audioB64: SAMPLE_B64,
    onsetDelaySec: 999,
    durationSec: -5,
    initiationFocus: 0,
  });
  assert.equal(outOfRangeTiming.ok, true);
  assert.equal(outOfRangeTiming.value?.title, "Interview Drill");
  assert.equal(outOfRangeTiming.value?.prompt, "Why SBI PO?");
  assert.equal(outOfRangeTiming.value?.onsetDelaySec, null);
  assert.equal(outOfRangeTiming.value?.durationSec, null);
  assert.equal(outOfRangeTiming.value?.initiationFocus, false);
});

test("validateBlitzPayload prefixes failing clip index and propagates initiationFocus", () => {
  assert.equal(validateBlitzPayload("bad").status, 400);

  const partialBad = validateBlitzPayload({
    initiationFocus: true,
    clips: [
      { prompt: "Q1", mimeType: "audio/webm", audioB64: SAMPLE_B64 },
      { prompt: "", mimeType: "audio/webm", audioB64: SAMPLE_B64 },
    ],
  });
  assert.equal(partialBad.ok, false);
  assert.equal(partialBad.status, 400);
  assert.match(partialBad.error || "", /^Clip 2:/);

  const ok = validateBlitzPayload({
    initiationFocus: true,
    clips: [{ prompt: "Q1", mimeType: "audio/ogg", audioB64: SAMPLE_B64 }],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value?.clips[0].initiationFocus, true);
});

test("buildAudioRubricRequest includes metadata JSON and all configured rubric questions", () => {
  const checked = validateSingleAudioPayload({
    title: "Priority Sector Lending",
    prompt: "What are PSL targets for domestic banks?",
    mimeType: "audio/mpeg",
    audioB64: SAMPLE_B64,
    onsetDelaySec: 0.456,
    durationSec: 22.34,
    initiationFocus: false,
  });
  assert.ok(checked.value);
  const req = buildAudioRubricRequest(checked.value);
  assert.equal(req.model, DECISIONS_MODEL);
  assert.deepEqual(Object.keys(req.questions), Object.keys(AUDIO_RUBRIC_SPEC));
  assert.match(req.input[0].text || "", /"measured_onset_delay_sec":0\.46/);
  assert.equal(req.input[1].data, SAMPLE_B64);
});

test("parseAudioRubricAnswers handles score clamping, empty probabilities, and missing checks", () => {
  assert.throws(
    () =>
      parseAudioRubricAnswers({
        answers: {
          initiation_clarity: { type: "score", score: 3 },
          structure_obq_prep: { type: "score", score: 3 },
          domain_sharpness: { type: "score", score: 3 },
          excessive_fillers: { type: "noul", noul: 0.2 },
        },
      }),
    (err: unknown) =>
      err instanceof DecisionsApiError &&
      err.statusCode === 502 &&
      /direct_answer_first/.test(err.message)
  );

  const clamped = parseAudioRubricAnswers({
    answers: {
      initiation_clarity: { type: "score", score: 99 },
      structure_obq_prep: { type: "score", score: -2 },
      domain_sharpness: { type: "score", score: 2, probabilities: { "2": 0.7 }, legend: { "2": "Adequate" } },
      excessive_fillers: { type: "noul", noul: 0.55 },
      direct_answer_first: { type: "noul", noul: 0.54 },
    },
  });
  assert.equal(clamped.dimensions.initiation_clarity.score5, 5);
  assert.equal(clamped.dimensions.initiation_clarity.topLevelIndex, null);
  assert.equal(clamped.dimensions.structure_obq_prep.score5, 1);
  assert.equal(clamped.dimensions.domain_sharpness.topLevelIndex, 2);
  assert.equal(clamped.dimensions.domain_sharpness.topLevelLabel, "Adequate");
  assert.equal(clamped.checks.excessive_fillers.detected, true);
  assert.equal(clamped.checks.direct_answer_first.detected, false);
});
