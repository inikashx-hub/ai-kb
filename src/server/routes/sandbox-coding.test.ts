import test from 'node:test';
import assert from 'node:assert/strict';

import { registerSandboxCodingRoutes } from './sandbox-coding.js';

function createMockApp() {
  const routes = new Map<string, (req: any, res: any) => Promise<any>>();
  const app: any = {
    get: (p: string, handler: any) => routes.set(`GET ${p}`, handler),
    post: (p: string, handler: any) => routes.set(`POST ${p}`, handler),
    put: (p: string, handler: any) => routes.set(`PUT ${p}`, handler),
    delete: (p: string, handler: any) => routes.set(`DELETE ${p}`, handler),
  };
  return { app, routes };
}

function makeRes() {
  const out: { statusCode: number; body: any; headers: Record<string, string> } = {
    statusCode: 200,
    body: null,
    headers: {},
  };
  const res: any = {
    setHeader: (k: string, v: string) => {
      out.headers[k] = v;
    },
    status: (code: number) => {
      out.statusCode = code;
      return res;
    },
    json: (payload: any) => {
      out.body = payload;
      return out;
    },
    send: (payload: any) => {
      out.body = payload;
      return out;
    },
  };
  return { res, out };
}

test('sandbox-coding routes forward full localize, verify, ultracode, assay, and stratum memory parameters', async () => {
  const { app, routes } = createMockApp();
  const calls: Record<string, any> = {};
  let serverTainted = false;

  const ctx: any = {
    authorizeExpressSandboxTenantRequest: async () => ({
      ok: true,
      workspaceId: 'ws_route',
      userId: 'user_1',
    }),
    verifyExpressSameOrigin: () => ({ ok: true }),
    serverSandbox: {
      getWorkspaceTaintStatus: () => ({
        workspaceTainted: serverTainted,
        reasons: serverTainted ? ['untrusted_web'] : [],
      }),
    },
    codingManager: {
      localizeSessionFiles: (args: any) => {
        calls.localize = args;
        return { ok: true, mode: args.mode, results: [], nodes: [] };
      },
      verifyPatch: async (args: any) => {
        calls.verify = args;
        return { ok: true, verified: true, verdict: 'verified', score: 100 };
      },
      runUltracodeScaling: async (args: any) => {
        calls.ultracode = args;
        return { ok: true, winner: { candidateId: 'c1' } };
      },
      getAssayEvidence: (args: any) => {
        calls.assay = args;
        return { ok: true, records: [], allRequiredFreshPassed: true };
      },
      recordSubtaskEpisode: (args: any) => {
        calls.episode = args;
        return args.tainted ? { ok: false, status: 403, blocked: true } : { ok: true, added: true };
      },
      distillCommitsToMemory: (args: any) => {
        calls.distill = args;
        return { ok: true, addedCount: 1 };
      },
      getAcePlaybook: (args: any) => {
        calls.getPlaybook = args;
        return { ok: true, totalBullets: 1, activeBullets: 1, selected: [] };
      },
      applyPlaybookDeltas: (args: any) => {
        calls.applyPlaybook = args;
        return { ok: true, addedIds: ['pb_1'] };
      },
    },
  };

  registerSandboxCodingRoutes(app, ctx);

  // 1. GET /api/coding/sessions/:id/localize forwards mode, graph options, and expectedEpoch
  {
    const { res, out } = makeRes();
    await routes.get('GET /api/coding/sessions/:id/localize')!(
      {
        params: { id: 'sess_1' },
        query: {
          workspaceId: 'ws_route',
          mode: 'expand_call_graph',
          seedEntities: 'fnA,fnB',
          hops: '3',
          direction: 'outgoing',
          edgeKinds: 'calls,imports',
          kinds: 'function,method',
          maxNodes: '40',
          pprAlpha: '0.35',
          includeEntities: 'false',
          topK: '9',
          maxFiles: '180',
          expectedEpoch: '4',
        },
      },
      res
    );
    assert.equal(out.statusCode, 200);
    assert.equal(calls.localize.mode, 'expand_call_graph');
    assert.deepEqual(calls.localize.seedEntities, ['fnA', 'fnB']);
    assert.equal(calls.localize.hops, 3);
    assert.equal(calls.localize.direction, 'outgoing');
    assert.deepEqual(calls.localize.edgeKinds, ['calls', 'imports']);
    assert.deepEqual(calls.localize.kinds, ['function', 'method']);
    assert.equal(calls.localize.maxNodes, 40);
    assert.equal(calls.localize.pprAlpha, 0.35);
    assert.equal(calls.localize.includeEntities, false);
    assert.equal(calls.localize.topK, 9);
    assert.equal(calls.localize.maxFiles, 180);
    assert.equal(calls.localize.expectedEpoch, 4);
  }

  // 2. POST /api/coding/sessions/:id/verify forwards repro + mutation options
  {
    const { res, out } = makeRes();
    await routes.get('POST /api/coding/sessions/:id/verify')!(
      {
        params: { id: 'sess_1' },
        body: {
          workspaceId: 'ws_route',
          originalRequest: 'fix bug',
          runTests: true,
          reproTestCommand: 'node --test repro.test.mjs',
          runMutationCheck: true,
          maxMutants: 8,
          minMutationKillScore: 0.75,
          strictMutationGate: true,
          mutantTimeoutMs: 5000,
        },
      },
      res
    );
    assert.equal(out.statusCode, 200);
    assert.equal(calls.verify.reproTestCommand, 'node --test repro.test.mjs');
    assert.equal(calls.verify.runMutationCheck, true);
    assert.equal(calls.verify.maxMutants, 8);
    assert.equal(calls.verify.minMutationKillScore, 0.75);
    assert.equal(calls.verify.strictMutationGate, true);
    assert.equal(calls.verify.mutantTimeoutMs, 5000);
  }

  // 3. POST /api/coding/sessions/:id/ultracode forwards enableReplayBranching & enableEliteMerge toggles
  {
    const { res, out } = makeRes();
    await routes.get('POST /api/coding/sessions/:id/ultracode')!(
      {
        params: { id: 'sess_1' },
        body: {
          workspaceId: 'ws_route',
          enableReplayBranching: false,
          enableEliteMerge: false,
        },
      },
      res
    );
    assert.equal(out.statusCode, 200);
    assert.equal(calls.ultracode.enableReplayBranching, false);
    assert.equal(calls.ultracode.enableEliteMerge, false);
  }

  // 4. GET /api/coding/sessions/:id/assay + stratum/episodes + stratum/distill + stratum/playbook
  {
    const assayRes = makeRes();
    await routes.get('GET /api/coding/sessions/:id/assay')!(
      { params: { id: 'sess_1' }, query: { workspaceId: 'ws_route', requiredKinds: 'diagnostics,tests' } },
      assayRes.res
    );
    assert.equal(assayRes.out.statusCode, 200);
    assert.deepEqual(calls.assay.requiredKinds, ['diagnostics', 'tests']);

    const epRes = makeRes();
    await routes.get('POST /api/coding/stratum/episodes')!(
      { body: { workspaceId: 'ws_route', sessionId: 'sess_1', episode: { goal: 'g', lesson: 'l' } } },
      epRes.res
    );
    assert.equal(epRes.out.statusCode, 200);

    const distillRes = makeRes();
    await routes.get('POST /api/coding/stratum/distill')!(
      { body: { workspaceId: 'ws_route', sessionId: 'sess_1', promoteToL1: true, minConfidence: 0.9 } },
      distillRes.res
    );
    assert.equal(distillRes.out.statusCode, 200);
    assert.equal(calls.distill.promoteToL1, true);
    assert.equal(calls.distill.minConfidence, 0.9);

    const pbGet = makeRes();
    await routes.get('GET /api/coding/stratum/playbook')!(
      { query: { workspaceId: 'ws_route', query: 'auth', activeFiles: 'src/a.ts,src/b.ts', maxItems: '5' } },
      pbGet.res
    );
    assert.equal(pbGet.out.statusCode, 200);
    assert.deepEqual(calls.getPlaybook.activeFiles, ['src/a.ts', 'src/b.ts']);

    // Server taint blocks POST /stratum/playbook and marks /stratum/episodes 403
    serverTainted = true;
    const pbPostBlocked = makeRes();
    await routes.get('POST /api/coding/stratum/playbook')!(
      { body: { workspaceId: 'ws_route', deltas: [{ op: 'add', content: 'x' }] } },
      pbPostBlocked.res
    );
    assert.equal(pbPostBlocked.out.statusCode, 403);

    const epBlocked = makeRes();
    await routes.get('POST /api/coding/stratum/episodes')!(
      { body: { workspaceId: 'ws_route', episode: { goal: 'g', lesson: 'l' } } },
      epBlocked.res
    );
    assert.equal(epBlocked.out.statusCode, 403);
    assert.equal(calls.episode.tainted, true);
  }
});
