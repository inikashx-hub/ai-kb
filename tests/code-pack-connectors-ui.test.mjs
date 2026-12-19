import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodingSessionManager } from '../server-coding.mjs';
import { getDomainPackChromeCopy } from '../web/lib/coding-session-core.mjs';

test('Category 5: Code-pack Repo/CI slot connectors persist safely (0o600, masked secrets), validate inputs, and populate live Repo & CI brief', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-cat5-'));
  const manager = createCodingSessionManager({
    workspaceRoot: process.cwd(),
    dataDir: tmpDir,
  });

  try {
    // 1. Default 3 unlinked Code slots exist
    const initial = manager.getCodeSlotConnectors({ workspaceId: 'default' });
    assert.equal(initial.ok, true);
    assert.deepEqual(
      initial.connectors.map(c => c.slotId).sort(),
      ['architecture', 'code', 'ops']
    );
    assert.ok(initial.connectors.every(c => !c.connected && !c.hasToken));

    // 2. Reject invalid HTTPS/SSRF URL & bad repo slug
    const badUrl = await manager.upsertCodeSlotConnector({
      workspaceId: 'default',
      slotId: 'code',
      input: {
        provider: 'github',
        repoSlug: 'acme/app',
        apiBaseUrl: 'http://169.254.169.254/latest/meta-data',
      },
    });
    assert.equal(badUrl.ok, false);
    assert.equal(badUrl.status, 400);

    // 3. Save GitHub code slot with token; ensure secret is NEVER echoed in response
    const savedCode = await manager.upsertCodeSlotConnector({
      workspaceId: 'default',
      slotId: 'code',
      input: {
        provider: 'github',
        repoSlug: 'acme/platform-api',
        targetBranch: 'main',
        ciWorkflow: 'ci.yml',
        token: 'ghp_SUPERSECRETTOKEN9999',
      },
    });
    assert.equal(savedCode.ok, true);
    assert.equal(savedCode.connector.connected, true);
    assert.equal(savedCode.connector.hasToken, true);
    assert.equal(savedCode.connector.maskedToken, 'ghp_••••9999');
    assert.equal('token' in savedCode.connector, false);
    assert.equal(JSON.stringify(savedCode).includes('SUPERSECRETTOKEN'), false);

    // 4. Save Linear ops slot and confirm 0o600 file permissions
    const savedOps = await manager.upsertCodeSlotConnector({
      workspaceId: 'default',
      slotId: 'ops',
      input: {
        provider: 'linear',
        projectKey: 'OPS',
      },
    });
    assert.equal(savedOps.ok, true);
    const storePath = path.join(tmpDir, 'code-connectors.json');
    const mode = fs.statSync(storePath).mode & 0o777;
    assert.equal(mode, 0o600);
    const rawStore = fs.readFileSync(storePath, 'utf8');
    assert.equal(rawStore.includes('SUPERSECRETTOKEN'), false);
    assert.match(rawStore, /enc:v1:/);

    // 5. Updating repo/branch without sending token preserves existing token
    const updated = await manager.upsertCodeSlotConnector({
      workspaceId: 'default',
      slotId: 'code',
      input: {
        provider: 'github',
        repoSlug: 'acme/platform-api',
        targetBranch: 'develop',
        ciWorkflow: 'build.yml',
      },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.connector.targetBranch, 'develop');
    assert.equal(updated.connector.hasToken, true);
    assert.equal(updated.connector.maskedToken, 'ghp_••••9999');

    // 6. Live Repo & CI brief surfaces linked slots & never leaks secrets
    const briefOut = manager.getCodePackBrief({ workspaceId: 'default' });
    assert.equal(briefOut.ok, true);
    assert.equal(briefOut.brief.connectedSlotsCount, 2);
    assert.match(briefOut.brief.headline, /2\/3 Repo\/CI slots linked/);
    assert.equal(JSON.stringify(briefOut).includes('SUPERSECRETTOKEN'), false);

    // 7. Workspace isolation: another workspace cannot see default bindings
    const other = manager.getCodeSlotConnectors({ workspaceId: 'other-ws' });
    assert.ok(other.connectors.every(c => !c.connected && !c.hasToken));

    // 8. Delete / unlink slot
    const deleted = await manager.deleteCodeSlotConnector({ workspaceId: 'default', slotId: 'code' });
    assert.equal(deleted.ok, true);
    const afterDelete = manager.getCodeSlotConnectors({ workspaceId: 'default' });
    const codeSlot = afterDelete.connectors.find(c => c.slotId === 'code');
    assert.equal(codeSlot?.connected, false);
    assert.equal(codeSlot?.hasToken, false);

    // 9. Code-native chrome copy removes study defaults
    const codeChrome = getDomainPackChromeCopy({ id: 'software-engineering', name: 'Code' });
    assert.equal(codeChrome.isCodePack, true);
    assert.ok(!JSON.stringify(codeChrome).match(/Weak Topics Drill|Mistake Radar Summary|Study Brief ready/i));
  } finally {
    manager.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
