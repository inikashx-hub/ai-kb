import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_ADMISSION_MAX_RETRIES,
  formatAdmissionDiff,
  hasTestFiles,
  measureWorkspaceAdmissionBaseline,
  runAgentlessFixPipeline,
  runWithAdmissionGate,
} from '../code/agent-core.mjs';

test('hasTestFiles and measureWorkspaceAdmissionBaseline detect test files and baseline error counts', async () => {
  const withoutTests = new Map([
    ['src/math.js', 'export function add(a, b) { return a + b; }\n'],
  ]);
  assert.equal(hasTestFiles(withoutTests), false);

  const withTests = new Map([
    ['src/math.js', 'export function add(a, b) { return a + b; }\n'],
    ['tests/math.test.js', 'import { add } from "../src/math.js";\n'],
  ]);
  assert.equal(hasTestFiles(withTests), true);

  const baseline = await measureWorkspaceAdmissionBaseline(withTests, {
    onTest: async () => ({ ok: true, errorCount: 0, output: 'OK: 1/1 passed' }),
  });
  assert.equal(baseline.ok, true);
  assert.equal(baseline.errorCount, 0);
  assert.equal(baseline.testRan, true);

  const broken = new Map([
    ['src/bad.js', 'export function broken( { return 1; }\n'],
  ]);
  const badBase = await measureWorkspaceAdmissionBaseline(broken);
  assert.equal(badBase.ok, false);
  assert.equal(badBase.diagErrorCount, 1);
  assert.equal(badBase.errorCount, 1);
});

test('runWithAdmissionGate passes non-auto mode and read tools straight through', async () => {
  const files = new Map([['src/a.js', 'export const v = 1;\n']]);
  let testCalls = 0;
  const res = await runWithAdmissionGate(
    { name: 'write_file', args: { path: 'src/a.js', content: 'export const v = 2;\n' } },
    {
      files,
      permissionMode: 'standard',
      onTest: async () => {
        testCalls += 1;
        return { ok: false, errorCount: 1, output: 'FAIL' };
      },
    }
  );
  assert.equal(res.ok, true);
  assert.equal(testCalls, 0);
  assert.equal(files.get('src/a.js'), 'export const v = 2;\n');
});

test('runWithAdmissionGate admits valid auto-mode edit and automatically rolls back regressing edit', async () => {
  const files = new Map([
    ['src/router.js', 'export function routeRequest(p) { return p; }\n'],
    ['src/app.js', "import { routeRequest } from './router.js';\nexport const run = p => routeRequest(p);\n"],
  ]);

  const contractTest = async ({ files: f }) => {
    const router = f.get('src/router.js') || '';
    if (!/export\s+function\s+routeRequest\b/.test(router)) {
      return { ok: false, errorCount: 1, output: 'src/app.js: routeRequest is not exported by src/router.js' };
    }
    return { ok: true, errorCount: 0, output: 'OK: contract tests passed' };
  };

  // Valid edit that keeps routeRequest exported -> ADMITTED
  const admitted = await runWithAdmissionGate(
    {
      name: 'edit_file',
      args: {
        path: 'src/router.js',
        oldText: 'return p;',
        newText: "return p || '/';",
      },
    },
    { files, permissionMode: 'auto', onTest: contractTest }
  );
  assert.equal(admitted.ok, true);
  assert.equal(admitted.rolledBack, false);
  assert.equal(admitted.admission.admitted, true);
  assert.match(admitted.output, /ADMITTED/);

  // Valid-syntax edit that breaks cross-file contract -> ROLLED BACK
  const beforeBroken = files.get('src/router.js');
  const rollbacks = [];
  const regressed = await runWithAdmissionGate(
    {
      name: 'write_file',
      args: {
        path: 'src/router.js',
        content: 'export function renamedRoute(p) { return p; }\n',
      },
    },
    {
      files,
      permissionMode: 'auto',
      onTest: contractTest,
      onRollbackFile: (rel, content) => {
        rollbacks.push({ rel, content });
        files.set(rel, content);
      },
    }
  );

  assert.equal(regressed.ok, false);
  assert.equal(regressed.rolledBack, true);
  assert.equal(regressed.admission.rolledBack, true);
  assert.equal(regressed.admission.baselineErrors, 0);
  assert.equal(regressed.admission.afterErrors, 1);
  assert.equal(files.get('src/router.js'), beforeBroken);
  assert.equal(rollbacks.length, 1);
  assert.match(regressed.output, /ROLLED BACK/);
  assert.match(regressed.output, /routeRequest is not exported/);
});

test('runWithAdmissionGate deletes newly created regressing files and supports one bounded retry to heal', async () => {
  assert.equal(DEFAULT_ADMISSION_MAX_RETRIES, 1);
  const files = new Map([
    ['src/index.js', 'export const ok = true;\n'],
  ]);
  const deleted = [];
  const onTest = async ({ files: f }) => {
    const plugin = f.get('src/plugin.js') || '';
    if (plugin && !/export\s+default\b/.test(plugin)) {
      return { ok: false, errorCount: 1, output: 'Plugin must have default export' };
    }
    return { ok: true, errorCount: 0, output: 'OK' };
  };

  // New file breaks test -> deleted on rollback with no retry callback
  const failNew = await runWithAdmissionGate(
    { name: 'write_file', args: { path: 'src/plugin.js', content: 'export const broken = 1;\n' } },
    {
      files,
      permissionMode: 'auto',
      onTest,
      onDeleteFile: rel => {
        deleted.push(rel);
        files.delete(rel);
      },
    }
  );
  assert.equal(failNew.ok, false);
  assert.equal(failNew.rolledBack, true);
  assert.equal(files.has('src/plugin.js'), false);
  assert.deepEqual(deleted, ['src/plugin.js']);

  // Bounded retry: attempt 1 fails and rolls back, retry 1 heals and is admitted
  const retryFeedbacks = [];
  const healed = await runWithAdmissionGate(
    { name: 'write_file', args: { path: 'src/plugin.js', content: 'export const broken = 1;\n' } },
    {
      files,
      permissionMode: 'auto',
      maxRetries: 1,
      onTest,
      onRetry: async info => {
        retryFeedbacks.push(info);
        return {
          name: 'write_file',
          args: { path: 'src/plugin.js', content: 'export default function plugin() { return true; }\n' },
        };
      },
    }
  );
  assert.equal(healed.ok, true);
  assert.equal(healed.admission.admitted, true);
  assert.equal(healed.admission.attempts, 2);
  assert.equal(retryFeedbacks.length, 1);
  assert.equal(retryFeedbacks[0].rolledBack, true);
  assert.match(retryFeedbacks[0].diff, /Plugin must have default export/);
  assert.match(files.get('src/plugin.js'), /export default function plugin/);
  assert.match(healed.output, /recovered on retry 1/);
});

test('runAgentlessFixPipeline wires auto-mode admission gate rollback into /fix', async () => {
  const files = new Map([
    ['src/router.js', 'export function routeRequest(p) { return p; }\n'],
    ['src/app.js', "import { routeRequest } from './router.js';\nexport const run = p => routeRequest(p);\n"],
  ]);
  const res = await runAgentlessFixPipeline({
    task: 'update routeRequest',
    files,
    permissionMode: 'auto',
    onTest: async ({ files: f }) => {
      const src = f.get('src/router.js') || '';
      return /export\s+function\s+routeRequest\b/.test(src)
        ? { ok: true, errorCount: 0, output: 'OK: routeRequest intact' }
        : { ok: false, errorCount: 1, output: 'MISSING export routeRequest' };
    },
    proposePatch: async () => ({
      name: 'write_file',
      args: { path: 'src/router.js', content: 'export function other(p) { return p; }\n' },
    }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.phases.repair.patches[0].rolledBack, true);
  assert.match(files.get('src/router.js'), /export function routeRequest/);

  const diffText = formatAdmissionDiff(
    { errorCount: 0, failingFiles: [], testErrorCount: 0 },
    { errorCount: 1, failingFiles: [{ path: 'src/a.js', summary: 'Syntax error' }], testErrorCount: 0 }
  );
  assert.match(diffText, /0 -> 1 error\(s\) \(\+1\)/);
  assert.match(diffText, /Syntax error/);
});
