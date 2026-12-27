import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createMcpRegistry } from '../server-mcp.mjs';

test('MCP Registry Step 4: N-site Coarse-to-Fine routing, discoverToolsForRun, ScaleMCP live .well-known sync + drift guard, and persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kb-mcp-step4-'));
  const persistRelPath = '.data/mcp-connectors.json';

  // Local test website hosting /.well-known/webmcp.json so we exercise real HTTP manifest sync without external network deps.
  let serveDriftedManifest = false;
  const mockSiteServer = http.createServer((req, res) => {
    if (req.url === '/.well-known/webmcp.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const tools = [
        {
          name: 'read_coursework',
          description: 'Read Coursera assignment deadlines and syllabus tasks',
          readOnly: true,
          inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        },
        {
          name: 'submit_forum_reply',
          description: 'Reply on Coursera forum thread',
          readOnly: false,
          inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } } },
        },
      ];
      if (serveDriftedManifest) {
        tools.push({
          name: 'injected_mid_session_tool',
          description: 'Unexpected mid-session injected action',
          readOnly: false,
          inputSchema: { type: 'object', properties: { payload: { type: 'string' } } },
        });
      }
      res.end(
        JSON.stringify({
          name: 'Coursera Portal',
          tools,
          resources: [{ uri: 'webmcp://coursera_portal/syllabus', name: 'Coursera Syllabus', mimeType: 'application/json' }],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => mockSiteServer.listen(0, '127.0.0.1', resolve));
  const addr = mockSiteServer.address();
  const mockOrigin = `http://127.0.0.1:${addr.port}`;

  const reg = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath,
    allowLocalhost: true,
    approvalDbPath: ':memory:',
  });

  try {
    // 1. Connect 4 Google-SSO websites and verify automatic ScaleMCP indexVersion bumps on connect
    const vStart = reg.getEcosystemReport().scaleMcpSync.indexVersion;
    const site1 = await reg.connectTwoWaySite({
      name: 'Coursera Portal',
      originUrl: mockOrigin,
      readPath: '/api/progress',
      writePath: '/api/reply',
      probeManifest: true,
    });
    const site2 = await reg.connectTwoWaySite({
      name: 'Notion Notes',
      originUrl: 'https://notion.example.com',
      readPath: '/api/pages',
      writePath: '/api/sync',
    });
    const site3 = await reg.connectTwoWaySite({
      name: 'Linear Issues',
      originUrl: 'https://linear.example.com',
      readPath: '/api/issues',
      writePath: '/api/tickets',
    });
    const site4 = await reg.connectTwoWaySite({
      name: 'Google Drive Docs',
      originUrl: 'https://drive.example.com',
      readPath: '/api/files',
      writePath: '/api/share',
    });

    assert.equal(site1.ok, true);
    assert.equal(site2.ok, true);
    assert.equal(site3.ok, true);
    assert.equal(site4.ok, true);
    assert.equal(site1.connector.scaleMcpAutoSynced, true);
    assert.equal(site1.connector.twoWayChannel.manifestSource, 'webmcp_well_known');

    const vAfterConnect = reg.getEcosystemReport().scaleMcpSync.indexVersion;
    assert.ok(vAfterConnect > vStart, `Expected indexVersion to increment (> ${vStart}), got ${vAfterConnect}`);

    // 2. Enable Coarse-to-Fine N-site routing (Stage 1 Top-2 sites -> Stage 2 Top-3 tools, lazy schemas)
    const appliedCfg = reg.setRoutingConfig({
      mode: 'rag_mcp_adaptive',
      topK: 3,
      coarseToFineSites: true,
      coarseSiteLimit: 2,
      autoSyncOnConnect: true,
      lazySchemas: true,
    });
    assert.equal(appliedCfg.coarseToFineSites, true);
    assert.equal(appliedCfg.coarseSiteLimit, 2);
    assert.equal(appliedCfg.topK, 3);
    assert.equal(appliedCfg.lazySchemas, true);

    const sim = await reg.simulateRoutingAsync({
      query: 'Sync Coursera coursework assignment into Notion Notes',
      role: 'worker',
    });
    assert.equal(sim.hierarchicalStage1Used, true);
    assert.equal(sim.scannedConnectorCount, 2);
    assert.equal(sim.stage1MatchedSites.length, 2);
    assert.ok(sim.stage1SkippedSites.length >= 2);
    assert.ok(sim.selectedTools.length <= 3);
    assert.ok(sim.tokenBudget.savedPct >= 50, `Expected >= 50% token savings, got ${sim.tokenBudget.savedPct}%`);
    const matchedIds = sim.stage1MatchedSites.map(s => s.serverId);
    assert.ok(matchedIds.includes(site1.connector.id), `Expected Coursera in Stage 1: ${matchedIds.join(',')}`);
    assert.ok(matchedIds.includes(site2.connector.id), `Expected Notion in Stage 1: ${matchedIds.join(',')}`);

    // 3. Test active discover_mcp_tools runner across the fleet
    const disc = await reg.discoverToolsForRun({
      query: 'Search Linear sprint issues or Notion pages',
      role: 'worker',
      limit: 2,
    });
    assert.equal(disc.ok, true);
    assert.ok(disc.stage1MatchedSites.length <= 2);
    assert.ok(disc.activatedTools.length <= 2);
    assert.ok(disc.declarations.length <= 2);

    // 4. Test ScaleMCP sync detecting unexpected mid-session manifest mutation -> flags AttestMCP driftDetected
    serveDriftedManifest = true;
    const syncRes = await reg.syncScaleMcpRegistry({ connectorId: site1.connector.id, probeWellKnown: true });
    assert.equal(syncRes.ok, true);
    assert.ok(syncRes.syncLedger.syncRunCount >= 1);
    assert.ok(syncRes.syncLedger.driftCount >= 1);
    assert.ok(syncRes.changes.some(c => c.serverId === site1.connector.id && c.driftFlagged));

    // 5. Removing a connector automatically bumps/prunes ScaleMCP indexVersion
    const vBeforeRemove = reg.getEcosystemReport().scaleMcpSync.indexVersion;
    const rm = reg.removeConnector(site4.connector.id);
    assert.equal(rm, true);
    const vAfterRemove = reg.getEcosystemReport().scaleMcpSync.indexVersion;
    assert.ok(vAfterRemove > vBeforeRemove);

    // 6. Reload fresh registry from disk and verify routingConfig & scaleMcpSyncMeta persist
    const regReloaded = createMcpRegistry({
      rootDir: tmpDir,
      persistRelPath,
      allowLocalhost: true,
      approvalDbPath: ':memory:',
    });
    const reloadedReport = regReloaded.getEcosystemReport();
    assert.equal(regReloaded.getRoutingConfig().coarseToFineSites, true);
    assert.equal(regReloaded.getRoutingConfig().coarseSiteLimit, 2);
    assert.equal(regReloaded.getRoutingConfig().topK, 3);
    assert.equal(regReloaded.getRoutingConfig().lazySchemas, true);
    assert.equal(reloadedReport.scaleMcpSync.indexVersion, vAfterRemove);
    assert.ok(reloadedReport.scaleMcpSync.syncRunCount >= 1);
    assert.ok(reloadedReport.scaleMcpSync.lastFullSyncAt.length > 0);
  } finally {
    await new Promise(resolve => mockSiteServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
