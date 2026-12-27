import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISCOVER_MCP_TOOLS_DECLARATION,
  MAX_MCP_POLL_INTERVAL_MS,
  analyzeMcpEcosystem,
  analyzeMcpInterfaceDesign,
  auditMcpConnectorSecurity,
  augmentMcpToolDefinition,
  buildAuthServerWellKnownUrls,
  buildCuratedDirectoryStatusList,
  buildDynamicClientRegistrationRequest,
  buildMcpGeminiToolDeclarations,
  buildOAuth21AuthorizeUrl,
  clampMcpPollIntervalMs,
  classifyMcpToolAccess,
  computeMcpManifestDigest,
  convertJsonSchemaToGeminiParameters,
  evaluateInjectedMcpFault,
  executeWithAsyncTaskPolling,
  filterMcpMarketplace,
  formatMcpToolResultAsCitation,
  mergeMcpMarketplaceWithRegistry,
  normalizeMcpProtocolProfile,
  normalizeMcpRegistrySearchResponse,
  normalizeMcpTaskRecord,
  parseMcpRegistryServerEntry,
  retrieveMcpToolsForIntent,
  runMcpConnectorReliabilityBenchmark,
  validateMcpEndpointUrl,
  validateRemoteOAuthUrl,
} from './index.js';

const SAMPLE_CONNECTOR = {
  id: 'docs-srv',
  name: 'Docs Server',
  transport: 'streamable_http',
  endpoint: 'https://docs.example.com/mcp',
  hasAuth: true,
  tools: [
    {
      name: 'search_notes',
      description: 'Search study notes by keyword. Read-only. Example: search_notes({"query":"repo"}).',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Search query' } },
        required: ['query'],
      },
    },
    {
      name: 'append_note',
      description: 'Append text to note',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' } },
        required: ['id', 'text'],
      },
    },
  ],
  resources: [{ uri: 'notes://index', name: 'Notes Index', mimeType: 'text/markdown' }],
};

test('MCP domain: Security audit, manifest attestation, design audit, and URL checks agree', () => {
  assert.equal(classifyMcpToolAccess(SAMPLE_CONNECTOR.tools[0]), 'read');
  assert.equal(classifyMcpToolAccess(SAMPLE_CONNECTOR.tools[1]), 'write');

  const digest = computeMcpManifestDigest(SAMPLE_CONNECTOR.tools, SAMPLE_CONNECTOR.resources);
  assert.ok(digest.startsWith('mcpv1-'));

  const audit = auditMcpConnectorSecurity({ ...SAMPLE_CONNECTOR, attestedDigest: digest }, [SAMPLE_CONNECTOR]);
  assert.equal(audit.attested, true);
  assert.equal(audit.driftDetected, false);
  assert.equal(audit.readToolCount, 1);
  assert.equal(audit.writeToolCount, 1);

  assert.equal(validateMcpEndpointUrl('http://127.0.0.1/mcp').ok, false);
  assert.equal(validateMcpEndpointUrl('https://mcp.example.com/sse').ok, true);

  const aug = augmentMcpToolDefinition(SAMPLE_CONNECTOR.tools[1]);
  assert.ok(aug.postSchemaRichnessPct >= 75);
  const design = analyzeMcpInterfaceDesign(SAMPLE_CONNECTOR);
  assert.equal(design.granularity.toolCount, 2);
});

test('MCP domain: Protocol negotiation, async task polling, and RAG-MCP routing integrate', async () => {
  const prof = normalizeMcpProtocolProfile({ protocolVersion: '2026-07-28', stateless: true }, { attested: true });
  assert.equal(prof.stateless, true);
  assert.equal(prof.handshakeMode, 'stateless_direct');

  let polls = 0;
  const polled = await executeWithAsyncTaskPolling({
    connectorId: 'docs-srv',
    toolName: 'search_notes',
    defaultIntervalMs: 20,
    invokeInitial: async () => ({ task: { taskId: 'task-101', status: 'working', pollInterval: 20 } }),
    pollTask: async () => {
      polls++;
      return { task: { taskId: 'task-101', status: 'completed', result: { content: [{ type: 'text', text: 'Done' }] } } };
    },
  });
  assert.equal(polls, 1);
  assert.equal(polled.result.content[0].text, 'Done');

  const decls = buildMcpGeminiToolDeclarations([SAMPLE_CONNECTOR], 'worker', 16, {
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 1 },
    userIntentText: 'search study notes',
  });
  assert.equal(decls.declarations.length, 1);

  const routed = retrieveMcpToolsForIntent({
    connectors: [SAMPLE_CONNECTOR],
    query: 'search notes',
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 1 },
  });
  assert.equal(routed.selectedTools.length, 1);
  const eco = analyzeMcpEcosystem({ connectors: [SAMPLE_CONNECTOR], query: 'notes' });
  assert.equal(eco.topology.totalTools, 2);
});

test('MCP domain: Fault injection, benchmark runner, directory, and OAuth DCR helpers work cleanly', async () => {
  const fault1 = evaluateInjectedMcpFault({ mode: 'transient_503', probability: 1, recoverOnRetry: true }, 1);
  const fault2 = evaluateInjectedMcpFault({ mode: 'transient_503', probability: 1, recoverOnRetry: true }, 2);
  assert.equal(fault1.inject, true);
  assert.equal(fault2.recovered, true);

  const bench = await runMcpConnectorReliabilityBenchmark({ connector: SAMPLE_CONNECTOR });
  assert.equal(bench.overallScorePct, 100);

  const dir = buildCuratedDirectoryStatusList({ env: { SLACK_CLIENT_ID: 'id', SLACK_CLIENT_SECRET: 'sec' } });
  assert.ok(dir.some(d => d.providerId === 'slack' && d.oauthConfigured));

  const market = filterMcpMarketplace(undefined, { query: 'postgres' });
  assert.equal(market.length, 1);
  assert.equal(validateRemoteOAuthUrl('https://169.254.169.254/latest').ok, false);
  const dcr = buildDynamicClientRegistrationRequest({ redirectUri: 'https://app.example.com/cb' });
  assert.deepEqual(dcr.redirect_uris, ['https://app.example.com/cb']);
  const authUrl = buildOAuth21AuthorizeUrl({
    authorizationEndpoint: 'https://auth.example.com/authorize',
    clientId: 'cid-1',
    codeChallenge: 'abc',
  });
  assert.ok(authUrl.includes('code_challenge=abc'));

  const wellKnown = buildAuthServerWellKnownUrls('https://auth.example.com/tenant/a');
  assert.equal(wellKnown[2], 'https://auth.example.com/tenant/a/.well-known/openid-configuration');
});

test('MCP scale: server.json Registry parsing, 1,000-connector hierarchical routing, ToolDerive prereqs, and lazy schemas', () => {
  // 1. Official MCP Registry server.json parsing (remote HTTP + npm stdio + SSRF block)
  const parsedHttp = parseMcpRegistryServerEntry({
    server: {
      name: 'io.github.example/billing-analytics',
      title: 'Billing Analytics',
      description: 'Inspect cloud invoices and Stripe revenue cohorts',
      version: '1.2.0',
      remotes: [{ type: 'streamable-http', url: 'https://mcp.billing.example.com/mcp' }],
    },
  });
  assert.ok(parsedHttp);
  assert.equal(parsedHttp.transport, 'streamable_http');
  assert.equal(parsedHttp.category, 'cloud');
  assert.equal(parsedHttp.endpoint, 'https://mcp.billing.example.com/mcp');

  const parsedNpm = parseMcpRegistryServerEntry({
    server: {
      name: 'io.github.example/filesystem-tools',
      description: 'Read local git repo files and run tests',
      packages: [{ registryType: 'npm', identifier: '@modelcontextprotocol/server-filesystem' }],
    },
  });
  assert.ok(parsedNpm);
  assert.equal(parsedNpm.transport, 'stdio');
  assert.equal(parsedNpm.command, 'npx');
  assert.deepEqual(parsedNpm.args, ['-y', '@modelcontextprotocol/server-filesystem']);

  const normalizedReg = normalizeMcpRegistrySearchResponse({
    servers: [
      {
        server: {
          name: 'io.bad/ssrf',
          remotes: [{ type: 'streamable-http', url: 'https://169.254.169.254/latest' }],
        },
      },
      {
        server: {
          name: 'io.github.example/billing-analytics',
          title: 'Billing Analytics',
          description: 'Revenue reports',
          remotes: [{ type: 'streamable-http', url: 'https://mcp.billing.example.com/mcp' }],
        },
      },
    ],
  });
  assert.equal(normalizedReg.items.length, 1);

  const mergedMarket = mergeMcpMarketplaceWithRegistry({
    registryItems: normalizedReg.items,
    connectors: [{ id: 'reg-billing', endpoint: 'https://mcp.billing.example.com/mcp', status: 'connected', hasAuth: true, tools: [{ name: 'q' }] }],
    query: 'billing',
  });
  const billingItem = mergedMarket.find((x: any) => x.endpoint === 'https://mcp.billing.example.com/mcp');
  assert.ok(billingItem);
  assert.equal(billingItem.connected, true);

  // 2. 1,000 connectors / 5,000 tools hierarchical coarse-to-fine routing + O(T) ecosystem audit
  const fleet = Array.from({ length: 1000 }, (_, i) => {
    const isTarget = i === 742;
    return {
      id: `srv-${i}`,
      name: isTarget ? 'Incident Response Pager' : `Utility Connector ${i}`,
      transport: 'streamable_http',
      enabled: true,
      enabledRoles: ['coordinator', 'worker'],
      tools: [
        {
          name: isTarget ? 'list_active_incidents' : `ping_service_${i}`,
          description: isTarget
            ? 'List active on-call incidents and alert channels'
            : `Health check endpoint ${i} verbose status check telemetry`,
          annotations: { readOnlyHint: true },
          inputSchema: {
            type: 'object',
            properties: {
              filter: { type: 'string', description: 'Optional detailed query string filter for entries' },
              limit: { type: 'number', description: 'Maximum page size per response' },
            },
          },
        },
        {
          name: isTarget ? 'acknowledge_incident' : `inspect_record_${i}`,
          description: isTarget
            ? 'Acknowledge an active incident by incident_id'
            : `Inspect item ${i} details`,
          annotations: { readOnlyHint: !isTarget },
          inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Record identifier' } } },
        },
      ],
    };
  });

  const t0 = Date.now();
  const largeRoute = retrieveMcpToolsForIntent({
    connectors: fleet,
    query: 'check active on-call incidents',
    role: 'worker',
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 6, lazySchemas: true },
    includeDiscoveryMetaTool: true,
    lazySchemas: true,
  });
  const elapsedMs = Date.now() - t0;
  assert.ok(elapsedMs < 1500, `Expected fast hierarchical routing over 1,000 connectors, took ${elapsedMs}ms`);
  assert.equal(largeRoute.hierarchicalStage1Used, true);
  assert.equal(largeRoute.eligibleConnectorCount, 1000);
  assert.ok(largeRoute.scannedConnectorCount <= 24);
  assert.ok(largeRoute.selectedTools.some(t => t.toolName === 'list_active_incidents'));
  assert.ok(largeRoute.tokenBudget.savedPct >= 90);
  assert.equal(largeRoute.selectedTools[0].lazySchemaStub, false);
  assert.equal(largeRoute.selectedTools[5].lazySchemaStub, true);

  const largeEco = analyzeMcpEcosystem({
    connectors: fleet,
    query: 'on-call incidents',
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 4 },
  });
  assert.equal(largeEco.topology.totalConnectors, 1000);
  assert.equal(largeEco.topology.totalTools, 2000);

  // 3. ToolDerive prerequisite boosting on unmet parameter IDs
  const prereqConn = {
    id: 'slack-test',
    name: 'Slack',
    enabled: true,
    tools: [
      {
        name: 'post_message',
        description: 'Post message to channel',
        annotations: { readOnlyHint: false },
        inputSchema: { type: 'object', properties: { channel_id: { type: 'string' }, text: { type: 'string' } } },
      },
      {
        name: 'list_channels',
        description: 'List Slack channels and resolve channel IDs',
        annotations: { readOnlyHint: true },
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      },
    ],
  };
  const prereqPack = buildMcpGeminiToolDeclarations([prereqConn], 'worker', 16, {
    routingConfig: { mode: 'rag_mcp_adaptive', topK: 1 },
    userIntentText: 'Need channel_id before posting announcement',
    missingParams: ['channel_id'],
  });
  assert.equal(prereqPack.routingTrace.selectedTools[0].rawName, 'list_channels');
  assert.ok(prereqPack.routingTrace.selectedTools[0].prereqScore > 0);
});

test('P2 regression PR-01/PR-02/CC-02/CC-03: shared poll clamps, onError callback, hashed citation IDs, and lowercase schemas', async () => {
  // PR-01: normalizer and poll helper share MAX_MCP_POLL_INTERVAL_MS
  assert.equal(MAX_MCP_POLL_INTERVAL_MS, 30_000);
  const rec = normalizeMcpTaskRecord({ taskId: 'task-p2-1', pollIntervalMs: 10_000 });
  assert.equal(rec.pollInterval, 10_000);
  assert.equal(clampMcpPollIntervalMs(10_000), 10_000);
  assert.equal(clampMcpPollIntervalMs(99_999), MAX_MCP_POLL_INTERVAL_MS);

  // PR-02: offload and cancel errors surface through optional onError callback
  const reported: Array<{ stage: string; taskId: string }> = [];
  const ac = new AbortController();
  await assert.rejects(
    executeWithAsyncTaskPolling({
      connectorId: 'docs-srv',
      toolName: 'search_notes',
      signal: ac.signal,
      sharedContextStore: {
        offloadPollUpdate: () => {
          throw new Error('scs write failed');
        },
      },
      invokeInitial: async () => {
        setTimeout(() => ac.abort(), 15);
        return { task: { taskId: 'task-p2-err', status: 'working', pollInterval: 200 } };
      },
      pollTask: async () => ({ task: { taskId: 'task-p2-err', status: 'working' } }),
      cancelTask: async () => {
        throw new Error('cancel network error');
      },
      onError: (stage, _err, taskId) => {
        reported.push({ stage, taskId });
      },
    }),
    /cancelled/i
  );
  assert.ok(reported.some(r => r.stage === 'offload_poll' && r.taskId === 'task-p2-err'));
  assert.ok(reported.some(r => r.stage === 'cancel_task' && r.taskId === 'task-p2-err'));

  // CC-02: URLs sharing a 64-char prefix produce distinct citation IDs
  const sharedPrefix = 'https://docs.example.com/reference/very/long/stable/section/path/alpha/';
  const cited = formatMcpToolResultAsCitation('Web', 'web_search', {
    structuredContent: {
      hits: [
        { url: `${sharedPrefix}page-one`, title: 'Page One', snippet: 'Snippet 1' },
        { url: `${sharedPrefix}page-two`, title: 'Page Two', snippet: 'Snippet 2' },
      ],
    },
  });
  assert.equal(cited.addedSources.length, 2);
  assert.notEqual(cited.addedSources[0].id, cited.addedSources[1].id);

  // CC-03: lowercase JSON Schema types from DISCOVER_MCP_TOOLS_DECLARATION and converter
  assert.equal(DISCOVER_MCP_TOOLS_DECLARATION.parameters.type, 'object');
  assert.equal(DISCOVER_MCP_TOOLS_DECLARATION.parameters.properties.query.type, 'string');
  assert.equal(DISCOVER_MCP_TOOLS_DECLARATION.parameters.properties.limit.type, 'integer');
  const converted = convertJsonSchemaToGeminiParameters({
    type: 'object',
    properties: {
      tags: { type: 'array', items: { type: 'string' } },
      count: { type: 'integer' },
      flag: { type: 'boolean' },
    },
  });
  assert.equal(converted.type, 'object');
  assert.equal(converted.properties.tags.type, 'array');
  assert.equal(converted.properties.tags.items.type, 'string');
  assert.equal(converted.properties.count.type, 'integer');
  assert.equal(converted.properties.flag.type, 'boolean');
});
