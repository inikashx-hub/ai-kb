import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMcpEcosystem,
  analyzeMcpInterfaceDesign,
  auditMcpConnectorSecurity,
  augmentMcpToolDefinition,
  buildCuratedDirectoryStatusList,
  buildDynamicClientRegistrationRequest,
  buildMcpGeminiToolDeclarations,
  buildOAuth21AuthorizeUrl,
  classifyMcpToolAccess,
  computeMcpManifestDigest,
  evaluateInjectedMcpFault,
  executeWithAsyncTaskPolling,
  filterMcpMarketplace,
  normalizeMcpProtocolProfile,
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
});
