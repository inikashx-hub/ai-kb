import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTIVE_EDIT_SYSTEM_RULE,
  applyExactEdit,
  applySymbolEdit,
  findSymbolBlock,
  parseSymbolHeader,
  recommendEditFormat,
} from '../code/workspace-core.mjs';
import { executeAgentToolCall, formatToolCallLabel } from '../code/agent-core.mjs';

test('applyExactEdit prefers exact match and falls back to unique whitespace-normalized match only', () => {
  const src = [
    'export function routeRequest(path) {',
    "  if (path === '/health') {",
    '    return { ok: true, status: 200 };',
    '  }',
    "  return { ok: true, route: String(path || '/') };",
    '}',
  ].join('\n');

  // Exact match
  const exact = applyExactEdit(src, 'return { ok: true, status: 200 };', 'return { ok: true, status: 204 };');
  assert.equal(exact.ok, true);
  assert.equal(exact.matchMode, 'exact');
  assert.match(exact.after, /status: 204/);

  // Whitespace-shifted unique fallback (tabs / extra spaces / wrong indentation)
  const shifted = applyExactEdit(
    src,
    '\tif (path === \'/health\') {\n\t\treturn  { ok: true, status: 200 };\n\t}',
    "  if (path === '/health') {\n    return { ok: true, status: 201 };\n  }"
  );
  assert.equal(shifted.ok, true);
  assert.equal(shifted.matchMode, 'whitespace-normalized');
  assert.equal(shifted.startLine, 2);
  assert.equal(shifted.endLine, 4);
  assert.match(shifted.after, /status: 201/);

  // Ambiguous whitespace-normalized match MUST fail safely without mutating
  const dup = 'function a() {\n  return 1;\n}\nfunction b() {\n    return   1;\n}\n';
  const ambig = applyExactEdit(dup, '  return\t1;', '  return 2;');
  assert.equal(ambig.ok, false);
  assert.equal(ambig.matchMode, 'whitespace-normalized');
  assert.equal(ambig.count, 2);
  assert.equal(ambig.after, dup);
});

test('parseSymbolHeader, findSymbolBlock, and applySymbolEdit handle braces inside strings/templates/comments', () => {
  assert.deepEqual(parseSymbolHeader('replace function routeRequest'), {
    raw: 'replace function routeRequest',
    kind: 'function',
    name: 'routeRequest',
  });
  assert.deepEqual(parseSymbolHeader('replace class Router'), {
    raw: 'replace class Router',
    kind: 'class',
    name: 'Router',
  });
  assert.deepEqual(parseSymbolHeader('replace async function fetchItem'), {
    raw: 'replace async function fetchItem',
    kind: 'async function',
    name: 'fetchItem',
  });

  const src = [
    "import { ok } from './util.js';",
    '',
    'export function routeRequest(path) {',
    '  const label = "} ignored brace"; // } also ignored',
    '  /* { block comment brace } */',
    '  const tpl = `prefix ${ok ? "a}" : "b{"}`;',
    "  if (path === '/health') return { ok: true, label, tpl };",
    "  return { ok: true, route: path || '/' };",
    '}',
    '',
    'export const APP_READY = true;',
  ].join('\n');

  const found = findSymbolBlock(src, 'replace function routeRequest');
  assert.equal(found.ok, true);
  assert.equal(found.kind, 'function');
  assert.equal(found.name, 'routeRequest');
  assert.equal(found.startLine, 3);
  assert.equal(found.endLine, 9);

  const edited = applySymbolEdit(
    src,
    'replace function routeRequest',
    'export function routeRequest(path) {\n  return { ok: true, route: String(path || "/") };\n}'
  );
  assert.equal(edited.ok, true);
  assert.equal(edited.matchMode, 'symbol');
  assert.match(edited.after, /import \{ ok \} from '\.\/util\.js';/);
  assert.match(edited.after, /export const APP_READY = true;/);
  assert.doesNotMatch(edited.after, /ignored brace/);

  const missing = applySymbolEdit(src, 'replace function doesNotExist', 'function doesNotExist() {}');
  assert.equal(missing.ok, false);
  assert.equal(missing.after, src);
});

test('recommendEditFormat follows adaptive short/high-churn vs large localized rules', () => {
  assert.match(ADAPTIVE_EDIT_SYSTEM_RULE, /< 120 lines/);
  assert.match(ADAPTIVE_EDIT_SYSTEM_RULE, />40%/);

  assert.equal(recommendEditFormat({ lineCount: 40, changedLines: 4 }).format, 'write_file');
  assert.equal(recommendEditFormat({ lineCount: 200, changedLines: 90 }).format, 'write_file');
  assert.equal(recommendEditFormat({ lineCount: 200, changedRatio: 0.45 }).format, 'write_file');

  const localized = recommendEditFormat({ lineCount: 200, changedLines: 10 });
  assert.equal(localized.format, 'edit_file');
  assert.equal(localized.strategy, 'exact');

  const symLocalized = recommendEditFormat({ lineCount: 200, changedLines: 10, hasSymbol: true });
  assert.equal(symLocalized.format, 'edit_file');
  assert.equal(symLocalized.strategy, 'symbol');
});

test('executeAgentToolCall supports symbol targets and whitespace fallback while keeping the syntax gate', async () => {
  const files = new Map([
    [
      'src/router.js',
      [
        'export function routeRequest(path) {',
        "  if (path === '/health') return { ok: true, status: 200 };",
        "  return { ok: true, route: String(path || '/') };",
        '}',
      ].join('\n'),
    ],
  ]);

  assert.equal(
    formatToolCallLabel('edit_file', { path: 'src/router.js', symbol: 'replace function routeRequest' }),
    'edit_file(src/router.js, symbol: "replace function routeRequest")'
  );

  // Syntax gate still blocks invalid symbol replacement
  const gated = await executeAgentToolCall(
    {
      name: 'edit_file',
      args: {
        path: 'src/router.js',
        symbol: 'replace function routeRequest',
        newText: 'export function routeRequest(path {\n  return path;\n',
      },
    },
    { files }
  );
  assert.equal(gated.ok, false);
  assert.equal(gated.gated, true);
  assert.equal(gated.matchMode, 'symbol');

  // Valid symbol replacement via oldText header
  const symOk = await executeAgentToolCall(
    {
      name: 'edit_file',
      args: {
        path: 'src/router.js',
        oldText: 'replace function routeRequest',
        newText: 'export function routeRequest(path) {\n  return { ok: true, status: 200, path: path || "/" };\n}',
      },
    },
    { files }
  );
  assert.equal(symOk.ok, true);
  assert.equal(symOk.matchMode, 'symbol');
  assert.match(symOk.output, /via symbol/);

  // Whitespace-shifted fallback edit
  const wsOk = await executeAgentToolCall(
    {
      name: 'edit_file',
      args: {
        path: 'src/router.js',
        oldText: '    return  { ok: true, status: 200, path: path || "/" };',
        newText: '  return { ok: true, status: 201, path: path || "/" };',
      },
    },
    { files }
  );
  assert.equal(wsOk.ok, true);
  assert.equal(wsOk.matchMode, 'whitespace-normalized');
  assert.match(wsOk.output, /via whitespace-normalized/);
});
