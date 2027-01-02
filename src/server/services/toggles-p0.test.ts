import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createChatLoopService } from './chat-loop.js';
import type { ChatLoopDeps } from './chat-loop-types.js';
import { registerBrowserTakeoverRoutes } from '../routes/browser-takeover.js';
import type { ServerRuntimeContext } from '../types.js';
import { createBrowserSessionRuntime } from '../../../server-browser.mjs';
import { createExpressSandboxRuntime } from '../../../server-sandbox.mjs';
import { getBuiltInDomainPack, DEFAULT_DOMAIN_PACK_ID } from '../../../web/lib/domain-packs-core.mjs';

function makeStubChatLoopDeps(): ChatLoopDeps {
  const defaultPack = getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  const emptyMcp = {
    listEnabledForRole: () => [],
  };
  const stubEdge = {
    getWorkspaceContext: () => null,
    getQuotaSummary: () => null,
    recordUserActivity: () => {},
    kgStore: null,
    selectPrewarmedEvidence: () => null,
  };
  return {
    getLocalEdge: () => stubEdge,
    getServerJobStore: () => null,
    getServerRunStore: () => null,
    getServerEgressProxy: () => null,
    getServerSandbox: () => null,
    getDockerSandboxAdapter: () => null,
    getBrowserSessionRuntime: () => null,
    getCodingManager: () => null,
    getConnectedBrowserClientWs: () => new Set(),
    getMcpRegistryForWorkspace: () => emptyMcp,
    getMcpRegistryForWorkspaceAsync: async () => emptyMcp,
    getCooldownTrackerForWorkspace: () => null,
    getPilotRouterForWorkspace: () => null,
    getCscrRouterForWorkspace: () => null,
    getThunkPoolForWorkspace: () => null,
    getOrderedKeyEntries: () => [],
    getServerAiClient: async () => null,
    ensureCredentialBrokerStarted: async () => null,
    getCredentialBroker: () => null,
    embedClausesServer: async () => [],
    filterCandidatesServer: async () => ({}),
    resolveActiveDomainPack: () => defaultPack,
    buildTutorSystemPrompt: () => 'System',
    readQuotaTodaySnapshot: () => null,
    resolveExpressRuntimeAdapter: () => null,
    dispatchBrowserClientToolOverWs: async () => ({ ok: false }),
    cacheBrowserPreview: () => {},
    toolApproval: {
      sanitizeExpressInboundToolText: async () => ({ text: '' }),
      resolveExpressCapabilityArtifactText: async () => '',
      quarantineAndExtractExpressToolOutput: async () => ({ text: '' }),
      enrichApprovalWithStructuralPolicy: async (a: unknown) => a,
      checkToolRequiresApproval: async () => ({ requiresApproval: false }),
    },
  };
}

test('TOG-02: parseChatRequestParams treats body.background and body.isBackground identically', () => {
  const { parseChatRequestParams } = createChatLoopService(makeStubChatLoopDeps());

  const fromLegacyField = parseChatRequestParams({
    messages: [{ role: 'user', text: 'Summarize monetary policy updates' }],
    background: true,
    sandboxMode: 'browser_tier0',
  });
  const fromCanonicalField = parseChatRequestParams({
    messages: [{ role: 'user', text: 'Summarize monetary policy updates' }],
    isBackground: true,
    sandboxMode: 'browser_tier0',
  });
  const foreground = parseChatRequestParams({
    messages: [{ role: 'user', text: 'Summarize monetary policy updates' }],
    background: false,
    sandboxMode: 'browser_tier0',
  });

  assert.equal(fromLegacyField.error, undefined);
  assert.equal(fromLegacyField.isBackground, true);
  assert.equal(fromLegacyField.sandboxMode, 'cloud_vm');
  assert.equal(fromLegacyField.maxRounds, fromCanonicalField.maxRounds);

  assert.equal(fromCanonicalField.isBackground, true);
  assert.equal(fromCanonicalField.sandboxMode, 'cloud_vm');

  assert.equal(foreground.isBackground, false);
  assert.equal(foreground.sandboxMode, 'browser_tier0');
  assert.ok(foreground.maxRounds < fromLegacyField.maxRounds);
});

test('TOG-01: browser takeover /privacy route persists privacyMode toggles, enforces same-origin, and protects password inputs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-tog01-'));
  const prevBrowserMode = process.env.AI_KB_BROWSER_MODE;
  process.env.AI_KB_BROWSER_MODE = 'http-fallback';
  const sbx = createExpressSandboxRuntime({
    baseDir: path.join(tmpDir, 'ws'),
    snapshotsDir: path.join(tmpDir, 'snaps'),
  });
  const bsr = createBrowserSessionRuntime({
    sandboxRuntime: sbx,
    profilesRoot: path.join(tmpDir, 'profiles'),
  });

  const app = express();
  app.use(express.json());
  const ctx = {
    browserSessionRuntime: bsr,
    resolveExpressTenantAuth: async () => ({
      ok: true,
      workspaceId: 'default',
      userId: 'user-1',
      role: 'owner',
    }),
    verifyExpressSameOrigin: (req: express.Request) => {
      const origin = String(req.headers.origin || '');
      if (origin && !origin.startsWith('http://127.0.0.1')) {
        return { ok: false, reason: 'cross_origin' };
      }
      return { ok: true };
    },
    authorizeExpressSandboxRequest: () => ({ ok: true, mode: 'session' }),
    cacheBrowserPreview: () => {},
  } as unknown as ServerRuntimeContext;

  registerBrowserTakeoverRoutes(app, ctx);

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const parked = await bsr.openOrParkSession({
      sessionId: 'bsess-tog01',
      workspaceId: 'default',
      url: 'https://portal.example.com/login',
      title: 'Login Portal',
      controller: 'human',
      interactiveElements: [
        { somId: 1, backendNodeId: 11, type: 'text', label: 'Username' },
        { somId: 2, backendNodeId: 12, type: 'password', label: 'Password' },
      ],
    });
    assert.equal(parked?.privacyMode, true);

    const badPayloadResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ privacyMode: 'invalid' }),
    });
    assert.equal(badPayloadResp.status, 400);

    const crossOriginResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
      body: JSON.stringify({ privacyMode: false }),
    });
    assert.equal(crossOriginResp.status, 403);

    const disableResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ privacyMode: false }),
    });
    assert.equal(disableResp.status, 200);
    const disableData = (await disableResp.json()) as {
      ok: boolean;
      privacyMode: boolean;
      session?: { privacyMode?: boolean };
    };
    assert.equal(disableData.ok, true);
    assert.equal(disableData.privacyMode, false);
    assert.equal(disableData.session?.privacyMode, false);

    const getResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01`);
    assert.equal(getResp.status, 200);
    const getData = (await getResp.json()) as { session?: { privacyMode?: boolean } };
    assert.equal(getData.session?.privacyMode, false);

    const nonPwActResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'type',
        somId: 1,
        text: 'candidate_01',
        isPassword: false,
        privacyMode: false,
      }),
    });
    assert.equal(nonPwActResp.status, 200);
    const nonPwAct = (await nonPwActResp.json()) as {
      privacyMode: boolean;
      keystrokesRecorded: boolean;
    };
    assert.equal(nonPwAct.privacyMode, false);
    assert.equal(nonPwAct.keystrokesRecorded, false);
    assert.equal(JSON.stringify(nonPwAct).includes('candidate_01'), false);

    const pwActResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'insert_text',
        somId: 2,
        text: 'SUPER_SECRET_PW_99',
        isPassword: true,
        privacyMode: false,
      }),
    });
    assert.equal(pwActResp.status, 200);
    const pwAct = (await pwActResp.json()) as {
      privacyMode: boolean;
      passwordRedacted: boolean;
      keystrokesRecorded: boolean;
    };
    assert.equal(pwAct.privacyMode, true);
    assert.equal(pwAct.passwordRedacted, true);
    assert.equal(pwAct.keystrokesRecorded, false);
    assert.equal(JSON.stringify(pwAct).includes('SUPER_SECRET_PW_99'), false);

    const enableResp = await fetch(`${baseUrl}/api/browser/takeover/bsess-tog01/privacy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ privacyMode: true }),
    });
    assert.equal(enableResp.status, 200);
    const enableData = (await enableResp.json()) as { privacyMode: boolean };
    assert.equal(enableData.privacyMode, true);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    sbx.dispose();
    if (prevBrowserMode === undefined) delete process.env.AI_KB_BROWSER_MODE;
    else process.env.AI_KB_BROWSER_MODE = prevBrowserMode;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
