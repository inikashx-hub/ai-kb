import test from 'node:test';
import assert from 'node:assert/strict';
import { executeIptcProgram } from '../dist/server/services/iptc-runner.js';

test('I-PTC batches calls, aggregates compact output, and persists state across turns', async () => {
  const upstreamCalls = [];
  const mcpLookup = new Map([
    ['mcp__crm__get_account', { accessLevel: 'read', connector: { id: 'crm', name: 'CRM', url: 'https://crm.example.com' } }],
  ]);

  const invokeNestedTool = async ({ toolName, args }) => {
    upstreamCalls.push({ toolName, args });
    if (toolName === 'search_kb_hybrid') {
      return {
        ok: true,
        result: {
          ok: true,
          hits: [
            { id: 'acct-1', score: 0.92, region: 'US' },
            { id: 'acct-2', score: 0.41, region: 'EU' },
            { id: 'acct-3', score: 0.88, region: 'US' },
          ],
        },
      };
    }
    if (toolName === 'mcp__crm__get_account') {
      const mrr = args.id === 'acct-1' ? 12000 : 8500;
      return { ok: true, result: { ok: true, id: args.id, mrr, active: true } };
    }
    return { ok: false, error: 'unexpected tool' };
  };

  // Turn 1: Search, filter locally, parallel batch fetch details, save digest into `state`
  const turn1 = await executeIptcProgram({
    code: `
      const res = await callTool('search_kb_hybrid', { query: 'top accounts' });
      const topIds = (res.hits || []).filter(h => h.score > 0.8).map(h => h.id);
      const details = await callBatch(topIds.map(id => ({ name: 'mcp__crm__get_account', args: { id } })));
      state.accounts = details.map(d => ({ id: d.id, mrr: d.mrr }));
      state.totalMrr = state.accounts.reduce((s, a) => s + a.mrr, 0);
      console.log('computed total:', state.totalMrr);
      return { count: state.accounts.length, totalMrr: state.totalMrr };
    `,
    mcpLookup,
    invokeNestedTool,
  });

  assert.equal(turn1.plannerResult.ok, true);
  assert.deepEqual(turn1.plannerResult.result, { count: 2, totalMrr: 20500 });
  assert.match(turn1.plannerResult.stdout, /computed total: 20500/);
  assert.equal(turn1.plannerResult.toolCallsExecuted, 3);
  assert.deepEqual(turn1.normalizedState.accounts, [
    { id: 'acct-1', mrr: 12000 },
    { id: 'acct-3', mrr: 8500 },
  ]);

  // Turn 2: Reuse persistent `state` with zero upstream tool calls
  const callsBeforeTurn2 = upstreamCalls.length;
  const turn2 = await executeIptcProgram({
    code: `
      state.averageMrr = state.totalMrr / state.accounts.length;
      return { averageMrr: state.averageMrr, ids: state.accounts.map(a => a.id) };
    `,
    state: turn1.normalizedState,
    mcpLookup,
    invokeNestedTool,
  });

  assert.equal(turn2.plannerResult.ok, true);
  assert.equal(upstreamCalls.length, callsBeforeTurn2);
  assert.deepEqual(turn2.plannerResult.result, { averageMrr: 10250, ids: ['acct-1', 'acct-3'] });
  assert.equal(turn2.normalizedState.averageMrr, 10250);
});

test('I-PTC supports inline try/catch error self-correction within a single turn', async () => {
  let attempt = 0;
  const out = await executeIptcProgram({
    code: `
      let doc;
      try {
        doc = await callToolStrict('grep_kb_corpus', { query: 'bad[regex' });
      } catch (err) {
        doc = await callTool('search_kb_hybrid', { query: 'clean fallback', recoveredFrom: err.message });
      }
      return { recovered: Boolean(doc.ok), source: doc.source };
    `,
    invokeNestedTool: async ({ toolName, args }) => {
      attempt += 1;
      if (toolName === 'grep_kb_corpus') {
        return { ok: false, error: 'Invalid regex pattern', result: { ok: false, error: 'Invalid regex pattern' } };
      }
      return { ok: true, result: { ok: true, source: args.recoveredFrom } };
    },
  });

  assert.equal(attempt, 2);
  assert.equal(out.plannerResult.ok, true);
  assert.equal(out.plannerResult.result.recovered, true);
  assert.match(out.plannerResult.result.source, /Invalid regex pattern/);
  assert.equal(out.plannerResult.toolCallTrace[0].ok, false);
  assert.equal(out.plannerResult.toolCallTrace[1].ok, true);
});

test('I-PTC blocks nested write/HITL tools, isolates filesystem & env via node --permission, and enforces budgets/timeouts', async () => {
  // 1. Nested write & recursive calls blocked without invoking host handler
  let hostInvoked = false;
  const policyTest = await executeIptcProgram({
    code: `
      const w = await callTool('ws_gmail_send_draft', { draftId: 'd1' });
      const r = await callTool('ptc_exec', { code: 'return 1;' });
      return { wBlocked: Boolean(w.policyBlocked && w.requiresApproval), rBlocked: Boolean(r.policyBlocked) };
    `,
    invokeNestedTool: async () => {
      hostInvoked = true;
      return { ok: true, result: {} };
    },
  });

  assert.equal(hostInvoked, false);
  assert.equal(policyTest.plannerResult.ok, true);
  assert.deepEqual(policyTest.plannerResult.result, { wBlocked: true, rBlocked: true });

  // 2. Worker isolation: dynamic import('node:fs') or env leakage cannot read host files or secrets
  process.env.__IPTC_TEST_SECRET__ = 'top-secret-value';
  try {
    const isoTest = await executeIptcProgram({
      code: `
        let fsErr = '';
        try {
          const fs = await import('node:fs');
          fs.readFileSync('/etc/passwd', 'utf8');
        } catch (err) {
          fsErr = String(err && err.code ? err.code : err.message);
        }
        return {
          fsBlocked: Boolean(fsErr),
          fsErr,
          processHidden: typeof process === 'undefined',
          requireHidden: typeof require === 'undefined',
        };
      `,
      invokeNestedTool: async () => ({ ok: true, result: {} }),
    });
    assert.equal(isoTest.plannerResult.ok, true);
    assert.equal(isoTest.plannerResult.result.fsBlocked, true);
    assert.equal(isoTest.plannerResult.result.processHidden, true);
    assert.equal(isoTest.plannerResult.result.requireHidden, true);
  } finally {
    delete process.env.__IPTC_TEST_SECRET__;
  }

  // 3. Budget enforcement caps nested calls
  let budgetCalls = 0;
  const budgetTest = await executeIptcProgram({
    maxCalls: 3,
    code: `
      const results = [];
      for (let i = 0; i < 5; i++) {
        results.push(await callTool('search_kb_hybrid', { i }));
      }
      return results.map(r => Boolean(r.budgetExceeded));
    `,
    invokeNestedTool: async () => {
      budgetCalls += 1;
      return { ok: true, result: { ok: true } };
    },
  });
  assert.equal(budgetCalls, 3);
  assert.deepEqual(budgetTest.plannerResult.result, [false, false, false, true, true]);

  // 4. Timeout terminates infinite CPU loops cleanly
  const timeoutTest = await executeIptcProgram({
    timeoutMs: 1000,
    code: `while (true) {}`,
    invokeNestedTool: async () => ({ ok: true, result: {} }),
  });
  assert.equal(timeoutTest.plannerResult.ok, false);
  assert.match(timeoutTest.plannerResult.error, /timed out/i);
});

test('I-PTC code.* harness binds read-only code_* tools, auto-applies defaultCodingSessionId, batches reads & symbol traces, and blocks mutating/plan calls', async () => {
  const { PTC_BUILTIN_READ_TOOLS, PTC_CODE_TOOL_BINDINGS, PTC_FORBIDDEN_NESTED_TOOLS } = await import('../web/lib/iptc-core.mjs');

  assert.equal(PTC_CODE_TOOL_BINDINGS.length, 12);
  for (const name of [
    'code_localize',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_diagnostics',
    'code_diff',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
  ]) {
    assert.equal(PTC_BUILTIN_READ_TOOLS.has(name), true, `${name} should be in PTC_BUILTIN_READ_TOOLS`);
  }
  for (const name of ['code_plan', 'code_write_file', 'code_edit_file', 'code_apply_patch', 'code_exec', 'code_git_pr']) {
    assert.equal(PTC_FORBIDDEN_NESTED_TOOLS.has(name), true, `${name} should be forbidden in ptc_exec`);
  }

  const seenCalls = [];
  const out = await executeIptcProgram({
    defaultCodingSessionId: 'sess_abc',
    maxCalls: 20,
    code: `
      const loc = await code.localize('computeTotal', { topK: 4 });
      const files = await code.glob('src/**/*.ts');
      const hits = await code.grep('computeTotal', { includeSnippets: true });
      const single = await code.readFile('src/math.ts', { startLine: 1, endLine: 20 });
      const batch = await code.readFiles(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'], { sessionId: 'sess_override' });
      const diag = await code.diagnostics('src/math.ts');
      const diff = await code.diff();
      const syms = await code.lspSymbols('src/math.ts');
      const trace = await code.traceSymbol('src/math.ts', 1, 17);
      const blockedPlan = await callTool('code_plan', { sessionId: 'sess_abc', summary: 'nope', targetFiles: ['src/math.ts'] });
      const blockedEdit = await callTool('code_edit_file', { sessionId: 'sess_abc', path: 'src/math.ts', newText: 'x' });
      return {
        defaultSid: code.sessionId,
        locOk: loc.ok,
        filesCount: files.files.length,
        hitsCount: hits.totalMatches,
        singlePath: single.path,
        batchCount: batch.length,
        diagOk: diag.ok,
        diffOk: diff.ok,
        symsCount: syms.symbols.length,
        traceOk: trace.ok,
        hasTraceParts: Boolean(trace.hover && trace.definition && trace.references),
        blockedPlan: Boolean(blockedPlan.policyBlocked),
        blockedEdit: Boolean(blockedEdit.policyBlocked && blockedEdit.requiresApproval),
      };
    `,
    invokeNestedTool: async ({ toolName, args }) => {
      seenCalls.push({ toolName, args });
      if (toolName === 'code_localize') return { ok: true, result: { ok: true, results: [{ path: 'src/math.ts' }] } };
      if (toolName === 'code_glob') return { ok: true, result: { ok: true, files: [{ path: 'src/math.ts' }, { path: 'src/main.ts' }] } };
      if (toolName === 'code_grep') return { ok: true, result: { ok: true, totalMatches: 2 } };
      if (toolName === 'code_read_file') return { ok: true, result: { ok: true, path: args.path, sessionId: args.sessionId } };
      if (toolName === 'code_diagnostics') return { ok: true, result: { ok: true, issues: [] } };
      if (toolName === 'code_diff') return { ok: true, result: { ok: true, files: [] } };
      if (toolName === 'code_lsp_symbols') return { ok: true, result: { ok: true, symbols: [{ name: 'computeTotal' }] } };
      if (toolName === 'code_lsp_hover') return { ok: true, result: { ok: true, hover: 'function computeTotal' } };
      if (toolName === 'code_lsp_definition') return { ok: true, result: { ok: true, locations: [{ path: 'src/math.ts', line: 1 }] } };
      if (toolName === 'code_lsp_references') return { ok: true, result: { ok: true, locations: [{ path: 'src/main.ts', line: 2 }] } };
      return { ok: false, error: `unexpected tool ${toolName}` };
    },
  });

  assert.equal(out.plannerResult.ok, true, out.plannerResult.error || '');
  assert.deepEqual(out.plannerResult.result, {
    defaultSid: 'sess_abc',
    locOk: true,
    filesCount: 2,
    hitsCount: 2,
    singlePath: 'src/math.ts',
    batchCount: 7,
    diagOk: true,
    diffOk: true,
    symsCount: 1,
    traceOk: true,
    hasTraceParts: true,
    blockedPlan: true,
    blockedEdit: true,
  });
  const readBatchCalls = seenCalls.filter(c => c.toolName === 'code_read_file' && c.args.path !== 'src/math.ts');
  assert.equal(readBatchCalls.length, 7);
  assert.ok(readBatchCalls.every(c => c.args.sessionId === 'sess_override'));
  assert.equal(seenCalls.find(c => c.toolName === 'code_localize')?.args.sessionId, 'sess_abc');
  assert.equal(seenCalls.find(c => c.toolName === 'code_plan'), undefined);
  assert.equal(seenCalls.find(c => c.toolName === 'code_edit_file'), undefined);

  // Missing sessionId fails fast without consuming any upstream call budget
  let missingCalls = 0;
  const noSid = await executeIptcProgram({
    code: `
      const r = await code.readFile('src/math.ts');
      return { ok: r.ok, err: r.error };
    `,
    invokeNestedTool: async () => {
      missingCalls += 1;
      return { ok: true, result: { ok: true } };
    },
  });
  assert.equal(noSid.plannerResult.ok, true);
  assert.equal(noSid.plannerResult.result.ok, false);
  assert.match(noSid.plannerResult.result.err, /requires a sessionId/i);
  assert.equal(missingCalls, 0);
});
