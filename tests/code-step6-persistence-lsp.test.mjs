import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createCodingSessionManager } from '../server-coding.mjs';

function withTempDataDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-step6-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    });
}

function withEnvOverrides(overrides, fn) {
  const saved = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    saved.set(k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of saved.entries()) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

test('Step 6: sessions, teamBoards, and permissionPolicies persist atomically across restarts', async () => {
  await withTempDataDir(async dataDir => {
    const ws = 'ws_step6_state';
    const mgr1 = createCodingSessionManager({ dataDir });
    const started = await mgr1.startSession({ workspaceId: ws, title: 'Persist check' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    const w = mgr1.writeFile({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/greet.ts',
      content: 'export function greet(name: string) { return `hi ${name}`; }\n',
    });
    assert.equal(w.ok, true);

    const rc = mgr1.addInlineReviewComment({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/greet.ts',
      line: 1,
      severity: 'info',
      body: 'Looks clean',
    });
    assert.equal(rc.ok, true);

    const diag = await mgr1.runDiagnostics({ workspaceId: ws, sessionId: sid, relPath: 'src/greet.ts' });
    assert.equal(diag.ok, true);

    const task = mgr1.createTeamTask({ workspaceId: ws, title: 'Ship Step 6', priority: 'high' });
    assert.equal(task.ok, true);

    const msg = mgr1.sendTeamMessage({ workspaceId: ws, from: 'lead', to: 'worker', body: 'Persist check' });
    assert.equal(msg.ok, true);

    const pol = mgr1.updatePermissionPolicy({
      workspaceId: ws,
      patch: {
        mode: 'auto_edit',
        allowRules: ['node --test'],
      },
    });
    assert.equal(pol.ok, true);

    mgr1.dispose();

    const statePath = path.join(dataDir, 'coding-state.json');
    assert.equal(fs.existsSync(statePath), true);
    const mode = fs.statSync(statePath).mode & 0o777;
    assert.equal(mode, 0o600);

    // Restart with a brand new manager instance pointing at the same dataDir
    const mgr2 = createCodingSessionManager({ dataDir });
    try {
      const listed = mgr2.listSessions(ws);
      const found = listed.find(s => s.sessionId === sid);
      assert.ok(found, 'Session should survive restart');
      assert.equal(found.title, 'Persist check');

      const comments = mgr2.listInlineReviewComments({ workspaceId: ws, sessionId: sid });
      assert.equal(comments.ok, true);
      assert.equal(comments.comments.length, 1);
      assert.equal(comments.comments[0].body, 'Looks clean');

      const team = mgr2.getTeamState({ workspaceId: ws });
      assert.equal(team.ok, true);
      assert.ok(team.tasks.some(t => t.title === 'Ship Step 6'));
      assert.ok(team.messages.some(m => m.body === 'Persist check'));

      const loadedPol = mgr2.getPermissionPolicy({ workspaceId: ws });
      assert.equal(loadedPol.ok, true);
      assert.equal(loadedPol.policy.mode, 'auto_edit');
      assert.ok(loadedPol.policy.allowRules.includes('node --test'));
    } finally {
      mgr2.dispose();
    }
  });
});

test('Step 6: local keys file (0o600) stabilizes teleport signatures & encrypted connectors across restarts, with env override', async () => {
  await withTempDataDir(async dataDir => {
    const ws = 'ws_step6_keys';
    const secretToken = 'ghp_testSecretTokenForStep6Persistence12345';
    let exportedBundle = null;
    let keyFileSnapshot = null;

    await withEnvOverrides(
      {
        AIKB_TELEPORT_SECRET: undefined,
        AIKB_CONNECTOR_KEY: undefined,
        AIKB_VAULT_SEAL_SECRET: undefined,
      },
      async () => {
        const mgr1 = createCodingSessionManager({ dataDir });
        const keysPath = path.join(dataDir, '.local-keys.json');
        assert.equal(fs.existsSync(keysPath), true);
        assert.equal(fs.statSync(keysPath).mode & 0o777, 0o600);
        keyFileSnapshot = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
        assert.match(keyFileSnapshot.teleportSigningKey, /^[0-9a-f]{64}$/i);
        assert.match(keyFileSnapshot.connectorSealKey, /^[0-9a-f]{64}$/i);

        const tp = await mgr1.createTeleportBundle({
          workspaceId: ws,
          sourceSurface: 'web',
          targetSurface: 'cli',
          threadTitle: 'Key continuity test',
        });
        assert.equal(tp.ok, true);
        exportedBundle = structuredClone(tp.bundle);

        const up = await mgr1.upsertCodeSlotConnector({
          workspaceId: ws,
          slotId: 'github',
          input: {
            provider: 'github',
            label: 'GitHub Main',
            repoSlug: 'acme/demo',
            enabled: true,
            token: secretToken,
          },
        });
        assert.equal(up.ok, true);
        assert.equal(up.connector.hasToken, true);

        // On-disk store must NOT contain plaintext token and must be encrypted with enc:v1:
        const rawStore = fs.readFileSync(path.join(dataDir, 'code-connectors.json'), 'utf8');
        assert.equal(rawStore.includes(secretToken), false);
        assert.equal(rawStore.includes('enc:v1:'), true);
        assert.equal(fs.statSync(path.join(dataDir, 'code-connectors.json')).mode & 0o777, 0o600);
        mgr1.dispose();

        // Restart: same keys loaded, teleport bundle verifies, connector unseals cleanly
        const mgr2 = createCodingSessionManager({ dataDir });
        try {
          const resumed = mgr2.resumeTeleportBundle({
            workspaceId: ws,
            bundleJson: exportedBundle,
          });
          assert.equal(resumed.ok, true);

          const conns = mgr2.getCodeSlotConnectors({ workspaceId: ws });
          const gh = conns.connectors.find(c => c.slotId === 'github');
          assert.ok(gh);
          assert.equal(gh.hasToken, true);

          // Re-saving metadata without passing token preserves the unsealed token across restart
          const updated = await mgr2.upsertCodeSlotConnector({
            workspaceId: ws,
            slotId: 'github',
            input: {
              provider: 'github',
              label: 'GitHub Renamed',
              repoSlug: 'acme/demo',
              enabled: true,
            },
          });
          assert.equal(updated.ok, true);
          assert.equal(updated.connector.hasToken, true);
        } finally {
          mgr2.dispose();
        }
      }
    );

    // Env overrides take precedence over .local-keys.json
    await withEnvOverrides(
      {
        AIKB_TELEPORT_SECRET: 'explicit-env-override-secret-step6',
        AIKB_CONNECTOR_KEY: 'explicit-env-override-connector-key-step6',
      },
      async () => {
        const mgr3 = createCodingSessionManager({ dataDir });
        try {
          const rejected = mgr3.resumeTeleportBundle({
            workspaceId: ws,
            bundleJson: exportedBundle,
          });
          assert.equal(rejected.ok, false);
          assert.match(String(rejected.error || ''), /signature verification failed/i);

          const conns = mgr3.getCodeSlotConnectors({ workspaceId: ws });
          const gh = conns.connectors.find(c => c.slotId === 'github');
          assert.ok(gh);
          assert.equal(gh.hasToken, false);
        } finally {
          mgr3.dispose();
        }
      }
    );
  });
});

test('Step 6: warm pooled TS LSP daemon reuses PID, sends incremental didChange on edit, and cleans up on dispose', async () => {
  await withTempDataDir(async dataDir => {
    const ws = 'ws_step6_lsp';
    const mgr = createCodingSessionManager({ dataDir });
    const started = await mgr.startSession({ workspaceId: ws, title: 'LSP pool test' });
    assert.equal(started.ok, true);
    const sid = started.session.sessionId;

    mgr.writeFile({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/calc.ts',
      content: 'export function addValues(a: number, b: number): number {\n  return a + b;\n}\n',
    });

    // First call spawns daemon
    const syms1 = await mgr.lspSymbols({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/calc.ts',
    });
    assert.equal(syms1.ok, true);
    assert.ok(syms1.symbols.some(s => s.name === 'addValues'));

    const stats1 = mgr.getLspPoolStats();
    assert.equal(stats1.activeDaemons, 1);
    assert.equal(stats1.idleTtlMs, 5 * 60 * 1000);
    const firstPid = stats1.daemons[0].pid;
    assert.ok(firstPid, 'LSP daemon should have a live PID');
    const didChangeAfterOpen = stats1.daemons[0].didChangeCount;
    assert.equal(didChangeAfterOpen, 0);

    // Second call with unchanged file reuses PID and does NOT emit didChange
    const hover = await mgr.lspHover({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/calc.ts',
      line: 1,
      column: 17,
    });
    assert.equal(hover.ok, true);
    const stats2 = mgr.getLspPoolStats();
    assert.equal(stats2.activeDaemons, 1);
    assert.equal(stats2.daemons[0].pid, firstPid);
    assert.equal(stats2.daemons[0].reuseCount >= 1, true);
    assert.equal(stats2.daemons[0].didChangeCount, 0);

    // Edit file on disk -> next call reuses same PID and sends incremental didChange
    mgr.writeFile({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/calc.ts',
      content: 'export function addValues(a: number, b: number): number {\n  return a + b;\n}\nexport function mulValues(a: number, b: number): number {\n  return a * b;\n}\n',
    });

    const syms2 = await mgr.lspSymbols({
      workspaceId: ws,
      sessionId: sid,
      path: 'src/calc.ts',
    });
    assert.equal(syms2.ok, true);
    assert.ok(syms2.symbols.some(s => s.name === 'mulValues'));

    const stats3 = mgr.getLspPoolStats();
    assert.equal(stats3.activeDaemons, 1);
    assert.equal(stats3.daemons[0].pid, firstPid);
    assert.equal(stats3.daemons[0].didChangeCount >= 1, true);

    mgr.dispose();
    assert.equal(mgr.getLspPoolStats().activeDaemons, 0);
  });
});
