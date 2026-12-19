import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_RUBRIC_SPEC,
  DECISIONS_MODEL,
  buildAudioRubricRequest,
  normalizeAudioMimeType,
  parseAudioRubricAnswers,
  validateBlitzPayload,
  validateSingleAudioPayload,
} from './decisions.js';

const SAMPLE_B64 = Buffer.from('test-opus-audio-clip-bytes-0123456789').toString('base64');

test('normalizeAudioMimeType strips codecs and rejects non-audio types', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('AUDIO/MP4'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('text/html'), '');
  assert.equal(normalizeAudioMimeType(''), '');
});

test('validateSingleAudioPayload enforces required prompt, valid base64, and mime allowlist', () => {
  const missingPrompt = validateSingleAudioPayload({ audioB64: SAMPLE_B64, mimeType: 'audio/webm' });
  assert.equal(missingPrompt.ok, false);
  assert.equal(missingPrompt.status, 400);

  const badMime = validateSingleAudioPayload({
    prompt: 'Explain MPC.',
    audioB64: SAMPLE_B64,
    mimeType: 'application/javascript',
  });
  assert.equal(badMime.ok, false);
  assert.equal(badMime.status, 400);

  const badB64 = validateSingleAudioPayload({
    prompt: 'Explain MPC.',
    audioB64: '***not-valid-base64***!!!###$$$',
    mimeType: 'audio/webm',
  });
  assert.equal(badB64.ok, false);
  assert.equal(badB64.status, 400);

  const ok = validateSingleAudioPayload({
    title: 'MPC Drill',
    prompt: 'Explain repo rate transmission.',
    mimeType: 'audio/webm;codecs=opus',
    audioB64: SAMPLE_B64,
    onsetDelaySec: 0.72,
    durationSec: 18.4,
    initiationFocus: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.mimeType, 'audio/webm');
  assert.equal(ok.value.onsetDelaySec, 0.72);
  assert.equal(ok.value.durationSec, 18.4);
  assert.equal(ok.value.initiationFocus, true);
});

test('validateBlitzPayload rejects empty or oversized batches', () => {
  assert.equal(validateBlitzPayload({ clips: [] }).ok, false);
  const seven = Array.from({ length: 7 }, (_, i) => ({
    prompt: `Q${i + 1}`,
    mimeType: 'audio/webm',
    audioB64: SAMPLE_B64,
  }));
  assert.equal(validateBlitzPayload({ clips: seven }).ok, false);

  const two = validateBlitzPayload({
    initiationFocus: false,
    clips: seven.slice(0, 2),
  });
  assert.equal(two.ok, true);
  assert.equal(two.value.clips.length, 2);
});

test('buildAudioRubricRequest builds valid v1beta Decisions payload without empty criteria', () => {
  const checked = validateSingleAudioPayload({
    title: 'Repo Cut',
    prompt: 'How do you handle customer objection at counter?',
    mimeType: 'audio/webm;codecs=opus',
    audioB64: SAMPLE_B64,
    onsetDelaySec: 1.1,
    durationSec: 14.0,
    initiationFocus: true,
  });
  const req = buildAudioRubricRequest(checked.value);
  assert.equal(req.model, DECISIONS_MODEL);
  assert.equal(req.input.length, 2);
  assert.equal(req.input[0].type, 'text');
  assert.ok(req.input[0].text.endsWith('\n'));
  assert.equal(req.input[1].type, 'audio');
  assert.equal(req.input[1].mime_type, 'audio/webm');

  for (const [k, q] of Object.entries(req.questions)) {
    assert.match(k, /^[A-Za-z0-9_-]{1,64}$/);
    if (q.type === 'score') {
      assert.ok(Array.isArray(q.criteria) && q.criteria.length >= 2);
      assert.ok(q.criteria.every((c) => typeof c === 'string' && c.length > 0));
    }
  }
});

test('parseAudioRubricAnswers computes linear 1..5 scores and weights initiation when focused', () => {
  const mockResult = {
    answers: {
      initiation_clarity: {
        type: 'score',
        score: 4.0,
        confidence: 0.88,
        legend: Object.fromEntries(AUDIO_RUBRIC_SPEC.initiation_clarity.criteria.map((c, i) => [String(i), c])),
        probabilities: { '0': 0.01, '1': 0.02, '2': 0.03, '3': 0.06, '4': 0.88 },
      },
      structure_obq_prep: {
        type: 'score',
        score: 2.0,
        confidence: 0.72,
        legend: Object.fromEntries(AUDIO_RUBRIC_SPEC.structure_obq_prep.criteria.map((c, i) => [String(i), c])),
        probabilities: { '0': 0.05, '1': 0.1, '2': 0.72, '3': 0.1, '4': 0.03 },
      },
      domain_sharpness: {
        type: 'score',
        score: 0.0,
        confidence: 0.81,
        legend: Object.fromEntries(AUDIO_RUBRIC_SPEC.domain_sharpness.criteria.map((c, i) => [String(i), c])),
        probabilities: { '0': 0.81, '1': 0.12, '2': 0.05, '3': 0.01, '4': 0.01 },
      },
      excessive_fillers: {
        type: 'noul',
        noul: 0.18,
        confidence: 0.82,
      },
      direct_answer_first: {
        type: 'noul',
        noul: 0.91,
        confidence: 0.91,
      },
    },
  };

  const focused = parseAudioRubricAnswers(mockResult, { initiationFocus: true });
  assert.equal(focused.dimensions.initiation_clarity.score5, 5.0);
  assert.equal(focused.dimensions.structure_obq_prep.score5, 3.0);
  assert.equal(focused.dimensions.domain_sharpness.score5, 1.0);
  // 5*0.35 + 3*0.35 + 1*0.30 = 1.75 + 1.05 + 0.30 = 3.10
  assert.equal(focused.overallScore5, 3.1);
  assert.equal(focused.recommendedLogScore, 3);
  assert.equal(focused.checks.excessive_fillers.detected, false);
  assert.equal(focused.checks.direct_answer_first.detected, true);

  const fullMode = parseAudioRubricAnswers(mockResult, { initiationFocus: false });
  // 5*0.25 + 3*0.35 + 1*0.40 = 1.25 + 1.05 + 0.40 = 2.70
  assert.equal(fullMode.overallScore5, 2.7);
});

test('parseAudioRubricAnswers throws 502 instead of fabricating fallback on omitted answers', () => {
  assert.throws(
    () => parseAudioRubricAnswers({ prompt_feedback: { block_reason: 'safety' } }),
    (err) => err.statusCode === 502 && /prompt feedback/i.test(err.message)
  );
  assert.throws(
    () => parseAudioRubricAnswers({ answers: {} }),
    (err) => err.statusCode === 502
  );
});
