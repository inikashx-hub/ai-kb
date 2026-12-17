import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_SEARCH_STATUS_RESOURCE_URI,
  assignWebCiteKeys,
  buildGroundedSearchPrompt,
  computeContentFingerprint,
  extractGeminiInteractionSearchResult,
  filterHitsByDomains,
  formatPassageMcpResult,
  formatRealtimeSearchMcpResult,
  formatVerifyClaimsMcpResult,
  formatWatchDeltaMcpResult,
  normalizePassageArgs,
  normalizeSearchArgs,
  normalizeSerpSearchHits,
  normalizeVerifyArgs,
  normalizeWatchDeltaArgs,
} from './web-search-mcp.js';
import {
  auditMcpToolDesignSmells,
  classifyMcpToolAccess,
  inspectMcpToolMetadata,
} from './index.js';

test('web-search-mcp: tool schema surface passes MCP design audit with 0 smells, read-only hints, and clean metadata', () => {
  assert.equal(BUILTIN_WEB_SEARCH_CONNECTOR_ID, 'realtime-web-search');
  assert.equal(REALTIME_WEB_SEARCH_TOOLS.length, 4);
  assert.equal(REALTIME_WEB_SEARCH_RESOURCES.length, 1);
  assert.equal(REALTIME_WEB_SEARCH_RESOURCES[0].uri, WEB_SEARCH_STATUS_RESOURCE_URI);

  for (const tool of REALTIME_WEB_SEARCH_TOOLS) {
    const designAudit = auditMcpToolDesignSmells(tool, REALTIME_WEB_SEARCH_TOOLS);
    assert.equal(designAudit.smellCount, 0, `Unexpected design smells on ${tool.name}: ${JSON.stringify(designAudit.smells)}`);
    assert.equal(designAudit.schemaRichnessPct, 100);
    assert.equal(classifyMcpToolAccess(tool), 'read');
    const secAudit = inspectMcpToolMetadata(tool, { connectorId: BUILTIN_WEB_SEARCH_CONNECTOR_ID, builtIn: false });
    assert.equal(secAudit.safe, true, `Unexpected metadata poison finding on ${tool.name}: ${JSON.stringify(secAudit.findings)}`);
    assert.equal(secAudit.findings.length, 0);
  }
});

test('web-search-mcp: argument normalizers validate bounds and reject SSRF / private / non-HTTP URLs', () => {
  assert.equal(normalizeSearchArgs({}).ok, false);
  const validSearch = normalizeSearchArgs({
    query: '  arXiv MCP 2026  ',
    recencyDays: 7,
    mode: 'deep',
    domains: ['https://www.arxiv.org/abs/1', 'docs.python.org', 'arxiv.org', 'bad domain!'],
  });
  assert.equal(validSearch.ok, true);
  if (validSearch.ok) {
    assert.equal(validSearch.args.query, 'arXiv MCP 2026');
    assert.equal(validSearch.args.recencyDays, 7);
    assert.equal(validSearch.args.mode, 'deep');
    assert.deepEqual(validSearch.args.domains, ['arxiv.org', 'docs.python.org']);
  }

  for (const unsafeUrl of [
    '',
    'ftp://example.com/file',
    'file:///etc/passwd',
    'http://127.0.0.1:8080/admin',
    'http://localhost:3000/api/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
  ]) {
    assert.equal(normalizePassageArgs({ url: unsafeUrl }).ok, false, `Should reject unsafe URL: ${unsafeUrl}`);
  }

  const validPassage = normalizePassageArgs({ url: 'https://arxiv.org/abs/2601.00001', focusQuery: 'latency', maxChars: 99999 });
  assert.equal(validPassage.ok, true);
  if (validPassage.ok) {
    assert.equal(validPassage.args.maxChars, 24000);
    assert.equal(validPassage.args.focusQuery, 'latency');
  }

  const verify = normalizeVerifyArgs({
    claims: ['Claim 1', 'Claim 2'],
    referenceUrls: ['https://arxiv.org/abs/2601.00001', 'http://127.0.0.1/bad'],
  });
  assert.equal(verify.ok, true);
  if (verify.ok) {
    assert.deepEqual(verify.args.referenceUrls, ['https://arxiv.org/abs/2601.00001']);
    assert.equal(verify.args.rejectedUrls.length, 1);
  }

  const watchTopic = normalizeWatchDeltaArgs(
    { target: 'MCP spec 2026', sinceIso: '2026-12-10T00:00:00Z' },
    { nowMs: Date.parse('2026-12-17T00:00:00Z') }
  );
  assert.equal(watchTopic.ok, true);
  if (watchTopic.ok) {
    assert.equal(watchTopic.args.isUrl, false);
    assert.equal(watchTopic.args.recencyDays, 7);
  }

  assert.equal(normalizeWatchDeltaArgs({ target: 'http://127.0.0.1:9000/feed' }).ok, false);
});

test('web-search-mcp: Gemini grounding & SERP normalizers extract [W#] hits, filter domains, and format outputs', () => {
  const prompt = buildGroundedSearchPrompt({
    query: 'MCP 2026 release',
    recencyDays: 14,
    mode: 'deep',
    domains: ['modelcontextprotocol.io'],
    todayIso: '2026-12-17',
  });
  assert.match(prompt, /2026-12-17/);
  assert.match(prompt, /modelcontextprotocol\.io/);
  assert.match(prompt, /deep synthesis/i);

  const geminiOut = extractGeminiInteractionSearchResult({
    outputs: [
      { type: 'google_search_call', arguments: { queries: ['MCP spec 2026'] } },
      {
        type: 'google_search_result',
        result: [
          { title: 'MCP Spec 2026', url: 'https://modelcontextprotocol.io/specification', snippet: 'Protocol details' },
          { title: 'Blog Post', url: 'https://otherblog.example.com/post', snippet: 'Community recap' },
        ],
      },
      {
        type: 'text',
        text: 'The 2026-07-28 MCP spec introduces tasks.',
        annotations: [
          {
            type: 'url_citation',
            url: 'https://modelcontextprotocol.io/specification',
            title: 'MCP Spec 2026',
            start_index: 0,
            end_index: 32,
          },
        ],
      },
    ],
  });
  assert.equal(geminiOut.searchQueries[0], 'MCP spec 2026');
  assert.equal(geminiOut.hits.length, 2);
  assert.equal(geminiOut.hits[0].citeKey, 'W1');
  assert.equal(geminiOut.hits[1].citeKey, 'W2');

  const filtered = filterHitsByDomains(geminiOut.hits, ['modelcontextprotocol.io']);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].citeKey, 'W1');

  const tavily = normalizeSerpSearchHits('tavily', {
    answer: 'Tavily summary',
    results: [
      { title: 'Docs', url: 'https://docs.example.org/a', content: 'Snippet A', score: 0.92 },
    ],
  });
  assert.equal(tavily.answerSummary, 'Tavily summary');
  assert.equal(tavily.hits[0].provider, 'tavily');
  assert.equal(tavily.hits[0].citeKey, 'W1');

  const brave = normalizeSerpSearchHits('brave', {
    web: {
      results: [
        { title: 'Brave Result', url: 'https://brave.example.org/b', description: 'Brave snippet', page_age: '2026-12-16' },
      ],
    },
  });
  assert.equal(brave.hits[0].provider, 'brave');
  assert.equal(brave.hits[0].publishedAt, '2026-12-16');

  const deduped = assignWebCiteKeys([
    { url: 'https://a.org', title: 'A' },
    { url: 'https://a.org', title: 'Dup' },
    { url: 'https://b.org', title: 'B' },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[1].citeKey, 'W2');

  const fp = computeContentFingerprint('hello');
  assert.equal(fp, computeContentFingerprint('hello'));
  assert.notEqual(fp, computeContentFingerprint('world'));

  const sFmt = formatRealtimeSearchMcpResult({
    query: 'q',
    mode: 'balanced',
    backend: 'gemini_grounding',
    answerSummary: 'Summary here',
    hits: geminiOut.hits,
  });
  assert.match(sFmt.content[0].text, /\[W1\]/);

  const pFmt = formatPassageMcpResult({ url: 'https://a.org', title: 'A', passageText: 'Body text', viaShadowApi: true });
  assert.match(pFmt.content[0].text, /Shadow API/);

  const vFmt = formatVerifyClaimsMcpResult({
    backend: 'gemini_grounding',
    verdicts: [{ claim: 'X', verdict: 'supported', confidence: 0.9, rationale: 'Matches W1', citeKeys: ['W1'] }],
    hits: filtered,
  });
  assert.match(vFmt.content[0].text, /SUPPORTED/);

  const wFmt = formatWatchDeltaMcpResult({
    target: 'https://a.org',
    isUrl: true,
    backend: 'direct_fetch',
    summary: 'Updated notes',
    fingerprint: fp,
    hits: filtered,
  });
  assert.match(wFmt.content[0].text, /Snapshot Fingerprint/);
});
