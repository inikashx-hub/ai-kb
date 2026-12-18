import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMcpEcosystem,
  buildMcpGeminiToolDeclarations,
  buildScaleMcpSyncLedger,
  computeMcpManifestDigest,
  diffScaleMcpConnectorManifest,
  normalizeEcosystemRoutingConfig,
  retrieveMcpToolsForIntent,
  selectCoarseMcpConnectorsDetailed,
} from './index.js';

function makeSiteConnector(id: string, name: string, origin: string, tools: Array<{ name: string; desc: string; readOnly?: boolean }>) {
  const mappedTools = tools.map(t => ({
    name: t.name,
    description: t.desc,
    annotations: { readOnlyHint: t.readOnly !== false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: `${name} item identifier` },
        query: { type: 'string', description: `Query or payload for ${t.name}` },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional metadata tags' },
      },
      required: ['query'],
    },
  }));
  const resources = [{ uri: `webmcp://${id}/state`, name: `${name} State`, mimeType: 'application/json' }];
  return {
    id,
    name,
    transport: 'webmcp_bridge',
    endpoint: `${origin}/mcp`,
    enabled: true,
    enabledRoles: ['coordinator', 'worker'],
    status: 'ready',
    attestedDigest: computeMcpManifestDigest(mappedTools, resources),
    lastSyncedAt: '2026-12-17T10:00:00.000Z',
    scaleMcpAutoSynced: true,
    twoWayChannel: {
      origin,
      manifestSource: 'synthesized',
    },
    tools: mappedTools,
    resources,
  };
}

const FIVE_SITE_FLEET = [
  {
    id: 'builtin-kb',
    name: 'Local Study KB',
    builtIn: true,
    transport: 'in_process',
    enabled: true,
    enabledRoles: ['coordinator', 'worker'],
    tools: [
      {
        name: 'search_local_notes',
        description: 'Search local knowledge base markdown files',
        annotations: { readOnlyHint: true },
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      },
    ],
    resources: [],
  },
  makeSiteConnector('coursera', 'Coursera Portal', 'https://coursera.example.com', [
    { name: 'read_coursework', desc: 'Read Coursera assignment deadlines and syllabus progress', readOnly: true },
    { name: 'submit_forum_reply', desc: 'Post a reply to Coursera course forum', readOnly: false },
    { name: 'get_quiz_grades', desc: 'Fetch graded quiz scores from Coursera', readOnly: true },
  ]),
  makeSiteConnector('notion', 'Notion Notes', 'https://notion.example.com', [
    { name: 'read_workspace_pages', desc: 'Read Notion study notes and syllabus database pages', readOnly: true },
    { name: 'append_database_entry', desc: 'Sync coursework deadlines or study notes into Notion Notes database', readOnly: false },
    { name: 'archive_old_page', desc: 'Archive an outdated Notion page', readOnly: false },
  ]),
  makeSiteConnector('drive', 'Google Drive Docs', 'https://drive.example.com', [
    { name: 'list_drive_files', desc: 'List spreadsheets and slide decks in Google Drive', readOnly: true },
    { name: 'share_drive_doc', desc: 'Update sharing ACL on a Drive document', readOnly: false },
    { name: 'export_pdf_report', desc: 'Export Drive doc as PDF', readOnly: true },
  ]),
  makeSiteConnector('linear', 'Linear Issues', 'https://linear.example.com', [
    { name: 'search_sprint_issues', desc: 'Search engineering bug tickets in Linear', readOnly: true },
    { name: 'create_linear_ticket', desc: 'Create a new Linear sprint issue ticket', readOnly: false },
    { name: 'close_issue', desc: 'Close completed Linear issue', readOnly: false },
  ]),
  makeSiteConnector('github', 'GitHub Repos', 'https://github.example.com', [
    { name: 'list_pull_requests', desc: 'List open pull requests in GitHub repository', readOnly: true },
    { name: 'merge_pull_request', desc: 'Merge approved GitHub pull request', readOnly: false },
    { name: 'read_ci_logs', desc: 'Inspect GitHub Actions workflow logs', readOnly: true },
  ]),
];

test('MCP Routing Step 4: normalizeEcosystemRoutingConfig clamps and preserves backward-compatible defaults', () => {
  const defaults = normalizeEcosystemRoutingConfig();
  assert.equal(defaults.mode, 'static_all');
  assert.equal(defaults.topK, 6);
  assert.equal(defaults.coarseToFineSites, false);
  assert.equal(defaults.coarseSiteLimit, 2);
  assert.equal(defaults.autoSyncOnConnect, true);
  assert.equal(defaults.lazySchemas, false);

  const clamped = normalizeEcosystemRoutingConfig({
    mode: 'rag_mcp_adaptive',
    topK: 99,
    coarseToFineSites: true,
    coarseSiteLimit: 0,
    autoSyncOnConnect: false,
    lazySchemas: true,
  });
  assert.equal(clamped.mode, 'rag_mcp_adaptive');
  assert.equal(clamped.topK, 16);
  assert.equal(clamped.coarseToFineSites, true);
  assert.equal(clamped.coarseSiteLimit, 1);
  assert.equal(clamped.autoSyncOnConnect, false);
  assert.equal(clamped.lazySchemas, true);
});

test('MCP Routing Step 4: Coarse-to-Fine Stage 1 narrows N=5 websites to Top-2 targets and cuts prompt tokens >= 50%', () => {
  const stage1 = selectCoarseMcpConnectorsDetailed(FIVE_SITE_FLEET, {
    query: 'Sync Coursera coursework assignment into Notion Notes database',
    role: 'worker',
    maxConnectors: 2,
    minConnectors: 1,
  });

  assert.equal(stage1.selected.length, 2);
  assert.equal(stage1.matchedSites.length, 2);
  assert.ok(stage1.skippedSites.length >= 4);
  const selectedIds = stage1.selected.map(c => c.id);
  assert.ok(selectedIds.includes('coursera'), `Expected coursera in ${selectedIds.join(',')}`);
  assert.ok(selectedIds.includes('notion'), `Expected notion in ${selectedIds.join(',')}`);

  const routed = retrieveMcpToolsForIntent({
    connectors: FIVE_SITE_FLEET,
    query: 'Sync Coursera coursework assignment into Notion Notes database',
    role: 'worker',
    routingConfig: {
      mode: 'rag_mcp_adaptive',
      topK: 3,
      coarseToFineSites: true,
      coarseSiteLimit: 2,
      lazySchemas: true,
    },
  });

  assert.equal(routed.hierarchicalStage1Used, true);
  assert.equal(routed.scannedConnectorCount, 2);
  assert.equal(routed.eligibleConnectorCount, FIVE_SITE_FLEET.length);
  assert.ok(routed.stage1SavingsPct >= 50, `Expected stage1SavingsPct >= 50, got ${routed.stage1SavingsPct}`);
  assert.equal(routed.stage1MatchedSites.length, 2);
  assert.ok(routed.stage1SkippedSites.length >= 4);
  assert.ok(routed.selectedTools.length <= 3);
  assert.ok(routed.selectedTools.some(t => t.serverId === 'coursera' || t.serverId === 'notion'));
  assert.ok(routed.tokenBudget.savedPct >= 50, `Expected token savings >= 50%, got ${routed.tokenBudget.savedPct}%`);
});

test('MCP Routing Step 4: lazySchemas shrinks non-top-1 declarations to compact stubs while preserving top schema', () => {
  const fullPack = buildMcpGeminiToolDeclarations(FIVE_SITE_FLEET, 'worker', 3, {
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 3, coarseToFineSites: true, coarseSiteLimit: 2, lazySchemas: false },
    userIntentText: 'Sync Coursera coursework assignment into Notion Notes',
  });
  const lazyPack = buildMcpGeminiToolDeclarations(FIVE_SITE_FLEET, 'worker', 3, {
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 3, coarseToFineSites: true, coarseSiteLimit: 2, lazySchemas: true },
    userIntentText: 'Sync Coursera coursework assignment into Notion Notes',
  });

  assert.equal(lazyPack.declarations.length, fullPack.declarations.length);
  const lazyCount = lazyPack.routingTrace.selectedTools.filter((t: any) => t.lazySchemaStub).length;
  const fullCount = lazyPack.routingTrace.selectedTools.filter((t: any) => !t.lazySchemaStub).length;
  assert.ok(fullCount >= 1);
  assert.ok(lazyCount >= 1);
  assert.ok(JSON.stringify(lazyPack.declarations).length < JSON.stringify(fullPack.declarations).length);
});

test('MCP Routing Step 4: ScaleMCP diffScaleMcpConnectorManifest and buildScaleMcpSyncLedger track sync & drift', () => {
  const prev = FIVE_SITE_FLEET[1].tools;
  const next = [
    { ...prev[0], description: 'Updated assignment syllabus reader with rubric' }, // changed
    prev[2], // unchanged
    { name: 'export_certificate', description: 'Export Coursera completion certificate', inputSchema: { type: 'object', properties: {} } }, // added
  ];
  const diff = diffScaleMcpConnectorManifest(prev, next);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.addedTools, ['export_certificate']);
  assert.deepEqual(diff.removedTools, ['submit_forum_reply']);
  assert.deepEqual(diff.changedTools, ['read_coursework']);

  const ledger = buildScaleMcpSyncLedger({
    connectors: [
      FIVE_SITE_FLEET[0],
      { ...FIVE_SITE_FLEET[1], twoWayChannel: { origin: 'https://coursera.example.com', manifestSource: 'webmcp_well_known' } },
      { ...FIVE_SITE_FLEET[2], driftDetected: true },
      { ...FIVE_SITE_FLEET[3], lastSyncedAt: '', attestedDigest: '', scaleMcpAutoSynced: false },
      { ...FIVE_SITE_FLEET[4], status: 'error' },
    ],
    syncMeta: {
      lastFullSyncAt: '2026-12-17T12:00:00.000Z',
      syncRunCount: 4,
      indexVersion: 7,
      lastSyncSummary: 'Synced 5 site(s)',
    },
  });

  assert.equal(ledger.totalCount, 5);
  assert.equal(ledger.syncedCount, 2);
  assert.equal(ledger.driftCount, 1);
  assert.equal(ledger.staleCount, 1);
  assert.equal(ledger.errorCount, 1);
  assert.equal(ledger.indexVersion, 7);
  assert.equal(ledger.syncRunCount, 4);
  assert.equal(ledger.entries[1].syncSource, 'well_known_webmcp');
  assert.equal(ledger.entries[2].syncStatus, 'drift_flagged');
  assert.equal(ledger.entries[3].syncStatus, 'stale');
  assert.equal(ledger.entries[4].syncStatus, 'error');

  const eco = analyzeMcpEcosystem({
    connectors: FIVE_SITE_FLEET,
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 3, coarseToFineSites: true, coarseSiteLimit: 2 },
    query: 'Create Linear sprint issue',
    scaleMcpSync: ledger,
  });
  assert.equal(eco.scaleMcpSync.indexVersion, 7);
  assert.equal(eco.routingPreview.hierarchicalStage1Used, true);
});
