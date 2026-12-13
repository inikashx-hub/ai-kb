import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExpressSandboxRuntime, normalizeWorkspaceId } from '../server-sandbox.mjs';

test('server-sandbox: workspace lifecycle, file ops, symlink/traversal guards, and stripped env', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sandbox-test-'));
  const prevSecret = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSuperSecretShouldNeverLeak';

  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
    idleTtlMs: 60_000,
  });

  try {
    assert.equal(normalizeWorkspaceId('Study@Lab/01'), 'Study_Lab_01');
    const ws = await runtime.ensureWorkspace('alpha');
    assert.equal(ws.workspaceId, 'alpha');

    // Write nested file & read back
    const wr = await runtime.writeFile('alpha', 'notes/quant.csv', 'topic,accuracy\nDI,82\nArithmetic,74\n');
    assert.equal(wr.ok, true);
    assert.equal(wr.path, 'notes/quant.csv');

    const ed = await runtime.editFile('alpha', 'notes/quant.csv', 'Arithmetic,74', 'Arithmetic,88');
    assert.equal(ed.ok, true);

    const rd = await runtime.readFile('alpha', 'notes/quant.csv');
    assert.equal(rd.ok, true);
    assert.match(rd.content, /Arithmetic,88/);

    // Traversal & hidden env blocking
    assert.equal((await runtime.readFile('alpha', '../outside.txt')).ok, false);
    assert.equal((await runtime.writeFile('alpha', '/etc/passwd', 'nope')).ok, false);
    assert.equal((await runtime.writeFile('alpha', '.env', 'SECRET=1')).ok, false);

    // Symlink escape rejection
    const outsideFile = path.join(tmpRoot, 'outside-secret.txt');
    fs.writeFileSync(outsideFile, 'top-secret', 'utf8');
    fs.symlinkSync(outsideFile, path.join(ws.rootDir, 'escape-link.txt'));
    const symRead = await runtime.readFile('alpha', 'escape-link.txt');
    assert.equal(symRead.ok, false);
    assert.match(symRead.error, /Symbolic links|Symlink/i);

    // Command allowlist enforcement
    const badCmd = await runtime.exec('alpha', 'bash', ['-c', 'echo hi']);
    assert.equal(badCmd.ok, false);
    const badPathArg = await runtime.exec('alpha', 'cat', ['../../etc/passwd']);
    assert.equal(badPathArg.ok, false);

    const lsOut = await runtime.exec('alpha', 'ls', ['notes']);
    assert.equal(lsOut.ok, true);
    assert.match(lsOut.stdout, /quant\.csv/);

    // Real Python execution writes artifact + table and does NOT see GEMINI_API_KEY
    const pyOut = await runtime.runCode('alpha', 'python', {
      code: [
        'import os',
        'print("HAS_SECRET=" + str("GEMINI_API_KEY" in os.environ))',
        'with open("artifacts/summary.txt", "w", encoding="utf-8") as f:',
        '    f.write("ready-v1")',
        'aikb_table([{"Metric": "Avg", "Score": 85}])',
      ].join('\n'),
    });
    assert.equal(pyOut.ok, true);
    assert.match(pyOut.stdout, /HAS_SECRET=False/);
    assert.deepEqual(pyOut.tableData, { columns: ['Metric', 'Score'], rows: [['Avg', '85']] });
    assert.ok(pyOut.filesCreated.includes('artifacts/summary.txt'));

    // Real Node.js execution sees file created by Python & captures outputTable
    const jsOut = await runtime.runCode('alpha', 'javascript', {
      code: [
        'const fs = require("fs");',
        'const txt = fs.readFileSync("artifacts/summary.txt", "utf8");',
        'console.log("READ_FROM_PY=" + txt + ";SECRET=" + Boolean(process.env.GEMINI_API_KEY));',
        'outputTable([{ Language: "Node", Status: txt }]);',
      ].join('\n'),
    });
    assert.equal(jsOut.ok, true);
    assert.match(jsOut.stdout, /READ_FROM_PY=ready-v1;SECRET=false/);
    assert.deepEqual(jsOut.tableData, { columns: ['Language', 'Status'], rows: [['Node', 'ready-v1']] });

    // Snapshot -> Hibernate (deletes live workspace dir) -> Hydrate restores files cleanly
    const hib = await runtime.hibernate('alpha');
    assert.equal(hib.ok, true);
    assert.equal(fs.existsSync(path.join(ws.rootDir, 'artifacts', 'summary.txt')), false);

    const rdAfterWake = await runtime.readFile('alpha', 'artifacts/summary.txt');
    assert.equal(rdAfterWake.ok, true);
    assert.equal(rdAfterWake.content, 'ready-v1');
  } finally {
    runtime.dispose();
    if (prevSecret === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevSecret;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
