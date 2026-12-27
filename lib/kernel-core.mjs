import crypto from 'node:crypto';

export function hashEvidenceEntry(prevHash = '', payload = {}) {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}\n${JSON.stringify(payload)}`)
    .digest('hex');
}

export function createMicroKernel({ workspaceId = 'default' } = {}) {
  const packs = new Map();
  let activePackId = '';
  const bridges = new Map();
  const evidence = [];

  const appendEvidence = (entry = {}) => {
    const prevHash = evidence.length ? evidence[evidence.length - 1].hash : '';
    const record = {
      id: `ev_${crypto.randomBytes(5).toString('hex')}`,
      workspaceId,
      at: new Date().toISOString(),
      ...entry,
      prevHash,
    };
    record.hash = hashEvidenceEntry(prevHash, record);
    evidence.push(record);
    if (evidence.length > 300) evidence.splice(0, evidence.length - 300);
    return record;
  };

  return {
    workspaceId,
    syncPacks(state = {}) {
      packs.clear();
      const list = Array.isArray(state?.packs) ? state.packs : [];
      for (const p of list) {
        if (p?.id) packs.set(String(p.id), p);
      }
      activePackId = String(state?.activePackId || list[0]?.id || activePackId || '');
      return this;
    },
    getPack(id = '') {
      return packs.get(String(id)) || null;
    },
    getActivePack() {
      return packs.get(activePackId) || Array.from(packs.values())[0] || null;
    },
    routeRun({ packId } = {}) {
      const targetId = packId ? String(packId) : activePackId;
      const pack = packs.get(targetId) || this.getActivePack();
      if (!pack) throw new Error(`Pack "${targetId || ''}" not found.`);
      return {
        workspaceId,
        packId: pack.id,
        profile: pack.profile || (pack.id === 'software-engineering' ? 'code' : 'study'),
        activeTools: Array.isArray(pack.tools) ? pack.tools : [],
        createdAt: new Date().toISOString(),
      };
    },
    listCommandsForPack(packId = '') {
      const pack = packs.get(String(packId)) || this.getActivePack();
      if (!pack) return [];
      const base = ['/help', '/tasks', '/compact'];
      if (String(pack.id || '').includes('software') || pack.profile === 'code') {
        return [...base, '/plan', '/localize', '/ship', '/security', '/rewind', '/lsp'];
      }
      return [...base, '/study', '/quiz', '/review'];
    },
    evaluateTool({ packId = '', runId = '', toolName = '', authorRole = 'worker' } = {}) {
      const verdict = { allowed: true, reason: 'Allowed by pack kernel policy.', packId, toolName };
      appendEvidence({ kind: 'tool_eval', runId, packId, toolName, authorRole, allowed: verdict.allowed });
      return verdict;
    },
    getEvidenceLog() {
      return evidence.slice();
    },
    verifyEvidence() {
      let prev = '';
      for (let i = 0; i < evidence.length; i++) {
        const { hash, ...rest } = evidence[i];
        const expected = hashEvidenceEntry(prev, rest);
        if (rest.prevHash !== prev || hash !== expected) {
          return { ok: false, brokenAt: i, total: evidence.length };
        }
        prev = hash;
      }
      return { ok: true, brokenAt: -1, total: evidence.length };
    },
    listBridges() {
      return Array.from(bridges.values());
    },
    grantBridge({ fromPackId = '', toPackId = '', keyPrefix = '', reason = '', grantedBy = 'admin', expiresAt = null } = {}) {
      if (!fromPackId || !toPackId || !keyPrefix) {
        throw new Error('fromPackId, toPackId, and keyPrefix are required.');
      }
      const grant = {
        id: `br_${crypto.randomBytes(5).toString('hex')}`,
        fromPackId: String(fromPackId),
        toPackId: String(toPackId),
        keyPrefix: String(keyPrefix),
        reason: String(reason || '').slice(0, 200),
        grantedBy: String(grantedBy),
        expiresAt: expiresAt ? String(expiresAt) : null,
        createdAt: new Date().toISOString(),
      };
      bridges.set(grant.id, grant);
      appendEvidence({ kind: 'bridge_grant', grantId: grant.id, fromPackId: grant.fromPackId, toPackId: grant.toPackId });
      return grant;
    },
    revokeBridge(id = '') {
      const existed = bridges.delete(String(id));
      if (existed) appendEvidence({ kind: 'bridge_revoke', grantId: String(id) });
      return existed;
    },
    getSummary() {
      return {
        workspaceId,
        activePackId,
        packCount: packs.size,
        bridgeCount: bridges.size,
        evidenceCount: evidence.length,
        evidenceValid: this.verifyEvidence().ok,
      };
    },
  };
}
