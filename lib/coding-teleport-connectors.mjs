/**
 * lib/coding-teleport-connectors.mjs
 *
 * Extracted Teleport / Resume, IDE bridge, and encrypted Code-Pack repo/CI
 * slot connector subsystem for server-coding.mjs.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CODE_PACK_SLOT_IDS,
  buildCodePackBriefSummary,
  buildIdeIntegrationConfig,
  buildTeleportSessionBundle,
  normalizePortableSurface,
  serializePublicConnectorBinding,
  validateRepoConnectorInput,
  validateTeleportSessionBundle,
} from '../web/lib/coding-session-core.mjs';

export function createCodingTeleportAndConnectorsManager({
  resolvedDataDir,
  normalizeWorkspaceId,
  writeJsonAtomicSync,
  loadOrCreateLocalKey,
  getWorkspacePermissionPolicy,
  updatePermissionPolicy,
  requireSession,
  getDiff,
  sessions,
  listSessions,
  resolveCredentialBroker,
}) {
  const teleportSigningKey = loadOrCreateLocalKey('teleportSigningKey', process.env.AIKB_TELEPORT_SECRET || '');

  const signTeleportDigest = (bundle) => {
    const payload = JSON.stringify({
      digest: bundle.digest,
      expiresAt: bundle.expiresAt,
      workspaceId: bundle.workspaceId,
      sessionId: bundle.sessionId,
      permissionMode: bundle.permissionMode,
      allowRules: bundle.allowRules || [],
      askRules: bundle.askRules || [],
      denyRules: bundle.denyRules || [],
    });
    return crypto.createHmac('sha256', teleportSigningKey).update(payload).digest('hex');
  };

  const verifyTeleportSignature = (bundle) => {
    const provided = String(bundle?.serverSignature || '').trim();
    if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
    const expected = signTeleportDigest(bundle);
    try {
      return crypto.timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'));
    } catch (err) {
      console.warn('[coding-teleport-connectors] verifyTeleportSignature failed:', String(err?.message || err));
      return false;
    }
  };

  const teleportBundles = new Map();
  const teleportFilePath = path.resolve(resolvedDataDir, 'teleport-bundles.json');
  try {
    if (fs.existsSync(teleportFilePath)) {
      const saved = JSON.parse(fs.readFileSync(teleportFilePath, 'utf8'));
      if (Array.isArray(saved)) {
        for (const item of saved.slice(-40)) {
          if (item?.bundleId && item?.handoffCode) teleportBundles.set(item.bundleId, item);
        }
      }
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn('[coding-teleport-connectors] Failed to load teleport bundles:', String(err?.message || err));
    }
  }

  const persistTeleportBundles = () => {
    try {
      const list = Array.from(teleportBundles.values()).slice(-40);
      writeJsonAtomicSync(teleportFilePath, list, 0o600);
    } catch (err) {
      console.warn('[coding-teleport-connectors] persistTeleportBundles failed:', String(err?.message || err));
    }
  };

  const createTeleportBundle = async ({
    workspaceId = 'default',
    sessionId = '',
    sourceSurface = 'web',
    targetSurface = 'cli',
    threadId = 'thread-coordinator',
    threadTitle = 'Coordinator',
    recentTurns = [],
  } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    let sessionMeta = {
      sessionId: String(sessionId || '').trim(),
      title: 'Workspace Session',
      branch: 'main',
      baseRef: 'HEAD',
    };
    let modifiedFiles = [];
    let diffSummary = { totalFiles: 0, totalAdditions: 0, totalDeletions: 0 };
    const diagnosticsSummary = { errorCount: 0, warningCount: 0 };

    if (sessionId) {
      const chk = requireSession(ws, sessionId);
      if (chk.ok) {
        sessionMeta = {
          sessionId: chk.session.sessionId,
          title: chk.session.title || 'Coding Session',
          branch: chk.session.branch || 'main',
          baseRef: chk.session.baseRef || 'HEAD',
        };
        const diffRes = await getDiff({ workspaceId: ws, sessionId: chk.session.sessionId }).catch(() => null);
        if (diffRes?.ok) {
          modifiedFiles = (Array.isArray(diffRes.files) ? diffRes.files : []).map(f => f.path).filter(Boolean);
          diffSummary = {
            totalFiles: Number(diffRes.totalFiles || modifiedFiles.length || 0),
            totalAdditions: Number(diffRes.totalAdditions || 0),
            totalDeletions: Number(diffRes.totalDeletions || 0),
          };
        }
      }
    }

    const bundleId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const handoffCode = `AIKB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const bundle = buildTeleportSessionBundle({
      bundleId,
      handoffCode,
      sourceSurface: normalizePortableSurface(sourceSurface),
      targetSurface: normalizePortableSurface(targetSurface),
      workspaceId: ws,
      sessionId: sessionMeta.sessionId,
      title: sessionMeta.title,
      branch: sessionMeta.branch,
      baseRef: sessionMeta.baseRef,
      permissionMode: policy.mode,
      allowRules: policy.allowRules,
      askRules: policy.askRules,
      denyRules: policy.denyRules,
      threadId,
      threadTitle,
      recentTurns,
      modifiedFiles,
      diffSummary,
      diagnosticsSummary,
    });
    bundle.serverSignature = signTeleportDigest(bundle);
    teleportBundles.set(bundle.bundleId, bundle);
    while (teleportBundles.size > 40) {
      const oldest = teleportBundles.keys().next().value;
      if (oldest) teleportBundles.delete(oldest);
      else break;
    }
    persistTeleportBundles();
    return {
      ok: true,
      bundle,
      cliResumeCommand: `node bin/aikb-cli.mjs resume ${bundle.handoffCode}`,
    };
  };

  const listTeleportBundles = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const items = Array.from(teleportBundles.values())
      .filter(b => b.workspaceId === ws)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 20);
    return { ok: true, workspaceId: ws, bundles: items };
  };

  const resumeTeleportBundle = ({ workspaceId = 'default', codeOrId = '', bundleJson = '' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let candidate = null;
    if (bundleJson) {
      const checked = validateTeleportSessionBundle(bundleJson);
      if (!checked.ok) return { ok: false, status: 400, error: checked.error };
      candidate = checked.bundle;
      if (candidate.workspaceId && candidate.workspaceId !== ws) {
        return { ok: false, status: 403, error: 'Teleport bundle belongs to another workspace.' };
      }
      if (!verifyTeleportSignature(candidate)) {
        return { ok: false, status: 400, error: 'Teleport bundle server signature verification failed.' };
      }
      teleportBundles.set(candidate.bundleId, candidate);
      persistTeleportBundles();
    } else {
      const needle = String(codeOrId || '').trim().toUpperCase();
      if (!needle) return { ok: false, status: 400, error: 'Provide a handoff code, bundleId, or bundle JSON.' };
      for (const b of teleportBundles.values()) {
        if (b.workspaceId !== ws) continue;
        if (String(b.handoffCode || '').toUpperCase() === needle || String(b.bundleId || '').toUpperCase() === needle) {
          candidate = b;
          break;
        }
      }
      if (!candidate) {
        return { ok: false, status: 404, error: `No teleport bundle found matching "${codeOrId}".` };
      }
      const checked = validateTeleportSessionBundle(candidate);
      if (!checked.ok) return { ok: false, status: 400, error: checked.error };
      candidate = checked.bundle;
      if (candidate.serverSignature && !verifyTeleportSignature(candidate)) {
        return { ok: false, status: 400, error: 'Teleport bundle server signature verification failed.' };
      }
    }

    if (candidate.permissionMode || Array.isArray(candidate.allowRules) || Array.isArray(candidate.denyRules)) {
      const sigOk = verifyTeleportSignature(candidate);
      const currentPol = getWorkspacePermissionPolicy(ws);
      const mergedDeny = Array.from(new Set([...(currentPol.denyRules || []), ...(candidate.denyRules || [])]));
      updatePermissionPolicy({
        workspaceId: ws,
        patch: {
          ...(candidate.permissionMode ? { mode: candidate.permissionMode } : {}),
          ...(sigOk && Array.isArray(candidate.allowRules) ? { allowRules: candidate.allowRules } : {}),
          ...(sigOk && Array.isArray(candidate.askRules) ? { askRules: candidate.askRules } : {}),
          denyRules: mergedDeny,
        },
      });
    }

    const activeSessionExists = candidate.sessionId ? sessions.has(candidate.sessionId) : false;
    return {
      ok: true,
      workspaceId: ws,
      bundle: candidate,
      activeSessionExists,
      policy: getWorkspacePermissionPolicy(ws),
    };
  };

  const getIdeConfig = ({ ide = 'vscode', origin = 'http://localhost:3000' } = {}) => {
    const cleanIde = String(ide || 'vscode').trim().toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
    return {
      ok: true,
      ...buildIdeIntegrationConfig(cleanIde, origin),
    };
  };

  const connectorSealKey = loadOrCreateLocalKey(
    'connectorSealKey',
    process.env.AIKB_CONNECTOR_KEY || process.env.AIKB_VAULT_SEAL_SECRET || ''
  );

  const sealConnectorToken = (plain = '') => {
    const val = String(plain || '');
    if (!val) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', connectorSealKey, iv);
    const enc = Buffer.concat([cipher.update(val, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
  };

  const unsealConnectorToken = (stored = '') => {
    const val = String(stored || '');
    if (!val) return '';
    if (!val.startsWith('enc:v1:')) return val;
    const parts = val.split(':');
    if (parts.length !== 5) return '';
    try {
      const iv = Buffer.from(parts[2], 'hex');
      const tag = Buffer.from(parts[3], 'hex');
      const enc = Buffer.from(parts[4], 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', connectorSealKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch (err) {
      console.warn('[coding-teleport-connectors] unsealConnectorToken failed:', String(err?.message || err));
      return '';
    }
  };

  const codeConnectorsFilePath = path.resolve(resolvedDataDir, 'code-connectors.json');
  const readCodeConnectorsStore = () => {
    try {
      if (!fs.existsSync(codeConnectorsFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(codeConnectorsFilePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn('[coding-teleport-connectors] readCodeConnectorsStore failed:', String(err?.message || err));
      }
      return {};
    }
  };

  const writeCodeConnectorsStore = (store) => {
    try {
      writeJsonAtomicSync(codeConnectorsFilePath, store, 0o600);
    } catch (err) {
      console.warn('[coding-teleport-connectors] writeCodeConnectorsStore failed:', String(err?.message || err));
    }
  };

  const collectKnownConnectorSecrets = (workspaceId = 'default') => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const secrets = [];
    try {
      const store = readCodeConnectorsStore();
      const wsMap = store[ws] && typeof store[ws] === 'object' ? store[ws] : {};
      for (const entry of Object.values(wsMap)) {
        const plain = unsealConnectorToken(entry?.token || '');
        if (plain && plain.length >= 6) secrets.push(plain);
      }
    } catch (err) {
      console.warn('[coding-teleport-connectors] connector secret collection/unseal failed:', String(err?.message || err));
    }
    for (const [k, v] of Object.entries(process.env)) {
      if (v && /(?:TOKEN|API_KEY|SECRET|PASSWORD)/i.test(k) && String(v).length >= 10) {
        secrets.push(String(v));
      }
    }
    return secrets;
  };

  const getCodeSlotConnectors = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const store = readCodeConnectorsStore();
    const wsMap = store[ws] && typeof store[ws] === 'object' ? store[ws] : {};
    const slotIds = Array.from(new Set([...CODE_PACK_SLOT_IDS, ...Object.keys(wsMap)]));
    const connectors = slotIds.map(slotId => {
      const saved = wsMap[slotId] && typeof wsMap[slotId] === 'object' ? wsMap[slotId] : { slotId };
      return serializePublicConnectorBinding({
        ...saved,
        slotId,
        token: unsealConnectorToken(saved.token || ''),
      });
    });
    return { ok: true, workspaceId: ws, connectors };
  };

  const upsertCodeSlotConnector = async ({ workspaceId = 'default', slotId = '', input = {} } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const check = validateRepoConnectorInput(slotId, input);
    if (!check.ok || !check.normalized) {
      return { ok: false, status: 400, error: check.errors.join(' ') || 'Invalid connector config.', errors: check.errors };
    }
    const store = readCodeConnectorsStore();
    const wsMap = store[ws] && typeof store[ws] === 'object' ? { ...store[ws] } : {};
    const prev = wsMap[check.normalized.slotId] || {};
    const prevPlainToken = unsealConnectorToken(prev.token || '');
    const nextPlainToken = check.normalized.clearToken
      ? ''
      : check.normalized.token !== undefined
        ? check.normalized.token
        : prevPlainToken;

    let brokerHandle = '';
    let brokered = false;
    if (nextPlainToken) {
      try {
        const broker = await resolveCredentialBroker();
        if (broker) {
          const synced = await broker.rpc('coding.syncConnectorToken', {
            workspaceId: ws,
            slotId: check.normalized.slotId,
            provider: check.normalized.provider,
            token: nextPlainToken,
          });
          if (synced?.ok && synced.handle) {
            brokerHandle = String(synced.handle);
            brokered = true;
          }
        }
      } catch (err) {
        console.warn('[coding-teleport-connectors] credential broker sync failed:', String(err?.message || err));
      }
    }

    const record = {
      slotId: check.normalized.slotId,
      provider: check.normalized.provider,
      label: check.normalized.label,
      repoSlug: check.normalized.repoSlug,
      targetBranch: check.normalized.targetBranch,
      apiBaseUrl: check.normalized.apiBaseUrl,
      ciWorkflow: check.normalized.ciWorkflow,
      projectKey: check.normalized.projectKey,
      enabled: check.normalized.enabled,
      token: sealConnectorToken(nextPlainToken),
      brokerHandle,
      brokered,
      updatedAt: new Date().toISOString(),
    };
    wsMap[record.slotId] = record;
    store[ws] = wsMap;
    writeCodeConnectorsStore(store);
    return {
      ok: true,
      workspaceId: ws,
      connector: serializePublicConnectorBinding({ ...record, token: nextPlainToken }),
      connectors: getCodeSlotConnectors({ workspaceId: ws }).connectors,
    };
  };

  const deleteCodeSlotConnector = ({ workspaceId = 'default', slotId = '' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const cleanSlot = String(slotId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanSlot)) {
      return { ok: false, status: 400, error: 'Invalid slot identifier.' };
    }
    const store = readCodeConnectorsStore();
    if (store[ws] && typeof store[ws] === 'object' && store[ws][cleanSlot]) {
      delete store[ws][cleanSlot];
      writeCodeConnectorsStore(store);
    }
    return {
      ok: true,
      workspaceId: ws,
      deletedSlot: cleanSlot,
      connectors: getCodeSlotConnectors({ workspaceId: ws }).connectors,
    };
  };

  const getCodePackBrief = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const wsSessions = listSessions(ws);
    const { connectors } = getCodeSlotConnectors({ workspaceId: ws });
    let openPrCount = 0;
    const sessionSummaries = wsSessions.slice(0, 6).map(s => {
      const full = sessions.get(s.sessionId);
      const modifiedFiles = full?.modifiedFiles ? full.modifiedFiles.size : Number(s.modifiedCount || 0);
      const lastDiag = full?.lastDiagnostics || null;
      const errCount = Number(lastDiag?.errorCount || 0);
      const warnCount = Number(lastDiag?.warningCount || 0);
      if (full?.pullRequestUrl) openPrCount += 1;
      return {
        sessionId: s.sessionId,
        title: s.title || s.sessionId,
        branch: s.branch || 'main',
        modifiedCount: modifiedFiles,
        worktreeEpoch: Math.max(0, Number(full?.worktreeEpoch ?? s.worktreeEpoch) || 0),
        errorCount: errCount,
        warningCount: warnCount,
      };
    });
    const brief = buildCodePackBriefSummary({
      sessions: sessionSummaries,
      connectors,
      openPrCount,
      activeBranch: sessionSummaries[0]?.branch || '',
    });
    return {
      ok: true,
      workspaceId: ws,
      brief,
      connectors,
    };
  };

  return {
    createTeleportBundle,
    listTeleportBundles,
    resumeTeleportBundle,
    getIdeConfig,
    collectKnownConnectorSecrets,
    getCodeSlotConnectors,
    upsertCodeSlotConnector,
    deleteCodeSlotConnector,
    getCodePackBrief,
  };
}
