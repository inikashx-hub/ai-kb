import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { registerSearchPackRoutes } from './search-pack.js';
import { registerProjectChatRoutes } from './project-chat.js';
import type { ServerRuntimeContext } from '../types.js';

function makeUnitVec(seed = 0): number[] {
  const vec = new Array<number>(256).fill(0);
  vec[seed % 256] = 1;
  return vec;
}

interface StubFilterPayload {
  candidates?: Array<{ id?: string }>;
  [key: string]: unknown;
}

function getPort(srv: http.Server): number {
  const addr = srv.address() as AddressInfo | null;
  if (!addr || typeof addr === 'string') {
    throw new Error('Expected AddressInfo with numeric port');
  }
  return addr.port;
}

function makeStubCtx(opts: {
  keys?: string[];
  onEmbed?: (clauses: string[], embedOpts: Record<string, unknown>) => void;
  onFilter?: (payload: StubFilterPayload) => void;
  onDispatchModel?: (reqOpts: Record<string, unknown>) => void;
}) {
  const keys = opts.keys ?? ['AIzaSyTestKey123'];
  const ctx = {
    resolveExpressTenantAuth: async () => ({ ok: true, workspaceId: 'default', userId: 'u1', role: 'admin' }),
    enforceTenantQuotaForRequest: async () => ({ allowed: true, keys }),
    resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys, hasByok: false, byokKey: '' }),
    getCooldownTrackerForWorkspace: () => ({
      getPreferredKeyIndex: () => 0,
      getSkippedModels: () => [],
      getCooldownPairs: () => [],
      getDisabledKeySet: () => new Set<number>(),
      markSuccess: () => {},
      markKeyDisabled: () => {},
      setPreferredKeyIndex: () => {},
    }),
    getPilotRouterForWorkspace: () => null,
    getCscrRouterForWorkspace: () => null,
    readQuotaTodaySnapshot: () => ({}),
    getOrderedKeyEntries: (k: string[]) => k.map((apiKey, idx) => ({ idx, apiKey })),
    resolveRequestDomainPack: () => ({ name: 'SBI PO Study KB', persona: { coordinatorRoleLabel: 'Coordinator' } }),
    localEdge: null,
    embedClausesServer: async (clauses: string[], embedOpts: Record<string, unknown>) => {
      opts.onEmbed?.(clauses, embedOpts);
      return clauses.map((_, idx) => makeUnitVec(idx));
    },
    filterCandidatesServer: async (payload: StubFilterPayload) => {
      opts.onFilter?.(payload);
      return {
        keep_ids: (payload?.candidates || []).slice(0, 3).map((c) => c.id),
        drop_ids: [],
        reason: 'stub_filter',
        modelUsed: 'gemini-3.5-flash-lite',
        thinkingLevel: 'MINIMAL',
      };
    },
    getServerAiClient: async () => ({
      models: {
        generateContent: async (reqOpts: Record<string, unknown>) => {
          opts.onDispatchModel?.(reqOpts);
          return {
            text: JSON.stringify({
              coordinatorNote: 'Decomposed study tasks.',
              tasks: [
                {
                  title: 'Review Adjectives',
                  prompt: 'Review adjective rules and traps.',
                  topicScope: 'sbi-po/english/adjectives',
                  preferArtifact: false,
                },
              ],
            }),
          };
        },
      },
    }),
  };
  return ctx as unknown as ServerRuntimeContext;
}

test('/api/project/search defaults to hybrid vector search when keys exist and falls back cleanly when disabled or keyless', async (t) => {
  const embedCalls: Array<{ clauses: string[]; opts: Record<string, unknown> }> = [];
  const app = express();
  app.use(express.json());
  registerSearchPackRoutes(
    app,
    makeStubCtx({
      keys: ['AIzaSyTestKey123'],
      onEmbed: (clauses, embedOpts) => embedCalls.push({ clauses, opts: embedOpts }),
    })
  );

  const srv = http.createServer(app);
  srv.keepAliveTimeout = 0;
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  const baseUrl = `http://127.0.0.1:${getPort(srv)}`;

  // 1. Omitting useVectors defaults to hybrid vector search when keys exist
  const hybridResp = await fetch(`${baseUrl}/api/project/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'adjectives comparative rules', topK: 4 }),
  });
  assert.equal(hybridResp.status, 200);
  const hybridJson = (await hybridResp.json()) as { ok?: boolean; usedVectors?: boolean };
  assert.equal(hybridJson.ok, true);
  assert.equal(hybridJson.usedVectors, true);
  assert.ok(embedCalls.length >= 1, 'Expected embedClausesServer to be invoked by default');
  assert.equal(embedCalls[0].opts.workspaceId, 'default');
  assert.ok(embedCalls[0].opts.abortSignal instanceof AbortSignal);

  // 2. Explicit useVectors: false skips embeddings cleanly
  const prevCalls = embedCalls.length;
  const lexResp = await fetch(`${baseUrl}/api/project/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'adjectives comparative rules', useVectors: false, topK: 4 }),
  });
  assert.equal(lexResp.status, 200);
  const lexJson = (await lexResp.json()) as { usedVectors?: boolean };
  assert.equal(lexJson.usedVectors, false);
  assert.equal(embedCalls.length, prevCalls);

  // 3. Keyless workspace degrades to lexical without error
  const keylessApp = express();
  keylessApp.use(express.json());
  registerSearchPackRoutes(keylessApp, makeStubCtx({ keys: [] }));
  const keylessSrv = http.createServer(keylessApp);
  keylessSrv.keepAliveTimeout = 0;
  await new Promise<void>(resolve => keylessSrv.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    keylessSrv.closeAllConnections?.();
    keylessSrv.close();
  });
  const keylessUrl = `http://127.0.0.1:${getPort(keylessSrv)}`;

  const keylessResp = await fetch(`${keylessUrl}/api/project/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'adjectives comparative rules', topK: 4 }),
  });
  assert.equal(keylessResp.status, 200);
  const keylessJson = (await keylessResp.json()) as { ok?: boolean; usedVectors?: boolean };
  assert.equal(keylessJson.ok, true);
  assert.equal(keylessJson.usedVectors, false);
});

test('/api/project/dispatch grounds coordinator planning with hybrid vector search and abort propagation', async (t) => {
  const embedCalls: Array<{ clauses: string[]; opts: Record<string, unknown> }> = [];
  const app = express();
  app.use(express.json());
  registerProjectChatRoutes(
    app,
    makeStubCtx({
      keys: ['AIzaSyTestKey123'],
      onEmbed: (clauses, embedOpts) => embedCalls.push({ clauses, opts: embedOpts }),
    })
  );

  const srv = http.createServer(app);
  srv.keepAliveTimeout = 0;
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
  });
  const baseUrl = `http://127.0.0.1:${getPort(srv)}`;

  const resp = await fetch(`${baseUrl}/api/project/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: 'Drill English adjectives comparative traps and RBI repo rate basics',
      availableTopics: [
        { topic_key: 'sbi-po/english/adjectives', title: 'Adjectives', subject: 'english' },
      ],
    }),
  });
  assert.equal(resp.status, 200);
  const data = (await resp.json()) as {
    coordinatorNote?: string;
    tasks?: unknown[];
    grounding?: { usedVectors?: boolean; hitCount?: number };
  };
  assert.ok(typeof data.coordinatorNote === 'string' && data.coordinatorNote.length > 0);
  assert.ok(Array.isArray(data.tasks) && data.tasks.length > 0);
  assert.equal(data.grounding?.usedVectors, true);
  assert.ok((data.grounding?.hitCount || 0) > 0);
  assert.ok(embedCalls.length >= 1, 'Expected /api/project/dispatch to embed goal query for hybrid grounding');
  assert.ok(embedCalls[0].opts.abortSignal instanceof AbortSignal);

  // Explicit opt-out useVectors: false skips embeddings
  const before = embedCalls.length;
  const optOutResp = await fetch(`${baseUrl}/api/project/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: 'Drill English adjectives',
      useVectors: false,
      availableTopics: [],
    }),
  });
  assert.equal(optOutResp.status, 200);
  const optOutData = (await optOutResp.json()) as { grounding?: { usedVectors?: boolean } };
  assert.equal(optOutData.grounding?.usedVectors, false);
  assert.equal(embedCalls.length, before);
});
