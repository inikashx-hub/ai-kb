// Health & Auth/Passkey Routes extracted from server-edge.mjs.
import express from 'express';
import {
  SESSION_COOKIE_NAME,
  formatSessionCookieHeader,
  parseCookieHeader,
  randomTokenBase64Url,
  verifyCookieRequestOrigin,
} from '../web/lib/duet-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID } from '../web/lib/tenancy-core.mjs';

export function registerEdgeAuthRoutes({
  activeCoordinator,
  authService,
  consumeAuthChallengeAsync,
  getAllowedOriginsForReq,
  getRequestOriginInfo,
  getWorkspaceContextAsync,
  hasGeminiKeys,
  requireAuth,
  resolvedPgPool,
  router,
  saveAuthChallengeAsync,
  sendSessionCookieResponse,
  tenantObjectStore,
} = {}) {
  if (!router) return;
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: 'express',
      worker: 'ai-kb-local-edge',
      authRequired: true,
      multiTenant: true,
      postgresEnabled: Boolean(resolvedPgPool),
      redisEnabled: Boolean(activeCoordinator?.isRemoteEnabled?.()),
      redisClusterMode: activeCoordinator?.mode || 'memory',
      objectStoreMode: tenantObjectStore?.mode || 'local_fs',
      replicaId: activeCoordinator?.replicaId || '',
      firebaseEnabled: Boolean(authService.firebaseProjectId),
      vaultConfigured: false,
      geminiConfigured: hasGeminiKeys(),
    });
  });

  router.get('/auth/status', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    const requestedWs = String(req.get('x-workspace-id') || '').trim();
    let sess = tok ? await authService.resolveCookieSession(tok, requestedWs) : { ok: false };
    if (!sess.ok && tok && requestedWs) {
      sess = await authService.resolveCookieSession(tok, '');
    }
    const needsBootstrap = await authService.needsInitialBootstrap();
    const passkeyCount = await authService.countAllPasskeys();
    res.json({
      ok: true,
      runtime: 'express',
      multiTenant: true,
      authenticated: Boolean(sess.ok),
      method: sess.ok ? sess.method : '',
      expiresAtMs: sess.ok ? sess.expiresAtMs : 0,
      needsBootstrap,
      passkeyCount,
      firebaseEnabled: Boolean(authService.firebaseProjectId),
      firebaseProjectId: authService.firebaseProjectId || '',
      user: sess.ok ? sess.user : null,
      userId: sess.ok ? sess.userId : '',
      workspaceId: sess.ok ? sess.workspaceId : '',
      role: sess.ok ? sess.role : '',
      activeWorkspace: sess.ok ? sess.activeWorkspace : null,
      workspaces: sess.ok ? sess.workspaces : [],
    });
  });

  router.post('/auth/bootstrap', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.bootstrapInitialOwner({
      passcode: req.body?.passcode,
      email: req.body?.email,
      displayName: req.body?.displayName,
      label: req.body?.label || 'Initial Browser',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    return sendSessionCookieResponse(res, req, out.session, out.status || 201);
  });

  router.post('/auth/login', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.authenticateWithPasscode({
      passcode: req.body?.passcode,
      email: req.body?.email,
      label: req.body?.label || 'Browser Session',
    });
    if (!out.ok) {
      return res.status(out.status || 401).json({
        error: out.error,
        ...(out.needsBootstrap ? { needsBootstrap: true } : {}),
      });
    }
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  });

  router.post('/auth/firebase', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const out = await authService.authenticateWithFirebase({
      idToken: req.body?.idToken || '',
      displayName: req.body?.displayName || '',
      label: req.body?.label || 'Firebase Auth',
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  });

  router.post('/auth/logout', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (tok) await authService.revokeSession(tok);
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader('', { clear: true, isSecure }));
    res.json({ ok: true, authenticated: false });
  });

  router.post('/auth/passkey/login-options', async (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    await saveAuthChallengeAsync({
      challenge,
      kind: 'login',
      expiresAtMs: nowMs + 180_000,
      meta: {},
    });
    const { hostname } = getRequestOriginInfo(req);
    const allowCredentials = await authService.getPasskeyLoginAllowList(req.body?.email || '');
    res.json({
      ok: true,
      challenge,
      rpId: hostname,
      allowCredentials,
      userVerification: 'preferred',
      timeout: 60000,
    });
  });

  router.post('/auth/passkey/login-verify', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body || {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['login']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid passkey challenge.' });
    const { hostname } = getRequestOriginInfo(req);
    const out = await authService.verifyAndLoginPasskey({
      credentialId,
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, 200);
  });

  router.post('/auth/passcode', requireAuth, async (req, res) => {
    const out = await authService.setUserPasscode({
      userId: req.edgeAuth.userId,
      passcode: req.body?.passcode || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json({ ok: true });
  });

  router.get('/auth/passkeys', requireAuth, async (req, res) => {
    const passkeys = await authService.listPasskeysForUser(req.edgeAuth.userId);
    res.json({ ok: true, passkeys });
  });

  router.post('/auth/passkey/register-options', requireAuth, async (req, res) => {
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const userHandle = randomTokenBase64Url(16);
    await saveAuthChallengeAsync({
      challenge,
      kind: 'register',
      expiresAtMs: nowMs + 180_000,
      meta: { userHandle, userId: req.edgeAuth.userId },
    });
    const { hostname } = getRequestOriginInfo(req);
    const existing = await authService.listPasskeysForUser(req.edgeAuth.userId);
    const u = req.edgeAuth.user || {};
    res.json({
      ok: true,
      challenge,
      rp: { id: hostname, name: 'AI KB — Multi-Tenant Workspace' },
      user: {
        id: userHandle,
        name: u.email || `${req.edgeAuth.userId}@ai-kb`,
        displayName: u.displayName || 'Workspace Member',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
      timeout: 60000,
      excludeCredentials: existing.map(c => ({
        id: c.id,
        type: 'public-key',
        ...(Array.isArray(c.transports) && c.transports.length > 0 ? { transports: c.transports } : {}),
      })),
    });
  });

  router.post('/auth/passkey/register-verify', requireAuth, async (req, res) => {
    const body = req.body || {};
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['register']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid registration challenge.' });
    let userHandle = 'owner';
    try { userHandle = JSON.parse(chRow.meta_json || '{}').userHandle || 'owner'; } catch {}
    const { hostname } = getRequestOriginInfo(req);
    const out = await authService.registerPasskeyForUser({
      userId: req.edgeAuth.userId,
      userHandle,
      label: body.label || 'Passkey Device',
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds: [hostname, 'localhost', '127.0.0.1'],
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.status(201).json({ ok: true, passkey: out.passkey });
  });

  router.delete('/auth/passkeys/:id', requireAuth, async (req, res) => {
    const out = await authService.deletePasskeyForUser(req.edgeAuth.userId, String(req.params.id || ''));
    res.json(out);
  });
}
