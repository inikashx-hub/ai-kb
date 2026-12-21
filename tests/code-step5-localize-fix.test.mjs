import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PPR_ITERATIONS,
  buildCodeGraph,
  extractFileGraphInfo,
  localizeRelevantFiles,
  parseFixCommand,
} from '../code/repo-graph.mjs';
import { parseContextCommand, runAgentlessFixPipeline } from '../code/agent-core.mjs';

function makeSampleWorkspace() {
  return {
    'src/app.js': [
      "import { routeRequest } from './router.js';",
      'export function handleRequest(req) {',
      '  return routeRequest(req.url);',
      '}',
    ].join('\n'),
    'src/router.js': [
      "import { formatHealth } from './utils/health.js';",
      'export function routeRequest(path) {',
      "  if (path === '/health') return formatHealth();",
      "  return { ok: true, path };",
      '}',
    ].join('\n'),
    'src/utils/health.js': [
      'export function formatHealth() {',
      '  return { ok: true, status: 200 };',
      '}',
    ].join('\n'),
    'src/billing/invoice.js': [
      'export class InvoiceCalculator {',
      '  total(items) { return items.length; }',
      '}',
    ].join('\n'),
    'src/colors/palette.js': [
      'export const BRAND_COLORS = ["#000", "#fff"];',
    ].join('\n'),
  };
}

test('buildCodeGraph extracts imports, symbols, exports, and resolves bidirectional edges', () => {
  const info = extractFileGraphInfo(
    "import { foo } from './foo';\nexport class Bar {}\nexport async function runTask() {}\n",
    'src/main.js'
  );
  assert.deepEqual(info.imports, ['./foo']);
  assert.ok(info.symbols.includes('Bar'));
  assert.ok(info.symbols.includes('runTask'));
  assert.ok(info.exports.includes('Bar'));

  const graph = buildCodeGraph(makeSampleWorkspace());
  assert.equal(graph.stats.fileCount, 5);
  assert.equal(graph.stats.edgeCount, 2);

  assert.deepEqual(graph.files.get('src/app.js').resolvedImports, ['src/router.js']);
  assert.deepEqual(graph.files.get('src/router.js').importedBy, ['src/app.js']);
  assert.deepEqual(graph.files.get('src/router.js').resolvedImports, ['src/utils/health.js']);
  assert.deepEqual(graph.files.get('src/utils/health.js').importedBy, ['src/router.js']);
});

test('localizeRelevantFiles runs BM25 + 10-iteration PPR and pulls structurally coupled neighbors ahead of unrelated files', () => {
  const files = makeSampleWorkspace();
  const graph = buildCodeGraph(files);

  const loc = localizeRelevantFiles(graph, 'fix formatHealth response status', { files, topK: 3 });
  assert.equal(loc.iterations, DEFAULT_PPR_ITERATIONS);
  assert.equal(loc.iterations, 10);
  assert.equal(loc.results.length, 3);

  const paths = loc.results.map(r => r.path);
  // Direct hit must be #1
  assert.equal(paths[0], 'src/utils/health.js');
  // Structurally coupled caller (router.js) must rise above unrelated billing/colors files via PPR
  assert.ok(paths.includes('src/router.js'), `Expected src/router.js in ${paths.join(', ')}`);
  assert.equal(paths.includes('src/billing/invoice.js'), false);
  assert.equal(paths.includes('src/colors/palette.js'), false);
  assert.match(loc.promptContext, /10-iter PPR/);
  assert.match(loc.promptContext, /formatHealth/);
});

test('parseFixCommand and parseContextCommand recognize /fix <task>', () => {
  assert.deepEqual(parseFixCommand('/fix routeRequest bug'), { matched: true, task: 'routeRequest bug' });
  assert.deepEqual(parseContextCommand('/fix routeRequest bug'), {
    matched: true,
    command: 'fix',
    arg: 'routeRequest bug',
  });
  assert.equal(parseFixCommand('hello').matched, false);
});

test('runAgentlessFixPipeline runs Localize -> Repair -> Validate and gates broken patches', async () => {
  const files = new Map(Object.entries(makeSampleWorkspace()));
  const baseFiles = new Map(files);

  // Broken syntax patch must be rejected without modifying workspace
  const bad = await runAgentlessFixPipeline({
    task: 'update formatHealth status code',
    files,
    baseFiles,
    proposePatch: () => ({
      name: 'edit_file',
      args: {
        path: 'src/utils/health.js',
        symbol: 'replace function formatHealth',
        newText: 'export function formatHealth( {\n  return { ok: true };\n',
      },
    }),
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.phases.repair.ok, false);
  assert.equal(bad.phases.repair.patches[0].gated, true);
  assert.match(files.get('src/utils/health.js'), /status: 200/);

  // Valid symbol patch succeeds and passes check + test phase
  let testsRan = false;
  const good = await runAgentlessFixPipeline({
    task: 'update formatHealth status code',
    files,
    baseFiles,
    proposePatch: ({ localized }) => {
      assert.equal(localized.results[0].path, 'src/utils/health.js');
      return {
        name: 'edit_file',
        args: {
          path: 'src/utils/health.js',
          symbol: 'replace function formatHealth',
          newText: 'export function formatHealth() {\n  return { ok: true, status: 204 };\n}',
        },
      };
    },
    onTest: async () => {
      testsRan = true;
      return { ok: true, output: 'OK: 1/1 health test passed.' };
    },
  });

  assert.equal(good.ok, true);
  assert.equal(testsRan, true);
  assert.match(files.get('src/utils/health.js'), /status: 204/);
  assert.match(good.output, /\[1\. LOCALIZE\]/);
  assert.match(good.output, /\[2\. REPAIR\]/);
  assert.match(good.output, /\[3\. VALIDATE\]/);
  assert.match(good.output, /health test passed/);
});
