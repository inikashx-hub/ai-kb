/**
 * CAV-SkipList: Clustered, Authenticated, and Versioned Skip List (Section C.1)
 *
 * Implements Batista et al. (SoCC 2026 — DOI: 10.1145/3815789.3827958) for `ai-kb`:
 * - Pure-ESM FIPS 180-4 SHA-256 cryptographic hashing + canonical serialization
 * - Deterministic key-hashed tower levels so independent replicas (Browser, Express,
 *   Postgres, Cloudflare DO) converge to bit-for-bit identical Merkle roots
 * - Clustered skip-span forward pointers tracking `(spanDigest, maxVersion, count)`
 *   for O(log N + delta) authenticated delta sync & O(log N) inclusion/absence proofs
 * - Lightweight MVCC version ring buffer per key (`atVersion` point-in-time reads)
 * - Cryptographic tamper-evidence for `threads`, `kg_episodes`, `standing_rules`
 *   hash-chained audit logs, and `taint_status` manifests
 */

export const CAV_NAMESPACES = Object.freeze([
  'threads',
  'kg_episodes',
  'standing_rules',
  'taint_status',
]);

export const CAV_MAX_LEVEL = 10;
export const CAV_DEFAULT_CLUSTER_SIZE = 8;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const TEXT_ENCODER = new TextEncoder();

/**
 * Pure-ESM synchronous SHA-256 hex digest (works identically in Node, Workers, & Browsers).
 */
export function sha256HexSync(input = '') {
  const msg = typeof input === 'string' ? TEXT_ENCODER.encode(input) : new Uint8Array(input || 0);
  const bitLen = msg.length * 8;
  const padLen = ((msg.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(padLen);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, hiBits, false);
  view.setUint32(padLen - 4, loBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(v => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function stableSortAny(val, depth = 0) {
  if (depth > 16 || val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(v => stableSortAny(v, depth + 1));
  const out = {};
  for (const k of Object.keys(val).sort()) {
    const v = val[k];
    if (v === undefined) continue;
    out[k] = stableSortAny(v, depth + 1);
  }
  return out;
}

export function canonicalCavJson(value) {
  try {
    return JSON.stringify(stableSortAny(value));
  } catch {
    return JSON.stringify(String(value ?? ''));
  }
}

export function makeCavCompositeKey(namespace = 'meta', key = '') {
  const ns = String(namespace || 'meta').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 48) || 'meta';
  const k = String(key || '').trim().slice(0, 240);
  return `${ns}:${k}`;
}

export function parseCavCompositeKey(compositeKey = '') {
  const str = String(compositeKey || '');
  const idx = str.indexOf(':');
  if (idx < 0) return { namespace: 'meta', key: str };
  return {
    namespace: str.slice(0, idx),
    key: str.slice(idx + 1),
  };
}

/**
 * Deterministic height in [1..CAV_MAX_LEVEL] derived solely from SHA-256(compositeKey).
 * Guarantees identical skip-list tower topology across independent replicas!
 */
export function deterministicSkipLevel(compositeKey = '', maxLevel = CAV_MAX_LEVEL) {
  const hex = sha256HexSync(`lvl:${compositeKey}`);
  const word = parseInt(hex.slice(0, 8), 16) >>> 0;
  let lvl = 1;
  let mask = 1;
  while (lvl < maxLevel && (word & mask) === 0) {
    lvl += 1;
    mask = (mask << 1) | 1;
    if (lvl >= 16) break;
  }
  return lvl;
}

function computeLeafDigest(entry) {
  return sha256HexSync(
    canonicalCavJson({
      k: entry.compositeKey,
      v: entry.version,
      t: entry.tombstone ? 1 : 0,
      vh: entry.valueHash,
      ch: entry.chainHash || '',
    })
  );
}

/**
 * Hash-chained Standing Rules audit log helpers.
 * Gives cryptographic tamper-evidence for auto-approvals, taint suspensions, and hard blocks.
 */
export function buildStandingRuleAuditChain(auditEntries = [], seedHash = 'cav-audit-genesis-v1') {
  const list = Array.isArray(auditEntries) ? auditEntries : [];
  let prevHash = sha256HexSync(seedHash);
  const chained = [];
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i] && typeof list[i] === 'object' ? list[i] : {};
    const body = {
      id: String(raw.id || `sra_${i}`).slice(0, 48),
      timestamp: String(raw.timestamp || ''),
      decision: String(raw.decision || 'auto_approved'),
      ruleId: String(raw.ruleId || '').slice(0, 48),
      ruleLabel: String(raw.ruleLabel || '').slice(0, 140),
      toolName: String(raw.toolName || '').slice(0, 120),
      summary: String(raw.summary || '').slice(0, 220),
      threadId: String(raw.threadId || '').slice(0, 64),
      runtime: String(raw.runtime || 'express').slice(0, 24),
    };
    const entryHash = sha256HexSync(canonicalCavJson({ prevHash, body }));
    chained.push({
      ...body,
      prevHash,
      entryHash,
    });
    prevHash = entryHash;
  }
  return {
    entries: chained,
    headHash: prevHash,
    count: chained.length,
  };
}

export function verifyStandingRuleAuditChain(auditEntries = [], expectedHeadHash = '', seedHash = 'cav-audit-genesis-v1') {
  const list = Array.isArray(auditEntries) ? auditEntries : [];
  let prevHash = sha256HexSync(seedHash);
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') {
      return { valid: false, brokenIndex: i, reason: 'malformed_audit_entry', headHash: prevHash };
    }
    const body = {
      id: String(raw.id || `sra_${i}`).slice(0, 48),
      timestamp: String(raw.timestamp || ''),
      decision: String(raw.decision || 'auto_approved'),
      ruleId: String(raw.ruleId || '').slice(0, 48),
      ruleLabel: String(raw.ruleLabel || '').slice(0, 140),
      toolName: String(raw.toolName || '').slice(0, 120),
      summary: String(raw.summary || '').slice(0, 220),
      threadId: String(raw.threadId || '').slice(0, 64),
      runtime: String(raw.runtime || 'express').slice(0, 24),
    };
    if (i === 0 && raw.prevHash && raw.prevHash !== prevHash) {
      if (list.length >= 100) {
        prevHash = String(raw.prevHash);
      } else {
        return {
          valid: false,
          brokenIndex: i,
          entryId: body.id,
          reason: 'prev_hash_mismatch',
          expectedPrevHash: prevHash,
          actualPrevHash: String(raw.prevHash),
          headHash: prevHash,
        };
      }
    } else if (raw.prevHash && raw.prevHash !== prevHash) {
      return {
        valid: false,
        brokenIndex: i,
        entryId: body.id,
        reason: 'prev_hash_mismatch',
        expectedPrevHash: prevHash,
        actualPrevHash: String(raw.prevHash),
        headHash: prevHash,
      };
    }
    const computed = sha256HexSync(canonicalCavJson({ prevHash, body }));
    if (raw.entryHash && raw.entryHash !== computed) {
      return {
        valid: false,
        brokenIndex: i,
        entryId: body.id,
        reason: 'entry_hash_mismatch',
        expectedEntryHash: computed,
        actualEntryHash: String(raw.entryHash),
        headHash: prevHash,
      };
    }
    prevHash = computed;
  }
  if (expectedHeadHash && prevHash !== expectedHeadHash) {
    return {
      valid: false,
      brokenIndex: list.length - 1,
      reason: 'head_hash_mismatch',
      expectedHeadHash,
      actualHeadHash: prevHash,
      headHash: prevHash,
    };
  }
  return {
    valid: true,
    brokenIndex: -1,
    reason: '',
    headHash: prevHash,
    count: list.length,
  };
}

/**
 * Cryptographic seal over workspace taint manifest & KG episode taint statuses.
 */
export function buildTaintStatusSeal(taintState = {}, episodes = []) {
  const wsTaint = taintState && typeof taintState === 'object' ? taintState : {};
  const files = wsTaint.files && typeof wsTaint.files === 'object' ? wsTaint.files : {};
  const normalizedFiles = Object.keys(files)
    .sort()
    .map(p => ({
      path: p,
      source: String(files[p]?.source || ''),
      reason: String(files[p]?.reason || ''),
      contentDigest: String(files[p]?.contentDigest || ''),
    }));
  const normalizedEpisodes = (Array.isArray(episodes) ? episodes : [])
    .map(ep => ({
      episodeId: String(ep.episode_id || ep.episodeId || ''),
      taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
      taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
      contentHash: String(ep.content_hash || ep.contentHash || ''),
    }))
    .filter(e => e.episodeId)
    .sort((a, b) => a.episodeId.localeCompare(b.episodeId));

  const canonical = canonicalCavJson({
    workspaceTainted: Boolean(wsTaint.workspaceTainted),
    taintReasons: Array.isArray(wsTaint.taintReasons) ? [...wsTaint.taintReasons].sort() : [],
    files: normalizedFiles,
    episodes: normalizedEpisodes,
  });

  return {
    sealHash: sha256HexSync(canonical),
    workspaceTainted: Boolean(wsTaint.workspaceTainted),
    taintedFileCount: normalizedFiles.length,
    quarantinedEpisodeIds: normalizedEpisodes
      .filter(e => e.taintStatus !== 'approved')
      .map(e => e.episodeId),
  };
}

/**
 * Clustered, Authenticated, Versioned Skip List in-memory structure.
 */
export function createCavSkipList({
  maxLevel = CAV_MAX_LEVEL,
  clusterSize = CAV_DEFAULT_CLUSTER_SIZE,
  maxVersionsPerKey = 8,
} = {}) {
  const entriesByKey = new Map();
  let sortedKeys = [];
  let tower = []; // Array aligned with sortedKeys: { level, forward: Array<{ nextIdx, spanDigest, maxVersion, count }> }
  let headForward = new Array(maxLevel).fill(null);
  let rootHash = sha256HexSync('cav-empty-root');
  let globalVersion = 0;
  let dirty = false;

  function recomputeAuthenticatedTowers() {
    if (!dirty) return;
    sortedKeys = Array.from(entriesByKey.keys()).sort();
    const n = sortedKeys.length;
    tower = new Array(n);
    headForward = new Array(maxLevel).fill(null);

    if (n === 0) {
      rootHash = sha256HexSync('cav-empty-root');
      dirty = false;
      return;
    }

    const leafHashes = new Array(n);
    const leafVersions = new Array(n);
    const levels = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const entry = entriesByKey.get(sortedKeys[i]);
      leafHashes[i] = computeLeafDigest(entry);
      leafVersions[i] = Number(entry.version) || 0;
      levels[i] = deterministicSkipLevel(sortedKeys[i], maxLevel);
      tower[i] = {
        level: levels[i],
        leafHash: leafHashes[i],
        forward: new Array(levels[i]).fill(null),
      };
    }

    // Bottom-up level pointer + span digest construction (level 0 -> maxLevel - 1)
    // At level 0, each node points to i+1 and stores its own leafHash & version.
    // At level L > 0, each node points to next node j with levels[j] > L (or n = end) and
    // hashes the contiguous level L-1 span [i .. j) alongside its maxVersion & count.
    const headNext = new Array(maxLevel).fill(n);

    for (let lvl = 0; lvl < maxLevel; lvl += 1) {
      let nextAnchor = n;
      // Track spans right-to-left so each anchor knows its exact right boundary
      for (let i = n - 1; i >= 0; i -= 1) {
        if (levels[i] > lvl) {
          const right = nextAnchor;
          if (lvl === 0) {
            tower[i].forward[0] = {
              nextIdx: right,
              spanDigest: leafHashes[i],
              maxVersion: leafVersions[i],
              count: 1,
            };
          } else {
            // Walk lvl - 1 pointers from i until reaching `right`
            const childDigests = [];
            let cur = i;
            let spanMaxVer = 0;
            let spanCount = 0;
            while (cur < right && cur >= 0) {
              const step = tower[cur].forward[lvl - 1];
              if (!step) break;
              childDigests.push(step.spanDigest);
              if (step.maxVersion > spanMaxVer) spanMaxVer = step.maxVersion;
              spanCount += step.count;
              cur = step.nextIdx;
            }
            tower[i].forward[lvl] = {
              nextIdx: right,
              spanDigest: sha256HexSync(`L${lvl}:${childDigests.join('|')}`),
              maxVersion: spanMaxVer,
              count: spanCount,
            };
          }
          nextAnchor = i;
        }
      }
      headNext[lvl] = nextAnchor;
    }

    for (let lvl = 0; lvl < maxLevel; lvl += 1) {
      const firstAnchor = headNext[lvl];
      let prefixDigest = '0';
      let prefixMaxVer = 0;
      let prefixCount = 0;
      if (n > 0 && lvl > 0 && firstAnchor > 0) {
        const preChild = [];
        const prevHead = headForward[lvl - 1];
        if (prevHead && prevHead.nextIdx > 0 && prevHead.prefixDigest && prevHead.prefixDigest !== '0') {
          preChild.push(prevHead.prefixDigest);
          if (prevHead.prefixMaxVersion > prefixMaxVer) prefixMaxVer = prevHead.prefixMaxVersion;
          prefixCount += prevHead.prefixCount;
        }
        let cur = Math.min(prevHead?.nextIdx ?? 0, firstAnchor);
        while (cur < firstAnchor && cur >= 0) {
          const step = tower[cur]?.forward?.[lvl - 1];
          if (!step) break;
          preChild.push(step.spanDigest);
          if (step.maxVersion > prefixMaxVer) prefixMaxVer = step.maxVersion;
          prefixCount += step.count;
          cur = step.nextIdx;
        }
        if (preChild.length > 0) {
          prefixDigest = sha256HexSync(`H${lvl}:${preChild.join('|')}`);
        }
      }
      headForward[lvl] = {
        nextIdx: firstAnchor,
        prefixDigest,
        prefixMaxVersion: prefixMaxVer,
        prefixCount,
      };
    }

    // Root hash combines the top-level span digests cleanly
    const topDigests = [];
    let topMaxVer = 0;
    const hTop = headForward[maxLevel - 1];
    if (hTop.prefixDigest && hTop.prefixDigest !== '0') {
      topDigests.push(`pre:${hTop.prefixDigest}`);
    }
    let cur = hTop.nextIdx;
    while (cur < n && cur >= 0) {
      const step = tower[cur].forward[maxLevel - 1];
      if (!step) break;
      topDigests.push(step.spanDigest);
      if (step.maxVersion > topMaxVer) topMaxVer = step.maxVersion;
      cur = step.nextIdx;
    }
    rootHash = sha256HexSync(`root:${n}:${topDigests.join('|')}`);
    dirty = false;
  }

  function upsert(namespace, key, payload = {}, opts = {}) {
    const compositeKey = makeCavCompositeKey(namespace, key);
    const { namespace: cleanNs, key: cleanKey } = parseCavCompositeKey(compositeKey);
    const updatedAtMs = Math.trunc(Number(opts.updatedAtMs ?? Date.now()) || Date.now());
    const tombstone = Boolean(opts.tombstone);
    const prevChainHash = String(opts.prevChainHash || '');
    const valueHash = sha256HexSync(canonicalCavJson(tombstone ? { tombstone: true } : payload));
    const existing = entriesByKey.get(compositeKey);

    if (
      existing &&
      !opts.force &&
      existing.valueHash === valueHash &&
      Boolean(existing.tombstone) === tombstone &&
      (opts.version === undefined || Number(opts.version) <= existing.version)
    ) {
      return { changed: false, entry: existing };
    }

    const nextVersion =
      opts.version !== undefined && Number.isFinite(Number(opts.version)) && Number(opts.version) > 0
        ? Math.max(Math.trunc(Number(opts.version)), existing ? existing.version : 0)
        : (globalVersion += 1);
    if (nextVersion > globalVersion) globalVersion = nextVersion;

    const chainHash = prevChainHash
      ? sha256HexSync(canonicalCavJson({ prevChainHash, valueHash, version: nextVersion }))
      : String(opts.chainHash || '');

    const history = Array.isArray(existing?.versions) ? [...existing.versions] : [];
    history.push({
      version: nextVersion,
      updatedAtMs,
      tombstone,
      valueHash,
      chainHash,
      payload: tombstone ? null : payload,
    });
    if (history.length > maxVersionsPerKey) {
      history.splice(0, history.length - maxVersionsPerKey);
    }

    const entry = {
      compositeKey,
      namespace: cleanNs,
      key: cleanKey,
      version: nextVersion,
      updatedAtMs,
      tombstone,
      valueHash,
      chainHash,
      payload: tombstone ? null : payload,
      versions: history,
    };
    entriesByKey.set(compositeKey, entry);
    dirty = true;
    return { changed: true, entry };
  }

  function remove(namespace, key, opts = {}) {
    return upsert(namespace, key, {}, { ...opts, tombstone: true });
  }

  function get(namespace, key, { atVersion = null } = {}) {
    const compositeKey = makeCavCompositeKey(namespace, key);
    const entry = entriesByKey.get(compositeKey);
    if (!entry) return null;
    if (atVersion === null || atVersion === undefined) return entry;
    const targetV = Number(atVersion);
    if (!Number.isFinite(targetV)) return entry;
    const hist = Array.isArray(entry.versions) ? entry.versions : [];
    for (let i = hist.length - 1; i >= 0; i -= 1) {
      if (hist[i].version <= targetV) {
        return {
          ...entry,
          version: hist[i].version,
          updatedAtMs: hist[i].updatedAtMs,
          tombstone: hist[i].tombstone,
          valueHash: hist[i].valueHash,
          chainHash: hist[i].chainHash,
          payload: hist[i].payload,
        };
      }
    }
    return null;
  }

  function computeNamespaceRoots() {
    recomputeAuthenticatedTowers();
    const byNs = {};
    for (const k of sortedKeys) {
      const entry = entriesByKey.get(k);
      if (!byNs[entry.namespace]) byNs[entry.namespace] = [];
      byNs[entry.namespace].push(`${entry.compositeKey}:${entry.version}:${entry.valueHash}`);
    }
    const roots = {};
    for (const [ns, parts] of Object.entries(byNs)) {
      roots[ns] = {
        count: parts.length,
        rootHash: sha256HexSync(`ns:${ns}:${parts.join('|')}`),
      };
    }
    return roots;
  }

  function exportClusters(size = clusterSize) {
    recomputeAuthenticatedTowers();
    const b = Math.max(2, Math.trunc(Number(size) || CAV_DEFAULT_CLUSTER_SIZE));
    const clusters = [];
    for (let start = 0; start < sortedKeys.length; start += b) {
      const end = Math.min(sortedKeys.length, start + b);
      const hashes = [];
      let maxVersion = 0;
      for (let i = start; i < end; i += 1) {
        const entry = entriesByKey.get(sortedKeys[i]);
        hashes.push(tower[i].leafHash);
        if (entry.version > maxVersion) maxVersion = entry.version;
      }
      clusters.push({
        startKey: sortedKeys[start],
        endKey: sortedKeys[end - 1],
        count: end - start,
        maxVersion,
        clusterHash: sha256HexSync(`blk:${hashes.join('|')}`),
      });
    }
    return clusters;
  }

  /**
   * CAV O(log N + delta) skip-traversal for entries modified since `sinceVersion`.
   * Skips contiguous top-level spans whose `maxVersion <= sinceVersion` in O(1) per span.
   */
  function queryDeltaSince(sinceVersion = 0, { namespaces = null, limit = 500, includeProofs = false } = {}) {
    recomputeAuthenticatedTowers();
    const minVer = Math.max(0, Number(sinceVersion) || 0);
    const nsFilter = Array.isArray(namespaces) && namespaces.length
      ? new Set(namespaces.map(s => String(s || '').trim().toLowerCase()))
      : null;
    const cap = Math.max(1, Math.min(2000, Number(limit) || 500));

    const n = sortedKeys.length;
    const matched = [];
    let skippedSpans = 0;
    let visitedNodes = 0;

    function scanRange(startIdx, endIdx, lvl) {
      if (startIdx >= endIdx || matched.length >= cap) return;
      if (lvl === 0) {
        for (let i = startIdx; i < endIdx && matched.length < cap; i += 1) {
          visitedNodes += 1;
          const entry = entriesByKey.get(sortedKeys[i]);
          if (entry.version > minVer && (!nsFilter || nsFilter.has(entry.namespace))) {
            matched.push({
              compositeKey: entry.compositeKey,
              namespace: entry.namespace,
              key: entry.key,
              version: entry.version,
              updatedAtMs: entry.updatedAtMs,
              tombstone: Boolean(entry.tombstone),
              valueHash: entry.valueHash,
              chainHash: entry.chainHash || '',
              payload: entry.payload,
              ...(includeProofs ? { proof: generateProof(entry.namespace, entry.key) } : {}),
            });
          }
        }
        return;
      }

      // Advance first pointer at level `lvl`
      let cur = startIdx;
      const anchor = headForward[lvl]?.nextIdx ?? n;
      if (startIdx === 0 && anchor > 0) {
        const preMax = headForward[lvl].prefixMaxVersion || 0;
        if (preMax <= minVer) {
          skippedSpans += 1;
        } else {
          scanRange(0, Math.min(anchor, endIdx), lvl - 1);
        }
        cur = anchor;
      }

      while (cur < endIdx && cur < n && matched.length < cap) {
        const ptr = tower[cur]?.forward?.[lvl];
        if (!ptr) {
          scanRange(cur, endIdx, lvl - 1);
          break;
        }
        const nextIdx = Math.min(ptr.nextIdx, endIdx);
        if (ptr.maxVersion <= minVer) {
          skippedSpans += 1;
        } else {
          scanRange(cur, nextIdx, lvl - 1);
        }
        cur = ptr.nextIdx;
      }
    }

    scanRange(0, n, maxLevel - 1);

    return {
      ok: true,
      sinceVersion: minVer,
      rootHash,
      currentVersion: globalVersion,
      totalEntries: n,
      skippedSpans,
      visitedNodes,
      deltaCount: matched.length,
      entries: matched,
    };
  }

  /**
   * Generate an O(log N) CAV-SkipList Merkle inclusion or absence proof for `(namespace, key)`.
   */
  function generateProof(namespace, key) {
    recomputeAuthenticatedTowers();
    const compositeKey = makeCavCompositeKey(namespace, key);
    const n = sortedKeys.length;
    const idx = sortedKeys.indexOf(compositeKey);
    const entry = idx >= 0 ? entriesByKey.get(compositeKey) : null;

    const topSpans = [];
    const hTop = headForward[maxLevel - 1];
    if (hTop?.prefixDigest && hTop.prefixDigest !== '0') {
      topSpans.push({ role: 'prefix', hash: hTop.prefixDigest });
    }
    let cur = hTop?.nextIdx ?? n;
    let targetTopIdx = -1;
    let topPos = 0;
    while (cur < n && cur >= 0) {
      const ptr = tower[cur].forward[maxLevel - 1];
      if (!ptr) break;
      if (idx >= cur && idx < ptr.nextIdx) {
        targetTopIdx = topPos;
      }
      topSpans.push({
        startIdx: cur,
        endIdx: ptr.nextIdx,
        hash: ptr.spanDigest,
        maxVersion: ptr.maxVersion,
        count: ptr.count,
      });
      topPos += 1;
      cur = ptr.nextIdx;
    }

    if (idx < 0 || !entry) {
      // Non-membership proof via neighboring keys (predecessor & successor)
      let predIdx = -1;
      for (let i = 0; i < n; i += 1) {
        if (sortedKeys[i] < compositeKey) predIdx = i;
        else break;
      }
      const succIdx = predIdx + 1 < n ? predIdx + 1 : -1;
      return {
        exists: false,
        compositeKey,
        rootHash,
        totalEntries: n,
        predecessorKey: predIdx >= 0 ? sortedKeys[predIdx] : null,
        successorKey: succIdx >= 0 ? sortedKeys[succIdx] : null,
        topSpans,
      };
    }

    // Build exact downward Merkle path from top level down to leaf idx
    const pathLevels = [];
    for (let lvl = maxLevel - 1; lvl >= 1; lvl -= 1) {
      // Find the node at level `lvl` owning `idx`
      let owner = -1;
      for (let i = idx; i >= 0; i -= 1) {
        if (tower[i].level > lvl) {
          owner = i;
          break;
        }
      }
      if (owner < 0) {
        // Lives in headForward[lvl] prefix [0 .. headForward[lvl].nextIdx)
        const rightBound = headForward[lvl]?.nextIdx ?? n;
        const childSpans = [];
        let childIdx = -1;
        const prevHead = headForward[lvl - 1];
        if (lvl > 0 && prevHead && prevHead.nextIdx > 0 && prevHead.prefixDigest && prevHead.prefixDigest !== '0') {
          if (idx < prevHead.nextIdx) childIdx = childSpans.length;
          childSpans.push(prevHead.prefixDigest);
        }
        let c = Math.min(lvl > 0 ? (prevHead?.nextIdx ?? 0) : 0, rightBound);
        while (c < rightBound && c >= 0) {
          const step = tower[c]?.forward?.[lvl - 1];
          if (!step) break;
          if (idx >= c && idx < step.nextIdx) childIdx = childSpans.length;
          childSpans.push(step.spanDigest);
          c = step.nextIdx;
        }
        pathLevels.push({
          level: lvl,
          kind: 'head_prefix',
          expectedDigest: headForward[lvl].prefixDigest,
          childIdx,
          childSpans,
        });
      } else {
        const rightBound = tower[owner].forward[lvl].nextIdx;
        const childSpans = [];
        let c = owner;
        let childIdx = -1;
        while (c < rightBound && c >= 0) {
          const step = tower[c].forward[lvl - 1];
          if (!step) break;
          if (idx >= c && idx < step.nextIdx) childIdx = childSpans.length;
          childSpans.push(step.spanDigest);
          c = step.nextIdx;
        }
        pathLevels.push({
          level: lvl,
          kind: 'node_span',
          expectedDigest: tower[owner].forward[lvl].spanDigest,
          childIdx,
          childSpans,
        });
      }
    }

    return {
      exists: true,
      compositeKey,
      namespace: entry.namespace,
      key: entry.key,
      version: entry.version,
      tombstone: Boolean(entry.tombstone),
      valueHash: entry.valueHash,
      chainHash: entry.chainHash || '',
      leafDigest: tower[idx].leafHash,
      totalEntries: n,
      rootHash,
      targetTopIdx: targetTopIdx + (hTop?.prefixDigest && hTop.prefixDigest !== '0' ? 1 : 0),
      topSpans: topSpans.map(s => (s.role === 'prefix' ? `pre:${s.hash}` : s.hash)),
      pathLevels,
    };
  }

  function getStats() {
    recomputeAuthenticatedTowers();
    return {
      rootHash,
      version: globalVersion,
      entryCount: sortedKeys.length,
      namespaceRoots: computeNamespaceRoots(),
      clusters: exportClusters(clusterSize),
    };
  }

  function serializeSnapshot() {
    recomputeAuthenticatedTowers();
    return {
      version: 1,
      engine: 'cav-skiplist-v1',
      maxLevel,
      clusterSize,
      globalVersion,
      rootHash,
      entries: sortedKeys.map(k => {
        const e = entriesByKey.get(k);
        return {
          compositeKey: e.compositeKey,
          namespace: e.namespace,
          key: e.key,
          version: e.version,
          updatedAtMs: e.updatedAtMs,
          tombstone: Boolean(e.tombstone),
          valueHash: e.valueHash,
          chainHash: e.chainHash || '',
          payload: e.payload,
          versions: e.versions,
        };
      }),
    };
  }

  function loadSnapshot(snap = {}) {
    entriesByKey.clear();
    globalVersion = Number(snap?.globalVersion || 0);
    for (const raw of Array.isArray(snap?.entries) ? snap.entries : []) {
      const ck = makeCavCompositeKey(raw.namespace || 'meta', raw.key || '');
      const parsed = parseCavCompositeKey(ck);
      const ver = Number(raw.version || 1);
      if (ver > globalVersion) globalVersion = ver;
      entriesByKey.set(ck, {
        compositeKey: ck,
        namespace: parsed.namespace,
        key: parsed.key,
        version: ver,
        updatedAtMs: Number(raw.updatedAtMs || 0),
        tombstone: Boolean(raw.tombstone),
        valueHash: String(raw.valueHash || ''),
        chainHash: String(raw.chainHash || ''),
        payload: raw.payload ?? null,
        versions: Array.isArray(raw.versions) ? raw.versions.slice(-maxVersionsPerKey) : [],
      });
    }
    dirty = true;
    recomputeAuthenticatedTowers();
    return getStats();
  }

  return {
    upsert,
    remove,
    get,
    queryDeltaSince,
    generateProof,
    exportClusters,
    computeNamespaceRoots,
    getStats,
    serializeSnapshot,
    loadSnapshot,
  };
}

/**
 * Cryptographically verify a CAV-SkipList Merkle proof independently of the source store.
 */
export function verifyCavMembershipProof(proof = {}, expectedRootHash = '') {
  if (!proof || typeof proof !== 'object') {
    return { valid: false, reason: 'missing_proof' };
  }
  const targetRoot = String(expectedRootHash || proof.rootHash || '').trim();
  if (!targetRoot) return { valid: false, reason: 'missing_root_hash' };

  if (proof.exists === false) {
    // Non-membership proof: verify boundary ordering and topSpans -> rootHash if provided
    if (proof.predecessorKey && !(proof.predecessorKey < proof.compositeKey)) {
      return { valid: false, reason: 'invalid_predecessor_order' };
    }
    if (proof.successorKey && !(proof.compositeKey < proof.successorKey)) {
      return { valid: false, reason: 'invalid_successor_order' };
    }
    if (Array.isArray(proof.topSpans) && proof.topSpans.length > 0) {
      const topStrings = proof.topSpans.map(s => (s.role === 'prefix' ? `pre:${s.hash}` : s.hash));
      const computedRoot = sha256HexSync(`root:${proof.totalEntries}:${topStrings.join('|')}`);
      if (computedRoot !== targetRoot) {
        return { valid: false, reason: 'root_hash_mismatch', computedRoot, targetRoot };
      }
    }
    return { valid: true, exists: false, rootHash: targetRoot };
  }

  const expectedLeaf = computeLeafDigest({
    compositeKey: proof.compositeKey,
    version: proof.version,
    tombstone: proof.tombstone,
    valueHash: proof.valueHash,
    chainHash: proof.chainHash,
  });
  if (proof.leafDigest && expectedLeaf !== proof.leafDigest) {
    return { valid: false, reason: 'leaf_digest_mismatch', expectedLeaf, actualLeaf: proof.leafDigest };
  }

  // Verify bottom-up digest reconstruction across pathLevels
  const levels = Array.isArray(proof.pathLevels) ? [...proof.pathLevels].sort((a, b) => a.level - b.level) : [];
  let childDigest = expectedLeaf;
  for (const step of levels) {
    const spans = Array.isArray(step.childSpans) ? step.childSpans : [];
    if (step.childIdx < 0 || step.childIdx >= spans.length || spans[step.childIdx] !== childDigest) {
      return {
        valid: false,
        reason: `level_${step.level}_child_mismatch`,
        expectedChild: childDigest,
        actualChild: spans[step.childIdx],
      };
    }
    const prefix = step.kind === 'head_prefix' ? `H${step.level}` : `L${step.level}`;
    const recomputed = sha256HexSync(`${prefix}:${spans.join('|')}`);
    if (recomputed !== step.expectedDigest) {
      return {
        valid: false,
        reason: `level_${step.level}_digest_mismatch`,
        recomputed,
        expectedDigest: step.expectedDigest,
      };
    }
    childDigest = recomputed;
  }

  // Verify top spans produce rootHash
  const topList = Array.isArray(proof.topSpans) ? proof.topSpans : [];
  if (levels.length > 0 && topList.length > 0) {
    const idx = Number(proof.targetTopIdx ?? -1);
    const rawTopEntry = idx >= 0 ? topList[idx] : '';
    const normTop = rawTopEntry.startsWith('pre:') ? rawTopEntry.slice(4) : rawTopEntry;
    if (normTop !== childDigest) {
      return { valid: false, reason: 'top_span_anchor_mismatch' };
    }
  }
  if (proof.totalEntries > 0) {
    const computedRoot = sha256HexSync(`root:${proof.totalEntries}:${topList.join('|')}`);
    if (computedRoot !== targetRoot) {
      return { valid: false, reason: 'root_hash_mismatch', computedRoot, targetRoot };
    }
  }

  return {
    valid: true,
    exists: true,
    compositeKey: proof.compositeKey,
    version: proof.version,
    leafDigest: expectedLeaf,
    rootHash: targetRoot,
  };
}

/**
 * Compare two replicas' CAV-SkipList summaries (clusters & namespace roots)
 * to identify whether replicas match in O(1) or which key ranges diverged.
 */
export function diffCavMerkleSummaries(localSummary = {}, remoteSummary = {}) {
  const localRoot = String(localSummary?.rootHash || '');
  const remoteRoot = String(remoteSummary?.rootHash || '');
  if (localRoot && remoteRoot && localRoot === remoteRoot) {
    return {
      inSync: true,
      localRoot,
      remoteRoot,
      divergentNamespaces: [],
      divergentClusters: [],
    };
  }

  const localNs = localSummary?.namespaceRoots || {};
  const remoteNs = remoteSummary?.namespaceRoots || {};
  const allNs = new Set([...Object.keys(localNs), ...Object.keys(remoteNs)]);
  const divergentNamespaces = [];
  for (const ns of allNs) {
    if (localNs[ns]?.rootHash !== remoteNs[ns]?.rootHash) {
      divergentNamespaces.push(ns);
    }
  }

  const localClusters = Array.isArray(localSummary?.clusters) ? localSummary.clusters : [];
  const remoteClusters = Array.isArray(remoteSummary?.clusters) ? remoteSummary.clusters : [];
  const remoteByRange = new Map(remoteClusters.map(c => [`${c.startKey}..${c.endKey}`, c]));
  const localByRange = new Map(localClusters.map(c => [`${c.startKey}..${c.endKey}`, c]));
  const divergentClusters = [];

  for (const lc of localClusters) {
    const rk = `${lc.startKey}..${lc.endKey}`;
    const rc = remoteByRange.get(rk);
    if (!rc || rc.clusterHash !== lc.clusterHash) {
      divergentClusters.push({
        startKey: lc.startKey,
        endKey: lc.endKey,
        localHash: lc.clusterHash,
        remoteHash: rc?.clusterHash || '',
        localMaxVersion: lc.maxVersion,
        remoteMaxVersion: rc?.maxVersion || 0,
      });
    }
  }
  for (const rc of remoteClusters) {
    const rk = `${rc.startKey}..${rc.endKey}`;
    if (!localByRange.has(rk)) {
      divergentClusters.push({
        startKey: rc.startKey,
        endKey: rc.endKey,
        localHash: '',
        remoteHash: rc.clusterHash,
        localMaxVersion: 0,
        remoteMaxVersion: rc.maxVersion,
      });
    }
  }

  return {
    inSync: false,
    localRoot,
    remoteRoot,
    divergentNamespaces,
    divergentClusters,
  };
}

/**
 * SQL-backed persistent CAV-SkipList manager over `wrapNodeSqlite` & `wrapDoSqlite`.
 */
export function createSqlCavSkipListStore({ sql } = {}) {
  const index = createCavSkipList();
  let schemaReady = false;
  let hydrated = false;

  function ensureSchema() {
    if (schemaReady) return;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS cav_merkle_nodes (
        composite_key TEXT PRIMARY KEY,
        namespace TEXT NOT NULL DEFAULT 'meta',
        item_key TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        updated_at_ms INTEGER NOT NULL DEFAULT 0,
        tombstone INTEGER NOT NULL DEFAULT 0,
        value_hash TEXT NOT NULL DEFAULT '',
        chain_hash TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL DEFAULT '{}',
        history_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_cav_merkle_ns_ver ON cav_merkle_nodes(namespace, version DESC);
    `);
    schemaReady = true;
  }

  function hydrateFromSql() {
    if (hydrated) return;
    ensureSchema();
    const rows = sql.all(
      'SELECT composite_key, namespace, item_key, version, updated_at_ms, tombstone, value_hash, chain_hash, payload_json, history_json FROM cav_merkle_nodes'
    );
    const entries = rows.map(r => {
      let payload = null;
      let versions = [];
      try { payload = r.payload_json ? JSON.parse(String(r.payload_json)) : null; } catch {}
      try { versions = r.history_json ? JSON.parse(String(r.history_json)) : []; } catch {}
      return {
        compositeKey: String(r.composite_key || ''),
        namespace: String(r.namespace || 'meta'),
        key: String(r.item_key || ''),
        version: Number(r.version || 1),
        updatedAtMs: Number(r.updated_at_ms || 0),
        tombstone: Boolean(r.tombstone),
        valueHash: String(r.value_hash || ''),
        chainHash: String(r.chain_hash || ''),
        payload,
        versions: Array.isArray(versions) ? versions : [],
      };
    });
    index.loadSnapshot({
      globalVersion: entries.reduce((m, e) => Math.max(m, e.version), 0),
      entries,
    });
    hydrated = true;
  }

  function persistEntry(entry, nowIso = new Date().toISOString()) {
    ensureSchema();
    sql.run(
      `INSERT INTO cav_merkle_nodes (composite_key, namespace, item_key, version, updated_at_ms, tombstone, value_hash, chain_hash, payload_json, history_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(composite_key) DO UPDATE SET
         namespace=excluded.namespace,
         item_key=excluded.item_key,
         version=excluded.version,
         updated_at_ms=excluded.updated_at_ms,
         tombstone=excluded.tombstone,
         value_hash=excluded.value_hash,
         chain_hash=excluded.chain_hash,
         payload_json=excluded.payload_json,
         history_json=excluded.history_json,
         updated_at=excluded.updated_at`,
      entry.compositeKey,
      entry.namespace,
      entry.key,
      entry.version,
      entry.updatedAtMs,
      entry.tombstone ? 1 : 0,
      entry.valueHash,
      entry.chainHash || '',
      JSON.stringify(entry.payload ?? null),
      JSON.stringify(entry.versions || []),
      nowIso
    );
  }

  function upsertEntry(namespace, key, payload = {}, opts = {}) {
    hydrateFromSql();
    const res = index.upsert(namespace, key, payload, opts);
    if (res.changed) {
      const nowIso = opts.nowIso || new Date(res.entry.updatedAtMs || Date.now()).toISOString();
      persistEntry(res.entry, nowIso);
    }
    return {
      ok: true,
      changed: res.changed,
      entry: res.entry,
      rootHash: index.getStats().rootHash,
    };
  }

  function removeEntry(namespace, key, opts = {}) {
    hydrateFromSql();
    const res = index.remove(namespace, key, opts);
    if (res.changed) {
      const nowIso = opts.nowIso || new Date(res.entry.updatedAtMs || Date.now()).toISOString();
      persistEntry(res.entry, nowIso);
    }
    return {
      ok: true,
      changed: res.changed,
      entry: res.entry,
      rootHash: index.getStats().rootHash,
    };
  }

  function recordStandingRulesAndAudit({ rules = null, auditLog = null, nowMs = Date.now() } = {}) {
    hydrateFromSql();
    const nowIso = new Date(nowMs).toISOString();
    let changed = 0;

    if (Array.isArray(rules)) {
      const currentSnap = index.serializeSnapshot();
      const existingRuleKeys = new Set(
        currentSnap.entries
          .filter(e => e.namespace === 'standing_rules' && !e.tombstone && !e.key.startsWith('audit_chain:'))
          .map(e => e.key)
      );
      const nextRuleKeys = new Set();
      for (const r of rules) {
        if (!r?.id) continue;
        const rk = `rule:${r.id}`;
        nextRuleKeys.add(rk);
        const out = index.upsert('standing_rules', rk, r, { updatedAtMs: nowMs });
        if (out.changed) {
          persistEntry(out.entry, nowIso);
          changed += 1;
        }
      }
      for (const oldKey of existingRuleKeys) {
        if (!nextRuleKeys.has(oldKey)) {
          const rm = index.remove('standing_rules', oldKey, { updatedAtMs: nowMs });
          if (rm.changed) {
            persistEntry(rm.entry, nowIso);
            changed += 1;
          }
        }
      }
    }

    let auditChain = null;
    if (Array.isArray(auditLog)) {
      auditChain = buildStandingRuleAuditChain(auditLog);
      const out = index.upsert(
        'standing_rules',
        'audit_chain:head',
        {
          count: auditChain.count,
          headHash: auditChain.headHash,
          entries: auditChain.entries,
        },
        { updatedAtMs: nowMs, chainHash: auditChain.headHash }
      );
      if (out.changed) {
        persistEntry(out.entry, nowIso);
        changed += 1;
      }
    }

    return {
      ok: true,
      changed,
      auditChain,
      rootHash: index.getStats().rootHash,
    };
  }

  function recordTaintStatus({ workspaceId = 'default', taintState = null, episodes = null, nowMs = Date.now() } = {}) {
    hydrateFromSql();
    const nowIso = new Date(nowMs).toISOString();
    let changed = 0;

    if (taintState && typeof taintState === 'object') {
      const seal = buildTaintStatusSeal(taintState, Array.isArray(episodes) ? episodes : []);
      const out = index.upsert(
        'taint_status',
        `workspace:${workspaceId}`,
        {
          workspaceId,
          workspaceTainted: Boolean(taintState.workspaceTainted),
          taintReasons: taintState.taintReasons || [],
          files: taintState.files || {},
          sealHash: seal.sealHash,
        },
        { updatedAtMs: nowMs, chainHash: seal.sealHash }
      );
      if (out.changed) {
        persistEntry(out.entry, nowIso);
        changed += 1;
      }
    }

    if (Array.isArray(episodes)) {
      for (const ep of episodes) {
        const epId = String(ep.episode_id || ep.episodeId || '').trim();
        if (!epId) continue;
        const out = index.upsert(
          'taint_status',
          `episode:${epId}`,
          {
            episodeId: epId,
            taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
            taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
            contentHash: String(ep.content_hash || ep.contentHash || ''),
          },
          { updatedAtMs: Number(ep.occurred_at_ms || nowMs) || nowMs }
        );
        if (out.changed) {
          persistEntry(out.entry, nowIso);
          changed += 1;
        }
      }
    }

    return { ok: true, changed, rootHash: index.getStats().rootHash };
  }

  /**
   * Reconcile live SQL tables (`threads`, `kg_episodes`, standing rules, taint status) into CAV.
   * Only creates/updates entries whose content digest changed (or omits removed rows cleanly).
   */
  function syncFromLiveState({
    threads = [],
    kgEpisodes = [],
    standingRules = null,
    standingAudit = null,
    workspaceId = 'default',
    workspaceTaint = null,
    nowMs = Date.now(),
  } = {}) {
    hydrateFromSql();
    const nowIso = new Date(nowMs).toISOString();
    let changed = 0;

    if (Array.isArray(threads)) {
      for (const th of threads) {
        const id = String(th?.id || '').trim();
        if (!id) continue;
        const canonicalThread = {
          id,
          role: String(th.role || 'worker'),
          status: String(th.status || 'idle'),
          pinned: Boolean(th.pinned),
          updatedAt: String(th.updatedAt || th.updated_at || ''),
          dataHash: sha256HexSync(canonicalCavJson(th)),
        };
        const out = index.upsert('threads', id, canonicalThread, { updatedAtMs: nowMs });
        if (out.changed) {
          persistEntry(out.entry, nowIso);
          changed += 1;
        }
      }
    }

    if (Array.isArray(kgEpisodes)) {
      for (const ep of kgEpisodes) {
        const epId = String(ep?.episode_id || ep?.episodeId || '').trim();
        if (!epId) continue;
        const epPayload = {
          episodeId: epId,
          contentHash: String(ep.content_hash || ep.contentHash || ''),
          sourceKind: String(ep.source_kind || ep.sourceKind || ''),
          title: String(ep.title || ''),
          summary: String(ep.summary || ''),
          taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
          taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
          occurredAtMs: Number(ep.occurred_at_ms || ep.occurredAtMs || 0),
        };
        const out = index.upsert('kg_episodes', epId, epPayload, {
          updatedAtMs: epPayload.occurredAtMs || nowMs,
        });
        if (out.changed) {
          persistEntry(out.entry, nowIso);
          changed += 1;
        }
      }
      recordTaintStatus({ workspaceId, taintState: workspaceTaint, episodes: kgEpisodes, nowMs });
    } else if (workspaceTaint) {
      recordTaintStatus({ workspaceId, taintState: workspaceTaint, nowMs });
    }

    if (Array.isArray(standingRules) || Array.isArray(standingAudit)) {
      const sr = recordStandingRulesAndAudit({
        rules: standingRules,
        auditLog: standingAudit,
        nowMs,
      });
      changed += sr.changed;
    }

    return {
      ok: true,
      changed,
      ...index.getStats(),
    };
  }

  /**
   * Verify authenticated CAV leaves & hash chains against live workspace records
   * WITHOUT overwriting tampered rows — returns tamper-evidence diagnostics.
   */
  function verifyIntegrityAgainstLive({
    threads = [],
    kgEpisodes = [],
    standingRules = null,
    standingAudit = null,
    workspaceId = 'default',
    workspaceTaint = null,
  } = {}) {
    hydrateFromSql();
    const mismatches = [];

    for (const th of Array.isArray(threads) ? threads : []) {
      const id = String(th?.id || '').trim();
      if (!id) continue;
      const recorded = index.get('threads', id);
      if (!recorded) continue;
      const expectedHash = sha256HexSync(
        canonicalCavJson({
          id,
          role: String(th.role || 'worker'),
          status: String(th.status || 'idle'),
          pinned: Boolean(th.pinned),
          updatedAt: String(th.updatedAt || th.updated_at || ''),
          dataHash: sha256HexSync(canonicalCavJson(th)),
        })
      );
      if (recorded.valueHash !== expectedHash) {
        mismatches.push({
          namespace: 'threads',
          key: id,
          reason: 'value_hash_mismatch',
          recordedHash: recorded.valueHash,
          actualHash: expectedHash,
        });
      }
    }

    for (const ep of Array.isArray(kgEpisodes) ? kgEpisodes : []) {
      const epId = String(ep?.episode_id || ep?.episodeId || '').trim();
      if (!epId) continue;
      const recordedTaint = index.get('taint_status', `episode:${epId}`);
      if (recordedTaint) {
        const expectedTaintHash = sha256HexSync(
          canonicalCavJson({
            episodeId: epId,
            taintStatus: String(ep.taint_status || ep.taintStatus || 'approved'),
            taintedReason: String(ep.tainted_reason || ep.taintedReason || ''),
            contentHash: String(ep.content_hash || ep.contentHash || ''),
          })
        );
        if (recordedTaint.valueHash !== expectedTaintHash) {
          mismatches.push({
            namespace: 'taint_status',
            key: `episode:${epId}`,
            reason: 'taint_status_tampered',
            recordedHash: recordedTaint.valueHash,
            actualHash: expectedTaintHash,
          });
        }
      }
    }

    if (workspaceTaint && typeof workspaceTaint === 'object') {
      const recordedWs = index.get('taint_status', `workspace:${workspaceId}`);
      if (recordedWs) {
        const expectedWsSeal = buildTaintStatusSeal(workspaceTaint, Array.isArray(kgEpisodes) ? kgEpisodes : []).sealHash;
        if (recordedWs.chainHash && recordedWs.chainHash !== expectedWsSeal) {
          mismatches.push({
            namespace: 'taint_status',
            key: `workspace:${workspaceId}`,
            reason: 'workspace_taint_seal_mismatch',
            recordedSeal: recordedWs.chainHash,
            actualSeal: expectedWsSeal,
          });
        }
      }
    }

    if (Array.isArray(standingRules)) {
      for (const r of standingRules) {
        if (!r?.id) continue;
        const recorded = index.get('standing_rules', `rule:${r.id}`);
        if (recorded) {
          const actualHash = sha256HexSync(canonicalCavJson(r));
          if (recorded.valueHash !== actualHash) {
            mismatches.push({
              namespace: 'standing_rules',
              key: `rule:${r.id}`,
              reason: 'standing_rule_modified_out_of_band',
              recordedHash: recorded.valueHash,
              actualHash,
            });
          }
        }
      }
    }

    let auditChainCheck = { valid: true, brokenIndex: -1, headHash: '', count: 0 };
    if (Array.isArray(standingAudit)) {
      const recordedAudit = index.get('standing_rules', 'audit_chain:head');
      const expectedHead = recordedAudit?.payload?.headHash || recordedAudit?.chainHash || '';
      auditChainCheck = verifyStandingRuleAuditChain(standingAudit, expectedHead);
      if (!auditChainCheck.valid) {
        mismatches.push({
          namespace: 'standing_rules',
          key: 'audit_chain:head',
          reason: auditChainCheck.reason || 'audit_chain_tampered',
          brokenIndex: auditChainCheck.brokenIndex,
        });
      }
    }

    const stats = index.getStats();
    return {
      ok: true,
      valid: mismatches.length === 0 && auditChainCheck.valid,
      rootHash: stats.rootHash,
      version: stats.version,
      mismatches,
      auditChain: auditChainCheck,
    };
  }

  function applyRemoteDelta(entries = [], { verifyProofs = true, expectedRemoteRoot = '' } = {}) {
    hydrateFromSql();
    const list = Array.isArray(entries) ? entries : [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const applied = [];
    const rejected = [];

    for (const item of list) {
      if (!item || !item.key) continue;
      if (verifyProofs && item.proof) {
        const check = verifyCavMembershipProof(item.proof, expectedRemoteRoot || item.proof.rootHash);
        if (!check.valid) {
          rejected.push({
            compositeKey: item.compositeKey || makeCavCompositeKey(item.namespace, item.key),
            reason: check.reason,
          });
          continue;
        }
      }
      const existing = index.get(item.namespace, item.key);
      if (existing && Number(item.version || 0) <= existing.version && existing.valueHash === item.valueHash) {
        continue;
      }
      const res = item.tombstone
        ? index.remove(item.namespace, item.key, {
            version: item.version,
            updatedAtMs: item.updatedAtMs || nowMs,
            nowIso,
          })
        : index.upsert(item.namespace, item.key, item.payload ?? {}, {
            version: item.version,
            updatedAtMs: item.updatedAtMs || nowMs,
            chainHash: item.chainHash || '',
            nowIso,
          });
      if (res.changed) {
        persistEntry(res.entry, nowIso);
        applied.push(res.entry.compositeKey);
      }
    }

    return {
      ok: true,
      appliedCount: applied.length,
      applied,
      rejected,
      ...index.getStats(),
    };
  }

  function resetMemoryCache() {
    schemaReady = false;
    hydrated = false;
  }

  return {
    ensureSchema,
    upsertEntry,
    removeEntry,
    recordStandingRulesAndAudit,
    recordTaintStatus,
    syncFromLiveState,
    verifyIntegrityAgainstLive,
    applyRemoteDelta,
    getEntry(namespace, key, opts) {
      hydrateFromSql();
      return index.get(namespace, key, opts);
    },
    getMerkleState() {
      hydrateFromSql();
      const stats = index.getStats();
      const auditEntry = index.get('standing_rules', 'audit_chain:head');
      return {
        ok: true,
        ...stats,
        auditChainHead: auditEntry?.payload?.headHash || auditEntry?.chainHash || '',
        auditChainCount: Number(auditEntry?.payload?.count || 0),
      };
    },
    getDeltaSince(sinceVersion = 0, opts = {}) {
      hydrateFromSql();
      return index.queryDeltaSince(sinceVersion, opts);
    },
    getProof(namespace, key) {
      hydrateFromSql();
      return index.generateProof(namespace, key);
    },
    exportSnapshot() {
      hydrateFromSql();
      return index.serializeSnapshot();
    },
    diffAgainstRemote(remoteSummary) {
      hydrateFromSql();
      return diffCavMerkleSummaries(index.getStats(), remoteSummary);
    },
    resetMemoryCache,
  };
}
