import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OBSERVATION_MASK_WINDOW,
  buildObservationPlaceholder,
  estimateTokens,
  isMaskedObservationText,
  isToolObservationMessage,
  maskOldObservations,
  prepareAgentContext,
} from '../code/agent-core.mjs';

function makeLines(count, prefix = 'line') {
  return Array.from({ length: count }, (_, i) => `${i + 1}| const ${prefix}${i + 1} = ${i + 1};`).join('\n');
}

test('buildObservationPlaceholder formats compact deterministic placeholders', () => {
  const readPlaceholder = buildObservationPlaceholder({
    role: 'tool',
    tool: 'read_file',
    path: 'src/a.js',
    content: makeLines(142),
  });
  assert.equal(readPlaceholder, '[read_file src/a.js — 142 lines omitted; re-read if needed]');
  assert.equal(isMaskedObservationText(readPlaceholder), true);

  const searchPlaceholder = buildObservationPlaceholder({
    role: 'tool',
    label: 'search_files("route")',
    content: makeLines(20, 'hit'),
  });
  assert.equal(searchPlaceholder, '[search_files "route" — 20 lines omitted; re-run if needed]');

  const cmdPlaceholder = buildObservationPlaceholder({
    role: 'tool',
    tool: 'run_command',
    args: { command: 'check' },
    content: makeLines(12, 'err'),
  });
  assert.equal(cmdPlaceholder, '[run_command "check" — 12 lines omitted; re-run if needed]');

  const singleLongLine = buildObservationPlaceholder({
    role: 'tool',
    tool: 'read_file',
    path: 'data/min.json',
    content: 'x'.repeat(500),
  });
  assert.equal(singleLongLine, '[read_file data/min.json — 500 chars omitted; re-read if needed]');
});

test('prepareAgentContext keeps full user/assistant/label skeleton and avoids slice(-12) truncation', () => {
  const messages = [
    { role: 'user', content: 'Requirement 0: preserve backward compatibility with v1 API' },
  ];
  for (let i = 1; i <= 8; i += 1) {
    messages.push(
      { role: 'assistant', tool: 'read_file', label: `read_file(src/mod${i}.js, 1-142)`, content: `Inspecting module ${i}` },
      { role: 'tool', tool: 'read_file', path: `src/mod${i}.js`, label: `read_file(src/mod${i}.js, 1-142)`, content: makeLines(142, `m${i}_`) }
    );
  }
  const snapshotBefore = JSON.stringify(messages);

  const { messages: masked, stats } = prepareAgentContext(messages);

  // Never truncates early requirements or mutates input
  assert.equal(masked.length, messages.length);
  assert.equal(JSON.stringify(messages), snapshotBefore);
  assert.equal(masked[0].content, 'Requirement 0: preserve backward compatibility with v1 API');

  // Default K = 3: first 5 tool observations masked, last 3 kept verbatim
  assert.equal(DEFAULT_OBSERVATION_MASK_WINDOW, 3);
  assert.equal(stats.totalTurns, 8);
  assert.equal(stats.maskedCount, 5);
  assert.equal(stats.keptCount, 3);

  const toolMsgs = masked.filter(isToolObservationMessage);
  for (let i = 0; i < 5; i += 1) {
    assert.equal(toolMsgs[i].masked, true);
    assert.equal(
      toolMsgs[i].content,
      `[read_file src/mod${i + 1}.js — 142 lines omitted; re-read if needed]`
    );
    assert.equal(toolMsgs[i].label, `read_file(src/mod${i + 1}.js, 1-142)`);
  }
  for (let i = 5; i < 8; i += 1) {
    assert.equal(toolMsgs[i].masked, undefined);
    assert.match(toolMsgs[i].content, new RegExp(`m${i + 1}_142`));
  }

  // Cuts estimated token usage dramatically (>50%)
  assert.ok(stats.savedPct >= 50, `Expected >=50% saved, got ${stats.savedPct}%`);
  assert.equal(stats.estimatedOriginalTokens, estimateTokens('x'.repeat(stats.originalChars)));
  assert.ok(stats.estimatedMaskedTokens < stats.estimatedOriginalTokens);
});

test('maskOldObservations groups parallel tool calls in the same turn and respects explicit turn numbers', () => {
  const messages = [
    { role: 'user', content: 'Inspect files' },
    { role: 'assistant', content: 'Reading a and b' },
    { role: 'tool', tool: 'read_file', path: 'src/a.js', content: makeLines(50, 'a') },
    { role: 'tool', tool: 'read_file', path: 'src/b.js', content: makeLines(50, 'b') },
    { role: 'assistant', content: 'Reading c' },
    { role: 'tool', tool: 'read_file', path: 'src/c.js', content: makeLines(50, 'c') },
    { role: 'assistant', content: 'Reading d' },
    { role: 'tool', tool: 'read_file', path: 'src/d.js', content: makeLines(50, 'd') },
  ];

  const res = maskOldObservations(messages, { keepLastTurns: 2 });
  assert.equal(res.stats.totalTurns, 3);
  assert.equal(res.stats.maskedCount, 2);
  assert.equal(res.stats.keptCount, 2);
  assert.equal(res.messages[2].masked, true);
  assert.equal(res.messages[3].masked, true);
  assert.equal(res.messages[5].masked, undefined);
  assert.equal(res.messages[7].masked, undefined);

  // Explicit turn numbers keep multi-call turn together
  const explicit = [
    { role: 'tool', turn: 10, tool: 'read_file', path: 'src/t1.js', content: makeLines(30) },
    { role: 'assistant', turn: 10, content: 'middle note' },
    { role: 'tool', turn: 10, tool: 'read_file', path: 'src/t1b.js', content: makeLines(30) },
    { role: 'tool', turn: 11, tool: 'read_file', path: 'src/t2.js', content: makeLines(30) },
  ];
  const explicitRes = maskOldObservations(explicit, { keepLastTurns: 1 });
  assert.equal(explicitRes.stats.totalTurns, 2);
  assert.equal(explicitRes.messages[0].masked, true);
  assert.equal(explicitRes.messages[2].masked, true);
  assert.equal(explicitRes.messages[3].masked, undefined);
});

test('maskOldObservations is idempotent, skips tiny outputs, and supports enabled=false', () => {
  const shortText = 'OK: 0 matches.';
  const msgs = [
    { role: 'user', content: 'Check' },
    { role: 'tool', tool: 'search_files', label: 'search_files("foo")', content: shortText },
    { role: 'tool', tool: 'read_file', path: 'src/big.js', content: makeLines(100) },
    { role: 'assistant', content: 'Next' },
    { role: 'tool', tool: 'run_command', label: 'run_command("check")', output: 'OK: check passed across 3 files.' },
  ];

  // Short output is never bloated into a longer placeholder
  const pass1 = maskOldObservations(msgs, { keepLastTurns: 1 });
  assert.equal(pass1.stats.skippedShortCount, 1);
  assert.equal(pass1.messages[1].content, shortText);
  assert.equal(pass1.messages[2].masked, true);

  // Re-running on already-masked output changes nothing (idempotent)
  const pass2 = maskOldObservations(pass1.messages, { keepLastTurns: 1 });
  assert.equal(pass2.stats.savedChars, 0);
  assert.equal(pass2.messages[2].content, pass1.messages[2].content);

  // Disabled returns raw observations unchanged
  const disabled = maskOldObservations(msgs, { keepLastTurns: 0, enabled: false });
  assert.equal(disabled.stats.maskedCount, 0);
  assert.equal(disabled.stats.savedChars, 0);
  assert.equal(disabled.messages[2].content, msgs[2].content);
});
