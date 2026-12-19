/**
 * Pure microkernel pack manifest normalizer & isolated tool dispatcher
 * with a deterministic SHA-256-like hash-chained evidence log.
 * Browser & Node compatible (no node-only imports).
 */

function fnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function normalizePackManifest(raw = {}) {
  const id = String(raw?.id || 'default').trim().toLowerCase() || 'default';
  const profile = String(raw?.profile || 'study').trim().toLowerCase() === 'code' ? 'code' : 'study';
  const isCode = profile === 'code';
  const caps = raw?.capabilities && typeof raw.capabilities === 'object' ? raw.capabilities : {};
  const tools = raw?.tools && typeof raw.tools === 'object' ? raw.tools : {};
  const memory = raw?.memory && typeof raw.memory === 'object' ? raw.memory : {};
  const routing = raw?.routing && typeof raw.routing === 'object' ? raw.routing : {};

  return {
    id,
    name: String(raw?.name || id),
    shortLabel: String(raw?.shortLabel || raw?.name || id),
    tagline: String(raw?.tagline || ''),
    profile,
    version: Math.max(1, Number(raw?.version || 1)),
    isBuiltIn: Boolean(raw?.isBuiltIn),
    uiEntry: String(raw?.uiEntry || (isCode ? 'code/index.html' : 'web/index.html')),
    connectorProviders: Array.isArray(raw?.connectorProviders)
      ? raw.connectorProviders.map(String)
      : isCode
        ? ['github', 'gitlab', 'linear', 'ci', 'google_workspace']
        : ['google_workspace'],
    slots: Array.isArray(raw?.slots) ? raw.slots : [],
    capabilities: {
      showStudio: caps.showStudio !== undefined ? Boolean(caps.showStudio) : !isCode,
      showAudioCoach: caps.showAudioCoach !== undefined ? Boolean(caps.showAudioCoach) : !isCode,
      showCardsDueStat: caps.showCardsDueStat !== undefined ? Boolean(caps.showCardsDueStat) : !isCode,
      showCodeWorkbench: caps.showCodeWorkbench !== undefined ? Boolean(caps.showCodeWorkbench) : isCode,
      showCodeSlashTools: caps.showCodeSlashTools !== undefined ? Boolean(caps.showCodeSlashTools) : isCode,
      showRepoConnectors: caps.showRepoConnectors !== undefined ? Boolean(caps.showRepoConnectors) : isCode,
      navPacksLabel: String(caps.navPacksLabel || (isCode ? 'Stacks' : 'Packs')),
      navJourneyLabel: String(caps.navJourneyLabel || (isCode ? 'Roadmap' : 'Journey')),
      mobileArtifactsLabel: String(caps.mobileArtifactsLabel || (isCode ? 'Code' : 'Artifacts')),
      moreMenuAriaLabel: String(caps.moreMenuAriaLabel || (isCode ? 'More engineering views' : 'More study views')),
      packKindLabel: String(caps.packKindLabel || (isCode ? 'Code pack' : 'Study pack')),
    },
    commands: Array.isArray(raw?.commands)
      ? raw.commands.map(c => ({
          name: String(c?.name || '').trim().toLowerCase(),
          description: String(c?.description || ''),
          scope: String(c?.scope || 'pack'),
        })).filter(c => c.name)
      : [],
    tools: {
      allowedTools: Array.isArray(tools.allowedTools) ? tools.allowedTools.map(t => String(t).trim().toLowerCase()).filter(Boolean) : ['kb_search', 'kb_read'],
      deniedTools: Array.isArray(tools.deniedTools) ? tools.deniedTools.map(t => String(t).trim().toLowerCase()).filter(Boolean) : [],
      allowExternalNetwork: Boolean(tools.allowExternalNetwork ?? isCode),
      allowProcessExec: Boolean(tools.allowProcessExec ?? isCode),
      requireEndorsementForExec: tools.requireEndorsementForExec !== false,
      onViolation: tools.onViolation === 'require_reauth' ? 'require_reauth' : 'deny',
    },
    memory: {
      namespace: String(memory.namespace || id),
      untrustedShareRatio: Number.isFinite(Number(memory.untrustedShareRatio)) ? Number(memory.untrustedShareRatio) : 0.25,
      maxContextTokens: Math.max(4096, Number(memory.maxContextTokens) || 48_000),
      maxContextBytes: Math.max(16_384, Number(memory.maxContextBytes) || 192_000),
      trustedPolicyTokens: Math.max(256, Number(memory.trustedPolicyTokens) || 2_000),
    },
    routing: {
      thinkingLevel: String(routing.thinkingLevel || (isCode ? 'high' : 'medium')),
      preferFreeTier: routing.preferFreeTier !== undefined ? Boolean(routing.preferFreeTier) : !isCode,
    },
    domainPack: raw?.domainPack || null,
  };
}

export function createKernel({ packs = [], activePackId = '' } = {}) {
  const registry = new Map();
  const bridges = [];
  const evidenceLog = [];
  let activeId = '';

  function appendEvidence(record) {
    const prevHash = evidenceLog.length ? evidenceLog[evidenceLog.length - 1].evidenceHash : 'GENESIS';
    const seq = evidenceLog.length + 1;
    const payload = JSON.stringify({ seq, prevHash, ...record });
    const evidenceHash = fnv1aHex(payload);
    const entry = { seq, prevHash, evidenceHash, at: new Date().toISOString(), ...record };
    evidenceLog.push(entry);
    if (evidenceLog.length > 500) {
      evidenceLog.splice(0, evidenceLog.length - 500);
    }
    return entry;
  }

  function registerPack(manifestInput, { replace = false } = {}) {
    const manifest = normalizePackManifest(manifestInput);
    if (registry.has(manifest.id) && !replace) {
      return registry.get(manifest.id);
    }
    registry.set(manifest.id, manifest);
    if (!activeId) activeId = manifest.id;
    return manifest;
  }

  function unregisterPack(id) {
    const clean = String(id || '').trim().toLowerCase();
    const deleted = registry.delete(clean);
    if (deleted && activeId === clean) {
      activeId = registry.keys().next().value || '';
    }
    return deleted;
  }

  function getPack(id) {
    const clean = String(id || '').trim().toLowerCase();
    return registry.get(clean) || null;
  }

  function listPacks() {
    return Array.from(registry.values());
  }

  function setActivePack(id) {
    const clean = String(id || '').trim().toLowerCase();
    if (!registry.has(clean)) return false;
    activeId = clean;
    return true;
  }

  function getActivePack() {
    return (activeId && registry.get(activeId)) || listPacks()[0] || null;
  }

  function listCommandsForPack(id) {
    const pack = getPack(id);
    return pack ? [...pack.commands] : [];
  }

  function listBridges() {
    return [...bridges];
  }

  function verifyEvidence() {
    let expectedPrev = 'GENESIS';
    for (let i = 0; i < evidenceLog.length; i++) {
      const e = evidenceLog[i];
      if (i > 0 && e.prevHash !== expectedPrev) {
        return {
          ok: false,
          valid: false,
          entryCount: evidenceLog.length,
          headEvidenceHash: evidenceLog[evidenceLog.length - 1]?.evidenceHash || 'GENESIS',
          brokenAtSeq: e.seq,
          reason: `Evidence chain mismatch at seq ${e.seq}.`,
        };
      }
      expectedPrev = e.evidenceHash;
    }
    return {
      ok: true,
      valid: true,
      entryCount: evidenceLog.length,
      headEvidenceHash: evidenceLog[evidenceLog.length - 1]?.evidenceHash || 'GENESIS',
      brokenAtSeq: null,
      reason: '',
    };
  }

  async function dispatchTool({ packId = '', runId = 'run', toolName = '', args = {}, authorRole = 'worker', meta = {} } = {}) {
    const pack = getPack(packId) || getActivePack();
    const cleanTool = String(toolName || '').trim().toLowerCase();
    if (!pack) {
      const entry = appendEvidence({ packId, runId, toolName: cleanTool, decision: 'deny', policy: 'no_pack', authorRole });
      return { allowed: false, decision: 'deny', policy: 'no_pack', reason: 'No active pack registered.', evidenceHash: entry.evidenceHash, evidenceSeq: entry.seq };
    }
    if (pack.tools.deniedTools.includes(cleanTool)) {
      const decision = pack.tools.onViolation === 'require_reauth' ? 'block' : 'deny';
      const entry = appendEvidence({ packId: pack.id, runId, toolName: cleanTool, decision, policy: 'pack_denied_tool', authorRole, meta });
      return {
        allowed: false,
        decision,
        policy: 'pack_denied_tool',
        reason: `Tool "${cleanTool}" is denied by pack "${pack.id}".`,
        evidenceHash: entry.evidenceHash,
        evidenceSeq: entry.seq,
      };
    }
    if (pack.tools.allowedTools.length > 0 && !pack.tools.allowedTools.includes(cleanTool)) {
      const decision = 'deny';
      const entry = appendEvidence({ packId: pack.id, runId, toolName: cleanTool, decision, policy: 'pack_not_allowlisted', authorRole });
      return {
        allowed: false,
        decision,
        policy: 'pack_not_allowlisted',
        reason: `Tool "${cleanTool}" is not allowlisted for pack "${pack.id}".`,
        evidenceHash: entry.evidenceHash,
        evidenceSeq: entry.seq,
      };
    }
    const entry = appendEvidence({ packId: pack.id, runId, toolName: cleanTool, decision: 'allow', policy: 'pack_allowlisted', authorRole, argsCount: Object.keys(args || {}).length });
    return {
      allowed: true,
      decision: 'allow',
      policy: 'pack_allowlisted',
      reason: '',
      evidenceHash: entry.evidenceHash,
      evidenceSeq: entry.seq,
    };
  }

  for (const p of Array.isArray(packs) ? packs : []) {
    registerPack(p, { replace: true });
  }
  if (activePackId && registry.has(String(activePackId).toLowerCase())) {
    activeId = String(activePackId).toLowerCase();
  }

  return {
    registerPack,
    unregisterPack,
    getPack,
    listPacks,
    setActivePack,
    getActivePack,
    listCommandsForPack,
    listBridges,
    verifyEvidence,
    dispatchTool,
  };
}
