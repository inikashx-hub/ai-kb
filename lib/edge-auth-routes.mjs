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
import { logSwallowed } from './error-log.mjs';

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

  const asyncRoute = (label, handler) => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(err => {
      console.error(`[edge-auth] ${label} failed:`, err?.stack || err?.message || err);
      if (res.headersSent) return next(err);
      return res.status(500).json({ error: `${label} failed on the server. Please try again.` });
    });
  };

  const getPasskeyRpContext = req => {
    const { hostname, originHostname } = getRequestOriginInfo(req);
    const rpId = originHostname || hostname || 'localhost';
    const expectedRpIds = Array.from(new Set([rpId, hostname, originHostname, 'localhost', '127.0.0.1'].filter(Boolean)));
    return { rpId, expectedRpIds };
  };

  const parseChallengeMeta = chRow => {
    try {
      return JSON.parse(String(chRow?.meta_json || '{}'));
    } catch (_err) {
      logSwallowed('edge-auth-routes:parseChallengeMeta', _err);
      return {};
    }
  };

  router.get('/auth/status', asyncRoute('Auth status check', async (req, res) => {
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
  }));

  router.post('/auth/bootstrap', asyncRoute('Passcode bootstrap', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.bootstrapInitialOwner({
      passcode: body.passcode,
      email: body.email,
      displayName: body.displayName,
      label: body.label || 'Initial Browser',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    return sendSessionCookieResponse(res, req, out.session, out.status || 201);
  }));

  router.post('/auth/passkey/bootstrap-options', asyncRoute('Fingerprint bootstrap options', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const needs = await authService.needsInitialBootstrap();
    if (!needs) {
      return res.status(409).json({ error: 'Workspace owner is already configured. Please sign in.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const attachment = body.attachment === 'any' ? 'any' : 'platform';
    const requireUserVerification = attachment === 'platform' || body.userVerification === 'required';
    const challenge = randomTokenBase64Url(32);
    const userHandle = randomTokenBase64Url(16);
    const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const cleanName = String(body.displayName || 'Workspace Owner').trim().slice(0, 120) || 'Workspace Owner';

    await saveAuthChallengeAsync({
      challenge,
      kind: 'bootstrap_register',
      expiresAtMs: Date.now() + 180_000,
      meta: {
        userHandle,
        attachment,
        requireUserVerification,
        email: cleanEmail,
        displayName: cleanName,
      },
    });
    const { rpId } = getPasskeyRpContext(req);
    return res.json({
      ok: true,
      challenge,
      rp: { id: rpId, name: 'AI KB — Multi-Tenant Workspace' },
      user: {
        id: userHandle,
        name: cleanEmail || 'owner@ai-kb',
        displayName: cleanName,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        ...(attachment === 'platform' ? { authenticatorAttachment: 'platform' } : {}),
        residentKey: 'preferred',
        userVerification: requireUserVerification ? 'required' : 'preferred',
      },
      timeout: 60000,
      excludeCredentials: [],
    });
  }));

  router.post('/auth/passkey/bootstrap-verify', asyncRoute('Fingerprint bootstrap verification', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['bootstrap_register']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid fingerprint setup challenge.' });
    const meta = parseChallengeMeta(chRow);
    const attachment = meta.attachment === 'any' ? 'any' : 'platform';
    const requireUserVerification = Boolean(meta.requireUserVerification || attachment === 'platform');
    const { expectedRpIds } = getPasskeyRpContext(req);
    const out = await authService.bootstrapInitialOwnerWithPasskey({
      userHandle: meta.userHandle || 'owner',
      email: body.email || meta.email || '',
      displayName: body.displayName || meta.displayName || '',
      label: body.label || (attachment === 'platform' ? 'This Device Fingerprint' : 'Security Passkey'),
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds,
      attachment,
      requireUserVerification,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    return sendSessionCookieResponse(res, req, out.session, out.status || 201, { passkey: out.passkey });
  }));

  router.post('/auth/login', asyncRoute('Passcode sign-in', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.authenticateWithPasscode({
      passcode: body.passcode,
      email: body.email,
      label: body.label || 'Browser Session',
    });
    if (!out.ok) {
      return res.status(out.status || 401).json({
        error: out.error,
        ...(out.needsBootstrap ? { needsBootstrap: true } : {}),
      });
    }
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  }));

  router.post('/auth/firebase', asyncRoute('Firebase sign-in', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.authenticateWithFirebase({
      idToken: body.idToken || '',
      displayName: body.displayName || '',
      label: body.label || 'Firebase Auth',
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, out.status || 200);
  }));

  router.post('/auth/logout', asyncRoute('Sign out', async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie || '');
    const tok = cookies[SESSION_COOKIE_NAME] || '';
    if (tok) await authService.revokeSession(tok);
    const { isSecure } = getRequestOriginInfo(req);
    res.setHeader('Set-Cookie', formatSessionCookieHeader('', { clear: true, isSecure }));
    res.json({ ok: true, authenticated: false });
  }));

  router.post('/auth/passkey/login-options', asyncRoute('Passkey login options', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const requestedUv = body.userVerification === 'required' ? 'required' : 'preferred';
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    await saveAuthChallengeAsync({
      challenge,
      kind: 'login',
      expiresAtMs: nowMs + 180_000,
      meta: { requireUserVerification: requestedUv === 'required' },
    });
    const { rpId } = getPasskeyRpContext(req);
    const allowCredentials = await authService.getPasskeyLoginAllowList(body.email || '');
    res.json({
      ok: true,
      challenge,
      rpId,
      allowCredentials,
      userVerification: requestedUv,
      timeout: 60000,
    });
  }));

  router.post('/auth/passkey/login-verify', asyncRoute('Passkey login verification', async (req, res) => {
    const originCheck = verifyCookieRequestOrigin(req.headers, getAllowedOriginsForReq(req));
    if (!originCheck.ok) return res.status(403).json({ error: 'Invalid request origin.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const credentialId = String(body.id || body.rawId || '').trim();
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['login']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid passkey challenge.' });
    const meta = parseChallengeMeta(chRow);
    const { expectedRpIds } = getPasskeyRpContext(req);
    const out = await authService.verifyAndLoginPasskey({
      credentialId,
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds,
      requireUserVerification: Boolean(meta.requireUserVerification),
    });
    if (!out.ok) return res.status(out.status || 401).json({ error: out.error });
    req.wsCtx = await getWorkspaceContextAsync(out.session.activeWorkspace?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID);
    return sendSessionCookieResponse(res, req, out.session, 200);
  }));

  router.post('/auth/passcode', requireAuth, asyncRoute('Passcode update', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = await authService.setUserPasscode({
      userId: req.edgeAuth.userId,
      passcode: body.passcode || '',
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.json({ ok: true });
  }));

  router.get('/auth/passkeys', requireAuth, asyncRoute('Passkey list', async (req, res) => {
    const passkeys = await authService.listPasskeysForUser(req.edgeAuth.userId);
    res.json({ ok: true, passkeys });
  }));

  router.post('/auth/passkey/register-options', requireAuth, asyncRoute('Passkey registration options', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const attachment = body.attachment === 'any' ? 'any' : 'platform';
    const requireUserVerification = attachment === 'platform' || body.userVerification === 'required';
    const challenge = randomTokenBase64Url(32);
    const nowMs = Date.now();
    const userHandle = randomTokenBase64Url(16);
    await saveAuthChallengeAsync({
      challenge,
      kind: 'register',
      expiresAtMs: nowMs + 180_000,
      meta: { userHandle, userId: req.edgeAuth.userId, attachment, requireUserVerification },
    });
    const { rpId } = getPasskeyRpContext(req);
    const existing = await authService.listPasskeysForUser(req.edgeAuth.userId);
    const u = req.edgeAuth.user || {};
    res.json({
      ok: true,
      challenge,
      rp: { id: rpId, name: 'AI KB — Multi-Tenant Workspace' },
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
        ...(attachment === 'platform' ? { authenticatorAttachment: 'platform' } : {}),
        residentKey: 'preferred',
        userVerification: requireUserVerification ? 'required' : 'preferred',
      },
      timeout: 60000,
      excludeCredentials: existing.map(c => ({
        id: c.id,
        type: 'public-key',
        ...(Array.isArray(c.transports) && c.transports.length > 0 ? { transports: c.transports } : {}),
      })),
    });
  }));

  router.post('/auth/passkey/register-verify', requireAuth, asyncRoute('Passkey registration verification', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const challenge = String(body.challenge || '').trim();
    const chRow = await consumeAuthChallengeAsync(challenge, ['register']);
    if (!chRow) return res.status(400).json({ error: 'Expired or invalid registration challenge.' });
    const meta = parseChallengeMeta(chRow);
    const userHandle = meta.userHandle || 'owner';
    const attachment = meta.attachment === 'any' ? 'any' : 'platform';
    const requireUserVerification = Boolean(meta.requireUserVerification || attachment === 'platform');
    const { expectedRpIds } = getPasskeyRpContext(req);
    const out = await authService.registerPasskeyForUser({
      userId: req.edgeAuth.userId,
      userHandle,
      label: body.label || (attachment === 'platform' ? 'This Device Fingerprint' : 'Passkey Device'),
      challenge,
      response: body.response || {},
      expectedOrigins: getAllowedOriginsForReq(req),
      expectedRpIds,
      attachment,
      requireUserVerification,
    });
    if (!out.ok) return res.status(out.status || 400).json({ error: out.error });
    res.status(201).json({ ok: true, passkey: out.passkey });
  }));

  router.delete('/auth/passkeys/:id', requireAuth, asyncRoute('Passkey removal', async (req, res) => {
    const out = await authService.deletePasskeyForUser(req.edgeAuth.userId, String(req.params.id || ''));
    res.json(out);
  }));
}
