/**
 * Microkernel pack manifest normalization, tool admission, storage bridges,
 * and hash-chained evidence log.
 */
import { LIBOS_GENESIS_EVIDENCE_HASH, sha256HexSync } from './agent-libos-core.mjs';

export function normalizePackManifest(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const id = String(src.id || '').trim().toLowerCase();
  if (!id) throw new Error('Pack manifest requires a non-empty id.');
  const profile = String(src.profile || 'study').trim().toLowerCase();
  const isCode = profile === 'code' || profile === 'engineering' || id === 'software-engineering' || id === 'code';

  const tools = src.tools && typeof src.tools === 'object' ? src.tools : {};
  const memory = src.memory && typeof src.memory === 'object' ? src.memory : {};
  const caps = src.capabilities && typeof src.capabilities === 'object' ? src.capabilities : {};
  const routing = src.routing && typeof src.routing === 'object' ? src.routing : {};

  return {
    id,
    name: String(src.name || id).trim(),
    shortLabel: String(src.shortLabel || src.name || id).trim(),
    tagline: String(src.tagline || '').trim(),
    profile,
    version: Math.max(1, Number(src.version) || 1),
    isBuiltIn: Boolean(src.isBuiltIn),
    uiEntry: String(src.uiEntry || (isCode ? 'code/index.html' : 'web/index.html')).trim(),
    connectorProviders: Array.isArray(src.connectorProviders)
      ? src.connectorProviders.map(p => String(p || '').trim().toLowerCase()).filter(Boolean)
      : isCode
        ? ['github', 'gitlab', 'linear', 'ci', 'google_workspace']
        : ['google_workspace'],
    slots: Array.isArray(src.slots) ? src.slots.map(s => ({ ...s })) : [],
    capabilities: {
      showStudio: caps.showStudio !== undefined ? Boolean(caps.showStudio) : !isCode,
      showAudioCoach: caps.showAudioCoach !== undefined ? Boolean(caps.showAudioCoach) : !isCode,
      showCardsDueStat: caps.showCardsDueStat !== undefined ? Boolean(caps.showCardsDueStat) : !isCode,
      showCodeWorkbench: caps.showCodeWorkbench !== undefined ? Boolean(caps.showCodeWorkbench) : isCode,
      showCodeSlashTools: caps.showCodeSlashTools !== undefined ? Boolean(caps.showCodeSlashTools) : isCode,
      showRepoConnectors: caps.showRepoConnectors !== undefined ? Boolean(caps.showRepoConnectors) : isCode,
      navPacksLabel: String(caps.navPacksLabel || (isCode ? 'Packs' : 'Packs')),
      navJourneyLabel: String(caps.navJourneyLabel || (isCode ? 'Timeline' : 'Journey')),
      mobileArtifactsLabel: String(caps.mobileArtifactsLabel || (isCode ? 'Files' : 'Artifacts')),
      moreMenuAriaLabel: String(caps.moreMenuAriaLabel || 'More navigation'),
      packKindLabel: String(caps.packKindLabel || (isCode ? 'Code' : 'Study')),
    },
    commands: Array.isArray(src.commands)
      ? src.commands.map(c => ({
          name: String(c?.name || '').trim().toLowerCase(),
          description: String(c?.description || '').trim(),
          scope: String(c?.scope || 'pack').trim(),
        })).filter(c => Boolean(c.name))
      : [],
    tools: {
      allowedTools: Array.isArray(tools.allowedTools)
        ? tools.allowedTools.map(t => String(t || '').trim().toLowerCase()).filter(Boolean)
        : ['kb_search', 'kb_read', 'narrow_run_policy'],
      deniedTools: Array.isArray(tools.deniedTools)
        ? tools.deniedTools.map(t => String(t || '').trim().toLowerCase()).filter(Boolean)
        : [],
      allowExternalNetwork: Boolean(tools.allowExternalNetwork ?? isCode),
      allowProcessExec: Boolean(tools.allowProcessExec ?? isCode),
      requireEndorsementForExec: tools.requireEndorsementForExec !== false,
      onViolation: String(tools.onViolation || (isCode ? 'require_reauth' : 'deny')).trim(),
    },
    memory: {
      namespace: String(memory.namespace || id).trim().toLowerCase(),
      untrustedShareRatio: Number.isFinite(Number(memory.untrustedShareRatio))
        ? Math.max(0.05, Math.min(0.8, Number(memory.untrustedShareRatio)))
        : 0.25,
      maxContextTokens: Math.max(1024, Number(memory.maxContextTokens) || 48_000),
      maxContextBytes: Math.max(4096, Number(memory.maxContextBytes) || 192_000),
      trustedPolicyTokens: Math.max(256, Number(memory.trustedPolicyTokens) || 2_000),
    },
    routing: {
      thinkingLevel: String(routing.thinkingLevel || (isCode ? 'high' : 'medium')).trim().toLowerCase(),
      preferFreeTier: Boolean(routing.preferFreeTier ?? !isCode),
    },
    domainPack: src.domainPack || null,
  };
}

export function createKernel({ initialPacks = [], activePackId = '' } = {}) {
  const packs = new Map();
  const bridges = [];
  const evidenceLog = [];
  let headEvidenceHash = LIBOS_GENESIS_EVIDENCE_HASH;
  let currentActivePackId = null;

  const appendEvidence = entry => {
    const seq = evidenceLog.length + 1;
    const prevHash = headEvidenceHash;
    const payload = {
      seq,
      prevHash,
      ts: new Date().toISOString(),
      ...entry,
    };
    const hash = sha256HexSync(JSON.stringify(payload));
    const record = { ...payload, hash };
    evidenceLog.push(record);
    headEvidenceHash = hash;
    return record;
  };

  function registerPack(rawManifest, { replace = false } = {}) {
    const manifest = normalizePackManifest(rawManifest);
    if (packs.has(manifest.id) && !replace) {
      return packs.get(manifest.id);
    }
    packs.set(manifest.id, manifest);
    if (!currentActivePackId) currentActivePackId = manifest.id;
    return manifest;
  }

  function unregisterPack(packId) {
    const clean = String(packId || '').trim().toLowerCase();
    const deleted = packs.delete(clean);
    if (currentActivePackId === clean) {
      currentActivePackId = packs.keys().next().value ?? null;
    }
    return deleted;
  }

  function getPack(packId) {
    const clean = String(packId || '').trim().toLowerCase();
    return packs.get(clean) || null;
  }

  function listPacks() {
    return Array.from(packs.values());
  }

  function getActivePack() {
    return currentActivePackId ? packs.get(currentActivePackId) || null : null;
  }

  function setActivePack(packId) {
    const clean = String(packId || '').trim().toLowerCase();
    if (!packs.has(clean)) return null;
    currentActivePackId = clean;
    return packs.get(clean);
  }

  function listCommandsForPack(packId) {
    const pack = getPack(packId);
    return pack ? [...pack.commands] : [];
  }

  function listBridges() {
    return [...bridges];
  }

  function grantBridge(grant) {
    if (!grant || typeof grant !== 'object') return null;
    const rec = { ...grant, grantedAt: new Date().toISOString() };
    bridges.push(rec);
    return rec;
  }

  function verifyEvidence() {
    let expectedPrev = LIBOS_GENESIS_EVIDENCE_HASH;
    for (let i = 0; i < evidenceLog.length; i++) {
      const entry = evidenceLog[i];
      if (!entry || entry.prevHash !== expectedPrev) {
        return {
          ok: false,
          valid: false,
          entryCount: evidenceLog.length,
          headEvidenceHash,
          brokenAtSeq: entry?.seq ?? i + 1,
          reason: `Evidence chain broken at seq ${entry?.seq ?? i + 1}.`,
        };
      }
      const { hash, ...rest } = entry;
      const recomputed = sha256HexSync(JSON.stringify(rest));
      if (recomputed !== hash) {
        return {
          ok: false,
          valid: false,
          entryCount: evidenceLog.length,
          headEvidenceHash,
          brokenAtSeq: entry.seq,
          reason: `Evidence hash mismatch at seq ${entry.seq}.`,
        };
      }
      expectedPrev = hash;
    }
    return {
      ok: true,
      valid: true,
      entryCount: evidenceLog.length,
      headEvidenceHash,
      brokenAtSeq: null,
      reason: 'verified',
    };
  }

  async function dispatchTool({
    packId = '',
    runId = 'run',
    toolName = '',
    args = {},
    authorRole = 'worker',
    meta = {},
  } = {}) {
    const pack = getPack(packId) || getActivePack();
    const cleanTool = String(toolName || '').trim().toLowerCase();
    if (!pack) {
      const ev = appendEvidence({ runId, packId, toolName: cleanTool, decision: 'deny', policy: 'pack_missing', authorRole });
      return {
        allowed: false,
        decision: 'deny',
        policy: 'pack_missing',
        reason: `Pack "${packId}" is not registered.`,
        evidenceHash: ev.hash,
        evidenceSeq: ev.seq,
      };
    }

    if (pack.tools.deniedTools.includes(cleanTool)) {
      const decision = pack.tools.onViolation === 'deny' ? 'deny' : 'block';
      const ev = appendEvidence({ runId, packId: pack.id, toolName: cleanTool, decision, policy: 'pack_tool_denied', authorRole, meta });
      return {
        allowed: false,
        decision,
        policy: 'pack_tool_denied',
        reason: `Tool "${cleanTool}" is denied by pack "${pack.id}".`,
        evidenceHash: ev.hash,
        evidenceSeq: ev.seq,
      };
    }

    if (!pack.tools.allowedTools.includes('*') && !pack.tools.allowedTools.includes(cleanTool)) {
      const ev = appendEvidence({ runId, packId: pack.id, toolName: cleanTool, decision: 'deny', policy: 'pack_tool_not_allowlisted', authorRole, meta });
      return {
        allowed: false,
        decision: 'deny',
        policy: 'pack_tool_not_allowlisted',
        reason: `Tool "${cleanTool}" is not in pack "${pack.id}" allowlist.`,
        evidenceHash: ev.hash,
        evidenceSeq: ev.seq,
      };
    }

    const ev = appendEvidence({ runId, packId: pack.id, toolName: cleanTool, decision: 'allow', policy: 'pack_tool_allowed', authorRole, argKeys: Object.keys(args || {}) });
    return {
      allowed: true,
      decision: 'allow',
      policy: 'pack_tool_allowed',
      reason: '',
      evidenceHash: ev.hash,
      evidenceSeq: ev.seq,
    };
  }

  for (const p of initialPacks) {
    registerPack(p, { replace: true });
  }
  if (activePackId && packs.has(String(activePackId).trim().toLowerCase())) {
    currentActivePackId = String(activePackId).trim().toLowerCase();
  }

  return {
    registerPack,
    unregisterPack,
    getPack,
    listPacks,
    getActivePack,
    setActivePack,
    listCommandsForPack,
    listBridges,
    grantBridge,
    verifyEvidence,
    dispatchTool,
  };
}
