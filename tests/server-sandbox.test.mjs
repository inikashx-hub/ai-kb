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
    allowUnisolatedDev: true,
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

test('server-sandbox: preserves large binary artifacts via tar.gz hibernation and AES-256-GCM Vault archive helpers', async () => {
  const crypto = await import('node:crypto');
  const {
    encryptWorkspaceArchiveBuffer,
    decryptWorkspaceArchiveBuffer,
  } = await import('../server-sandbox.mjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sandbox-bin-'));
  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
  });

  try {
    const ws = await runtime.ensureWorkspace('binws');
    const pngAndNulls = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
      crypto.randomBytes(360 * 1024), // >350KB binary payload (previously dropped/corrupted by UTF-8 250KB JSON snap)
    ]);
    const expectedHash = crypto.createHash('sha256').update(pngAndNulls).digest('hex');

    const wr = await runtime.writeFile('binws', 'charts/huge.png', pngAndNulls);
    assert.equal(wr.ok, true);
    assert.equal(wr.bytes, pngAndNulls.byteLength);

    // Text readFile refuses binary corruption
    const rdTxt = await runtime.readFile('binws', 'charts/huge.png');
    assert.equal(rdTxt.ok, false);
    assert.equal(rdTxt.binary, true);

    const snap = await runtime.snapshot('binws');
    assert.equal(snap.ok, true);
    assert.equal(snap.format, 'tar.gz');
    assert.equal(snap.fileCount, 1);

    const archiveBuf = runtime.getSnapshotArchiveBytes('binws');
    assert.ok(Buffer.isBuffer(archiveBuf) && archiveBuf.byteLength > 1000);

    // Encrypt & decrypt .tar.gz.enc helper check
    const encBuf = encryptWorkspaceArchiveBuffer(archiveBuf, 'vault-passphrase-123');
    assert.throws(() => decryptWorkspaceArchiveBuffer(encBuf, 'wrong-key'));
    const decBuf = decryptWorkspaceArchiveBuffer(encBuf, 'vault-passphrase-123');
    assert.equal(decBuf.equals(archiveBuf), true);

    // Hibernate deletes workspace, hydrate restores bit-exact binary bytes
    const hib = await runtime.hibernate('binws');
    assert.equal(hib.ok, true);
    assert.equal(fs.existsSync(path.join(ws.rootDir, 'charts', 'huge.png')), false);

    const hyd = await runtime.hydrate('binws');
    assert.equal(hyd.ok, true);
    assert.equal(hyd.format, 'tar.gz');
    const restoredBuf = fs.readFileSync(path.join(ws.rootDir, 'charts', 'huge.png'));
    const actualHash = crypto.createHash('sha256').update(restoredBuf).digest('hex');
    assert.equal(actualHash, expectedHash);
  } finally {
    runtime.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('server-sandbox: Node --permission blocks child_process & host /etc/passwd reads without node:vm', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sandbox-perm-'));
  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
    allowUnisolatedDev: true,
  });

  try {
    await runtime.ensureWorkspace('permws');
    const escapeRead = await runtime.runCode('permws', 'javascript', {
      code: 'const fs = require("fs"); const p = ["", "etc", "passwd"].join("/"); fs.readFileSync(p, "utf8");',
    });
    assert.equal(escapeRead.ok, false);
    assert.match(escapeRead.error || escapeRead.stderr || '', /ERR_ACCESS_DENIED|access denied|permission/i);

    const spawnBlocked = await runtime.runCode('permws', 'javascript', {
      code: 'const cp = require("child_process"); cp.execSync("whoami");',
    });
    assert.equal(spawnBlocked.ok, false);
    assert.match(spawnBlocked.error || spawnBlocked.stderr || '', /ERR_ACCESS_DENIED|access denied|permission/i);
  } finally {
    runtime.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('server-sandbox: linux_bwrap executes runCode & vm_exec with --unshare-net by default, mounts UDS egress on opt-in, and strict mode fails closed', async () => {
  const { EventEmitter } = await import('node:events');
  const { buildBwrapMountArgs } = await import('../server-sandbox.mjs');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sandbox-bwrap-'));

  const offlineArgs = buildBwrapMountArgs({
    workspaceHostDir: '/tmp/ws1',
    allowNetwork: false,
    command: 'ls',
    commandArgs: ['-la'],
  });
  assert.ok(offlineArgs.includes('--unshare-net'));
  assert.ok(offlineArgs.includes('--die-with-parent'));
  assert.ok(offlineArgs.includes('--bind'));
  assert.ok(offlineArgs.includes('/tmp/ws1'));
  assert.ok(offlineArgs.includes('/workspace'));

  const onlineArgs = buildBwrapMountArgs({
    workspaceHostDir: '/tmp/ws1',
    netHostDir: '/tmp/ws1/.aikb-net',
    allowNetwork: true,
    command: 'python3',
    commandArgs: ['-I', '/workspace/app.py'],
  });
  assert.ok(onlineArgs.includes('--unshare-net')); // still unshared network namespace, routed through mounted UDS!
  assert.ok(onlineArgs.includes('/run/aikb-net'));

  // Mock bwrap spawn + bridge lifecycle
  const spawned = [];
  const runtime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'workspaces'),
    snapshotsDir: path.join(tmpRoot, 'snapshots'),
    bwrapProbe: { available: true, version: 'bubblewrap 0.9.0', reason: '' },
    bwrapBin: 'bwrap',
    createUnixBridge: async sockPath => {
      fs.mkdirSync(path.dirname(sockPath), { recursive: true });
      fs.writeFileSync(sockPath, '');
      return { socketPath: sockPath, async close() {} };
    },
    spawnImpl: (bin, args) => {
      spawned.push({ bin, args });
      const ev = new EventEmitter();
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => {};
      queueMicrotask(() => {
        ev.stdout.emit('data', Buffer.from('bwrap-isolated-ok\n'));
        ev.emit('close', 0);
      });
      return ev;
    },
  });

  // Fail-closed strict runtime when bwrap is unavailable
  const strictRuntime = createExpressSandboxRuntime({
    baseDir: path.join(tmpRoot, 'strict-ws'),
    snapshotsDir: path.join(tmpRoot, 'strict-snaps'),
    bwrapProbe: { available: false, reason: 'userns disabled' },
    requireIsolation: true,
  });

  try {
    assert.equal(runtime.getIsolationCapabilities().bwrapAvailable, true);
    const execRes = await runtime.exec('bw1', { command: 'ls', args: ['.'] });
    assert.equal(execRes.ok, true);
    assert.equal(execRes.isolationTier, 'linux_bwrap');
    assert.equal(execRes.networkPolicy, 'offline');
    assert.equal(spawned[0].bin, 'bwrap');
    assert.ok(spawned[0].args.includes('--unshare-net'));

    runtime.setWorkspaceNetworkPolicy('bw1', 'egress_proxy');
    const netRun = await runtime.runCode('bw1', 'python', { code: 'print(123)' });
    assert.equal(netRun.ok, true);
    assert.equal(netRun.networkPolicy, 'egress_proxy');
    assert.ok(spawned[1].args.includes('/run/aikb-net'));

    const strictRun = await strictRuntime.runCode('s1', 'python', { code: 'print(1)' });
    assert.equal(strictRun.ok, false);
    assert.match(strictRun.error, /isolation unavailable/i);
    const strictExec = await strictRuntime.exec('s1', { command: 'ls', args: [] });
    assert.equal(strictExec.ok, false);
    assert.match(strictExec.error, /isolation unavailable/i);
  } finally {
    runtime.dispose();
    strictRuntime.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

