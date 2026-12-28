import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBrowserApiKeys,
  maskApiKey,
  resolveThinkingLevelForModel,
  buildBrowserAttemptSequence,
  findNextCascadeIndex,
  extractNonThoughtText,
  buildBrowserGeminiUrl,
  buildBrowserLiveWsUrl,
} from '../web/lib/browser-keys.mjs';

test('parseBrowserApiKeys splits lines, commas, semicolons, skips comments, and deduplicates', () => {
  const raw = `
    # Personal Keys
    "AIzaKeyOne123456"
    AIzaKeyTwo654321, AIzaKeyThree999999; AIzaKeyOne123456
  `;
  assert.deepEqual(parseBrowserApiKeys(raw), [
    'AIzaKeyOne123456',
    'AIzaKeyTwo654321',
    'AIzaKeyThree999999',
  ]);
  assert.equal(maskApiKey('AIzaKeyOne123456'), 'AIzaKe…3456');
});

test('buildBrowserAttemptSequence cascades keys 1..N per model before falling back', () => {
  const seq = buildBrowserAttemptSequence({
    keys: ['k1', 'k2'],
    preferredKeyIndex: 0,
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
  });
  assert.deepEqual(
    seq.map(s => `${s.model}:${s.apiKey}`),
    [
      'gemini-4-hydrogen:k1',
      'gemini-4-hydrogen:k2',
      'gemini-3.8-flash:k1',
      'gemini-3.8-flash:k2',
      'gemini-3.5-flash-lite:k1',
      'gemini-3.5-flash-lite:k2',
    ]
  );

  // Skip to next key on 429; skip disabled keys after 403
  assert.equal(findNextCascadeIndex(seq, 0, { status: 429 }, new Set()), 1);
  assert.equal(findNextCascadeIndex(seq, 0, { status: 403 }, new Set([0])), 1);
  // 404 model unavailable jumps straight to fallback model
  assert.equal(findNextCascadeIndex(seq, 0, { status: 404 }, new Set()), 2);
});

test('resolveThinkingLevelForModel maps XHIGH on 3.x to HIGH, MINIMAL on 4.x to LOW, and defaults to HIGH', () => {
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-4-hydrogen'), 'XHIGH');
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-3.8-flash'), 'HIGH');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-3.5-flash-lite'), 'MINIMAL');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-4-hydrogen'), 'LOW');
  assert.equal(resolveThinkingLevelForModel('', 'gemini-4-hydrogen'), 'HIGH');
  assert.equal(resolveThinkingLevelForModel('unknown', 'gemini-3.8-flash'), 'HIGH');
});

test('extractNonThoughtText and URL builders produce valid endpoints', () => {
  const text = extractNonThoughtText([
    { thought: true, text: 'internal reasoning' },
    { text: 'Answer part 1 ' },
    { text: 'Answer part 2' },
  ]);
  assert.equal(text, 'Answer part 1 Answer part 2');
  assert.equal(
    buildBrowserGeminiUrl('gemini-4-hydrogen', 'streamGenerateContent', 'abc'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse&key=abc'
  );
  assert.equal(
    buildBrowserLiveWsUrl('abc'),
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=abc'
  );
});

test('Phase 10 TRL-3 P2: trims/validates model IDs in URL builder, drops placeholder/repeated keys, and masks short keys safely', () => {
  const defaultUrl = buildBrowserGeminiUrl('   ', 'generateContent', 'validKey123456');
  assert.doesNotMatch(defaultUrl, /\/models\/:generateContent/);
  assert.match(defaultUrl, /\/models\/gemini-[a-z0-9.-]+:generateContent/i);
  assert.throws(() => buildBrowserGeminiUrl('bad/model?x=1', 'generateContent', 'validKey123456'));

  const parsed = parseBrowserApiKeys('YOUR_KEY_HERE, REPLACE_WITH_KEY, 000000000000, AIzaRealKey12345');
  assert.deepEqual(parsed, ['AIzaRealKey12345']);

  assert.equal(maskApiKey('12345678901'), '123…901');
  assert.equal(maskApiKey('AIzaKeyOne123456'), 'AIzaKe…3456');
});

