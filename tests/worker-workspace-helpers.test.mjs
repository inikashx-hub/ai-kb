import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EDGE_BUILTIN_RESOURCES,
  EDGE_BUILTIN_TOOLS,
  classifyWorkerMcpTool,
  convertWorkerJsonSchemaToGemini,
  isPrivateWorkerHost,
  parseWorkerMcpBody,
  sanitizeMcpId,
  validateWorkerMcpUrl,
} from '../workers/worker-workspace/lib/mcp-helpers.mjs';
import {
  extractTrackTags,
  mergeMemoryLines,
  parseArtifacts,
  parseMemoryNotes,
  parseWaitTag,
} from '../workers/worker-workspace/lib/content-parsers.mjs';

test('worker mcp-helpers sanitize IDs, classify tools, and block private/unsafe URLs', () => {
  assert.equal(sanitizeMcpId('  My Server!!  '), 'my-server');
  assert.match(sanitizeMcpId('!!!'), /^mcp-/);

  assert.equal(classifyWorkerMcpTool({ name: 'search_notes', annotations: { readOnlyHint: true } }), 'read');
  assert.equal(classifyWorkerMcpTool({ name: 'delete_note', annotations: { readOnlyHint: true } }), 'write');
  assert.equal(classifyWorkerMcpTool({ name: 'custom_op', annotations: { destructiveHint: true } }), 'write');

  assert.equal(isPrivateWorkerHost('127.0.0.1'), true);
  assert.equal(isPrivateWorkerHost('10.2.3.4'), true);
  assert.equal(isPrivateWorkerHost('169.254.169.254'), true);
  assert.equal(isPrivateWorkerHost('::1'), true);
  assert.equal(isPrivateWorkerHost('example.com'), false);

  assert.equal(validateWorkerMcpUrl('https://mcp.example.com/rpc').ok, true);
  assert.equal(validateWorkerMcpUrl('https://127.0.0.1/rpc').ok, false);
  assert.equal(validateWorkerMcpUrl('https://user:pass@example.com/rpc').ok, false);
  assert.equal(validateWorkerMcpUrl('http://127.0.0.1:8787/mcp', { allowLocalhost: true }).ok, true);
  assert.equal(validateWorkerMcpUrl('http://example.com/mcp').ok, false);

  assert.ok(EDGE_BUILTIN_TOOLS.length >= 6);
  assert.ok(EDGE_BUILTIN_RESOURCES.length >= 2);
});

test('worker mcp-helpers convert JSON Schema to Gemini format and parse JSON/SSE MCP bodies', () => {
  const schema = convertWorkerJsonSchemaToGemini({
    anyOf: [{ type: 'null' }, { type: 'object', properties: { q: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['q', 'missing'] }],
  });
  assert.deepEqual(schema, {
    type: 'OBJECT',
    properties: {
      q: { type: 'STRING' },
      tags: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['q'],
  });

  const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\ndata: [DONE]\n';
  assert.deepEqual(parseWorkerMcpBody('text/event-stream', sse, 2), { ok: true, result: { ok: true } });
  assert.deepEqual(parseWorkerMcpBody('application/json', JSON.stringify({ id: 9, error: { message: 'boom' } }), 9), { ok: false, error: 'boom' });
  assert.equal(parseWorkerMcpBody('application/json', '').ok, false);
});

test('worker content-parsers extract memory notes, wait tags, tracks, and artifacts', () => {
  const mem = parseMemoryNotes('Answer.\n<kb-memory>\n- Fact A\n• Fact B\n</kb-memory>');
  assert.equal(mem.cleanText, 'Answer.');
  assert.deepEqual(mem.notes, ['Fact A', 'Fact B']);

  const merged = mergeMemoryLines('- Fact A', ['fact a', 'Fact C', 'x'], 60);
  assert.equal(merged, '- Fact A\n- Fact C');

  const wait = parseWaitTag('<kb-wait question="Pick mode" options="Fast | Deep" detail="Scope?" />');
  assert.deepEqual(wait, { question: 'Pick mode', options: ['Fast', 'Deep'], detail: 'Scope?' });

  const tracks = extractTrackTags('Done [TRACK | Subject: Quant | Topic: Ratio] and [TRACK | Subject: Quant | Topic: Ratio]');
  assert.deepEqual(tracks, ['[TRACK | Subject: Quant | Topic: Ratio]']);

  const art = parseArtifacts('Intro <kb-artifact title="Chart" type="html"><div>ok</div></kb-artifact>', 't1');
  assert.equal(art.artifacts.length, 1);
  assert.equal(art.artifacts[0].id, 't1-1');
  assert.equal(art.artifacts[0].type, 'html');
  assert.match(art.cleanText, /\[\[ARTIFACT:t1-1\|Chart\|html\]\]/);
});
