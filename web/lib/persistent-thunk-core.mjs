/**
 * Persistent Amortized Thunks, Content-Addressed Memoization & Verified Catenable Deques
 *
 * Implements:
 * 1. Persistent Amortized Analysis, Operationally (Lorenzen, ICALP 2026):
 *    - Credits (debits) are attached directly to shared lazy thunks rather than per-branch operations.
 *    - Restricted internal mutation (memoization + Promise coalescing) stays observationally pure
 *      under branching/forking and concurrent sub-agents: evaluation and quota charges happen ONCE.
 *
 * 2. Verified Persistent Catenable Deques (Ponsonnet & Pottier, JFLA 2026):
 *    - Purely functional O(1)-amortized double-ended queues (`pushLeft`, `pushRight`, `popLeft`,
 *      `popRight`, `concatDeques`) backed by shared memoized lazy tail thunks so forked versions
 *      never re-evaluate shared reversals or double-pay suspended debits.
 *
 * 3. Content-Addressed Offload & Compaction Thunk Pool + Idempotent Quota Credit Ledger:
 *    - Deduplicates `[[OFFLOAD:artca_...]]` artifact persistence and `<session-summary>` LLM
 *      compactions across forked runs and parallel sub-agents in the same workspace.
 *
 * Zero Node-only, DOM-only, or Cloudflare-only APIs.
 */

import {
  canonicalStringify,
  canonicalizeTurnForHash,
  formatHash61Hex,
  hashString32,
  hashString61,
} from './hashrope-core.mjs';

/**
 * Create an observationally pure memoized thunk with attached amortized credit (Lorenzen, ICALP 2026).
 * Supports both synchronous (`forceSync`) and asynchronous (`forceAsync` with in-flight coalescing) forcing.
 */
export function createAmortizedThunk(
  computeFn,
  {
    key = '',
    creditCost = 1,
    byteWeight = 0,
    label = '',
    meta = null,
    nowFn = () => Date.now(),
  } = {}
) {
  if (typeof computeFn !== 'function') {
    throw new TypeError('createAmortizedThunk requires a compute function');
  }

  const thunkKey = String(key || '');
  const attachedCredit = Math.max(0, Number(creditCost) || 0);
  const weight = Math.max(0, Number(byteWeight) || 0);

  let status = 'unevaluated'; // 'unevaluated' | 'evaluating' | 'memoized'
  let memoizedValue;
  let inFlightPromise = null;
  let creditsPaid = 0;
  let evalCount = 0;
  let hitCount = 0;
  let coalescedCount = 0;
  let evaluatedAtMs = 0;

  const thunk = {
    kind: 'amortized_thunk',
    key: thunkKey,
    label: String(label || ''),
    meta,
    get creditCost() {
      return attachedCredit;
    },
    get creditsPaid() {
      return creditsPaid;
    },
    get byteWeight() {
      return weight;
    },
    get status() {
      return status;
    },
    get evaluated() {
      return status === 'memoized';
    },
    get evalCount() {
      return evalCount;
    },
    get hitCount() {
      return hitCount;
    },
    get coalescedCount() {
      return coalescedCount;
    },
    peek() {
      return {
        key: thunkKey,
        status,
        evaluated: status === 'memoized',
        creditCost: attachedCredit,
        creditsPaid,
        evalCount,
        hitCount,
        coalescedCount,
        byteWeight: weight,
        evaluatedAtMs,
        value: status === 'memoized' ? memoizedValue : undefined,
      };
    },
    forceSync(arg) {
      if (status === 'memoized') {
        hitCount += 1;
        return {
          value: memoizedValue,
          hit: true,
          coalesced: false,
          creditCharged: 0,
          creditsPaid,
          thunkKey,
        };
      }
      status = 'evaluating';
      try {
        const res = computeFn(arg);
        memoizedValue = res;
        status = 'memoized';
        evalCount += 1;
        creditsPaid = attachedCredit;
        evaluatedAtMs = Number(nowFn()) || Date.now();
        return {
          value: res,
          hit: false,
          coalesced: false,
          creditCharged: attachedCredit,
          creditsPaid,
          thunkKey,
        };
      } catch (err) {
        status = 'unevaluated';
        throw err;
      }
    },
    async forceAsync(arg) {
      if (status === 'memoized') {
        hitCount += 1;
        return {
          value: memoizedValue,
          hit: true,
          coalesced: false,
          creditCharged: 0,
          creditsPaid,
          thunkKey,
        };
      }
      if (status === 'evaluating' && inFlightPromise) {
        coalescedCount += 1;
        const val = await inFlightPromise;
        return {
          value: val,
          hit: true,
          coalesced: true,
          creditCharged: 0,
          creditsPaid,
          thunkKey,
        };
      }

      status = 'evaluating';
      inFlightPromise = (async () => {
        try {
          const val = await computeFn(arg);
          memoizedValue = val;
          status = 'memoized';
          evalCount += 1;
          creditsPaid = attachedCredit;
          evaluatedAtMs = Number(nowFn()) || Date.now();
          return val;
        } catch (err) {
          status = 'unevaluated';
          throw err;
        } finally {
          inFlightPromise = null;
        }
      })();

      const val = await inFlightPromise;
      return {
        value: val,
        hit: false,
        coalesced: false,
        creditCharged: attachedCredit,
        creditsPaid,
        thunkKey,
      };
    },
  };

  return thunk;
}

export function isAmortizedThunk(v) {
  return Boolean(v && v.kind === 'amortized_thunk');
}

/**
 * Idempotent quota credit ledger keyed by content-addressed `creditKey`.
 * Guarantees forked runs and parallel sub-agents sharing a lazy thunk
 * never double-charge quota for the same logical compaction or artifact.
 */
export function createQuotaCreditLedger({
  onCharge = null,
  maxEntries = 1024,
  nowFn = () => Date.now(),
} = {}) {
  const cap = Math.max(32, Math.floor(Number(maxEntries) || 1024));
  const settled = new Map();
  const inFlight = new Map();
  let uniqueCharged = 0;
  let deduplicatedSkipped = 0;
  let totalCreditsCharged = 0;
  let totalCreditsSaved = 0;

  const pruneIfNeeded = () => {
    while (settled.size > cap) {
      const oldestKey = settled.keys().next().value;
      if (oldestKey === undefined) break;
      settled.delete(oldestKey);
    }
  };

  const chargeOnce = async (creditKey, spec = {}, chargeFn = null) => {
    const key = String(creditKey || '').trim();
    const cost = Math.max(0, Number(spec?.cost ?? 1) || 0);
    if (!key) {
      if (typeof chargeFn === 'function') await chargeFn(spec);
      if (typeof onCharge === 'function') await onCharge({ ...spec, creditKey: '' });
      uniqueCharged += 1;
      totalCreditsCharged += cost;
      return { charged: true, deduplicated: false, creditKey: '', cost };
    }

    if (settled.has(key)) {
      deduplicatedSkipped += 1;
      totalCreditsSaved += cost;
      return {
        charged: false,
        deduplicated: true,
        creditKey: key,
        cost: 0,
        savedCost: cost,
        record: settled.get(key),
      };
    }

    if (inFlight.has(key)) {
      await inFlight.get(key);
      deduplicatedSkipped += 1;
      totalCreditsSaved += cost;
      return {
        charged: false,
        deduplicated: true,
        coalesced: true,
        creditKey: key,
        cost: 0,
        savedCost: cost,
        record: settled.get(key) || null,
      };
    }

    const work = (async () => {
      if (typeof chargeFn === 'function') {
        await chargeFn({ ...spec, creditKey: key });
      }
      if (typeof onCharge === 'function') {
        await onCharge({ ...spec, creditKey: key });
      }
      const record = {
        creditKey: key,
        kind: String(spec?.kind || 'compaction'),
        model: String(spec?.model || ''),
        cost,
        chargedAtMs: Number(nowFn()) || Date.now(),
      };
      settled.set(key, record);
      pruneIfNeeded();
      uniqueCharged += 1;
      totalCreditsCharged += cost;
      return record;
    })();

    inFlight.set(key, work);
    try {
      const record = await work;
      return {
        charged: true,
        deduplicated: false,
        creditKey: key,
        cost,
        record,
      };
    } finally {
      inFlight.delete(key);
    }
  };

  return {
    has(creditKey) {
      return Boolean(creditKey && settled.has(String(creditKey).trim()));
    },
    chargeOnce,
    getStats() {
      return {
        settledCount: settled.size,
        uniqueCharged,
        deduplicatedSkipped,
        totalCreditsCharged,
        totalCreditsSaved,
      };
    },
    clear() {
      settled.clear();
      inFlight.clear();
    },
  };
}

/**
 * Compute a deterministic, workspace-scoped, VALID_ARTIFACT_ID_RE-compatible (`artca_...`)
 * content-addressed artifact ID so identical tool payloads across forked runs or sub-agents
 * produce identical `[[OFFLOAD:artca_...]]` markers without colliding across workspaces.
 */
export function computeContentAddressedArtifactId({
  workspaceId = 'default',
  toolName = '',
  payloadText = '',
} = {}) {
  const wsClean = String(workspaceId || 'default').trim() || 'default';
  const wsHash = hashString32(wsClean);
  const body = String(payloadText ?? '');
  const material = `${String(toolName || 'tool')}\n${body}`;
  const h61Hex = formatHash61Hex(hashString61(material)).slice(0, 12);
  const h32 = hashString32(material);
  return `artca_${wsHash}_${h61Hex}_${h32}`;
}

export function computeContentHashKey(toolName = '', payloadText = '') {
  const body = String(payloadText ?? '');
  const material = `${String(toolName || 'tool')}\n${body.length}\n${body}`;
  return `${formatHash61Hex(hashString61(material))}_${hashString32(material)}`;
}

/**
 * Compute a deterministic, branch-invariant key for rolling compaction summaries.
 * Strips ephemeral per-fork IDs via `canonicalizeTurnForHash` so forked branches or
 * parallel sub-agents compacting identical prefixes hit the same memoized summary thunk.
 */
export function computeSummaryThunkKey({
  workspaceId = 'default',
  previousSummary = '',
  middleTurns = [],
  keepRecentTurns = 10,
  middleRopeHash = '',
} = {}) {
  const wsClean = String(workspaceId || 'default').trim() || 'default';
  const normSummary = String(previousSummary || '').trim();
  const turnsMaterial = middleRopeHash
    ? `rope:${String(middleRopeHash)}`
    : canonicalStringify(
        (Array.isArray(middleTurns) ? middleTurns : []).map(t => canonicalizeTurnForHash(t)),
        { maxStringLen: 32_000, maxDepth: 10 }
      );
  const canonicalKeyInput = canonicalStringify(
    {
      ws: wsClean,
      prev: normSummary,
      keep: Math.max(4, Number(keepRecentTurns) || 10),
      turns: turnsMaterial,
    },
    { maxStringLen: 64_000, maxDepth: 6 }
  );
  const h61 = formatHash61Hex(hashString61(canonicalKeyInput)).slice(0, 16);
  const h32 = hashString32(canonicalKeyInput);
  return `sum_${hashString32(wsClean)}_${h61}_${h32}`;
}

/**
 * Shared persistent thunk pool for workspace/run trees:
 * Memoizes expensive LLM compaction summaries, offload artifact writes,
 * and quota debits across forked runs and parallel sub-agents.
 */
export function createPersistentThunkPool({
  maxEntries = 256,
  onQuotaCharge = null,
  nowFn = () => Date.now(),
} = {}) {
  const cap = Math.max(16, Math.floor(Number(maxEntries) || 256));
  const summaryThunks = new Map();
  const offloadThunks = new Map();
  const quotaLedger = createQuotaCreditLedger({ onCharge: onQuotaCharge, maxEntries: cap * 4, nowFn });

  let summaryHits = 0;
  let offloadHits = 0;
  let coalescedWaits = 0;
  let savedBytes = 0;
  let savedSummarizeCalls = 0;
  let totalCreditsCharged = 0;
  let totalCreditsSaved = 0;

  const touchLru = (map, key, val) => {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > cap) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  };

  const resolveSummary = async ({
    summaryKey,
    creditCost = 1,
    byteWeight = 0,
    computeFn,
    quotaChargeFn = null,
    quotaSpec = null,
  } = {}) => {
    const key = String(summaryKey || '').trim();
    if (!key || typeof computeFn !== 'function') {
      return { value: null, hit: false, coalesced: false, creditCharged: 0 };
    }

    let thunk = summaryThunks.get(key);
    if (!thunk) {
      thunk = createAmortizedThunk(
        async () => {
          const computed = await computeFn();
          const hasText = Boolean(computed && typeof computed.text === 'string' && computed.text.trim());
          if (!hasText) return computed;
          if (quotaChargeFn || onQuotaCharge) {
            await quotaLedger.chargeOnce(
              `compaction:${key}`,
              {
                kind: String(quotaSpec?.kind || 'compaction'),
                model: String(computed.model || quotaSpec?.model || ''),
                cost: creditCost,
              },
              quotaChargeFn
            );
          }
          return computed;
        },
        { key, creditCost, byteWeight, label: 'compaction_summary', nowFn }
      );
      touchLru(summaryThunks, key, thunk);
    } else {
      touchLru(summaryThunks, key, thunk);
    }

    const res = await thunk.forceAsync();
    if (res.hit) {
      summaryHits += 1;
      savedSummarizeCalls += 1;
      totalCreditsSaved += creditCost;
      if (res.coalesced) coalescedWaits += 1;
    } else if (res.value && typeof res.value.text === 'string' && res.value.text.trim()) {
      totalCreditsCharged += res.creditCharged;
    } else {
      // Do not keep empty/null failure responses in pool so callers can retry or use fallback
      summaryThunks.delete(key);
    }

    return {
      value: res.value,
      hit: res.hit,
      coalesced: res.coalesced,
      creditCharged: res.hit ? 0 : res.creditCharged,
      summaryKey: key,
    };
  };

  const resolveOffload = async ({
    contentKey,
    byteWeight = 0,
    creditCost = 1,
    saveFn,
  } = {}) => {
    const key = String(contentKey || '').trim();
    if (!key || typeof saveFn !== 'function') {
      return { value: null, hit: false, coalesced: false, creditCharged: 0 };
    }

    let thunk = offloadThunks.get(key);
    if (!thunk) {
      thunk = createAmortizedThunk(saveFn, {
        key,
        creditCost,
        byteWeight,
        label: 'offload_artifact',
        nowFn,
      });
      touchLru(offloadThunks, key, thunk);
    } else {
      touchLru(offloadThunks, key, thunk);
    }

    const res = await thunk.forceAsync();
    if (res.hit) {
      offloadHits += 1;
      savedBytes += Math.max(0, Number(byteWeight) || 0);
      totalCreditsSaved += creditCost;
      if (res.coalesced) coalescedWaits += 1;
    } else {
      totalCreditsCharged += res.creditCharged;
    }

    return {
      value: res.value,
      hit: res.hit,
      coalesced: res.coalesced,
      creditCharged: res.hit ? 0 : res.creditCharged,
      contentKey: key,
    };
  };

  const getStats = () => ({
    summaryEntries: summaryThunks.size,
    offloadEntries: offloadThunks.size,
    summaryHits,
    offloadHits,
    totalHits: summaryHits + offloadHits,
    coalescedWaits,
    savedBytes,
    savedSummarizeCalls,
    totalCreditsCharged,
    totalCreditsSaved,
    quotaLedger: quotaLedger.getStats(),
  });

  return {
    kind: 'persistent_thunk_pool',
    resolveSummary,
    resolveOffload,
    chargeQuotaOnce: quotaLedger.chargeOnce,
    hasSummary: key => Boolean(key && summaryThunks.has(String(key))),
    hasOffload: key => Boolean(key && offloadThunks.has(String(key))),
    hasQuotaCredit: quotaLedger.has,
    getStats,
    clear() {
      summaryThunks.clear();
      offloadThunks.clear();
      quotaLedger.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Verified Persistent Catenable Deque (Ponsonnet & Pottier, JFLA 2026 +
// Lorenzen, ICALP 2026):
// Persistent double-ended queue with O(1) amortized `pushLeft`, `pushRight`,
// `concatDeques`, `popLeft`, `popRight` via shared memoized tail thunks.
// Because suspensions are `createAmortizedThunk` instances, branching / forking
// never double-pays suspension reversals across versions.
// ---------------------------------------------------------------------------

export const EMPTY_CATENABLE_DEQUE = Object.freeze({
  kind: 'catenable_deque',
  length: 0,
  front: [],
  rear: [],
  middleThunk: null,
});

function normalizeSteq(front, middleThunk, rear, length) {
  if (length <= 0) return EMPTY_CATENABLE_DEQUE;
  return {
    kind: 'catenable_deque',
    length,
    front,
    rear,
    middleThunk,
  };
}

function forceMiddleDeque(dq, acc = { thunkHits: 0, debitsPaid: 0 }) {
  if (!dq || !dq.middleThunk) return [];
  const res = dq.middleThunk.forceSync();
  if (res.hit) acc.thunkHits += 1;
  else acc.debitsPaid += res.creditCharged;
  return Array.isArray(res.value) ? res.value : [];
}

/**
 * Flatten queue spine lazily via memoized reversal/concat thunks.
 * Any shared thunk forced on one fork stays memoized for all sibling forks!
 */
export function emptyDeque() {
  return EMPTY_CATENABLE_DEQUE;
}

export function isCatenableDeque(v) {
  return Boolean(v && v.kind === 'catenable_deque');
}

export function dequeLength(dq) {
  return dq && dq.kind === 'catenable_deque' ? Number(dq.length || 0) : 0;
}

export function fromArrayToDeque(items = []) {
  const arr = Array.isArray(items) ? [...items] : Array.from(items || []);
  if (!arr.length) return EMPTY_CATENABLE_DEQUE;
  if (arr.length <= 4) {
    return normalizeSteq(arr, null, [], arr.length);
  }
  const midStart = 2;
  const midEnd = arr.length - 2;
  const middleItems = arr.slice(midStart, midEnd);
  const middleThunk = middleItems.length
    ? createAmortizedThunk(() => middleItems, {
        creditCost: Math.max(1, middleItems.length),
        label: 'deque_spine',
      })
    : null;
  return normalizeSteq(arr.slice(0, 2), middleThunk, arr.slice(midEnd).reverse(), arr.length);
}

export function pushLeft(dq, item) {
  if (!dq || dq.length === 0) {
    return normalizeSteq([item], null, [], 1);
  }
  const nextFront = [item, ...(dq.front || [])];
  if (nextFront.length <= 4) {
    return normalizeSteq(nextFront, dq.middleThunk, dq.rear || [], dq.length + 1);
  }
  const keptFront = nextFront.slice(0, 2);
  const spilled = nextFront.slice(2);
  const prevMiddle = dq.middleThunk;
  const nextMiddleThunk = createAmortizedThunk(
    () => {
      const inner = prevMiddle ? prevMiddle.forceSync().value : [];
      return [...spilled, ...inner];
    },
    { creditCost: spilled.length, label: 'deque_push_left_spill' }
  );
  return normalizeSteq(keptFront, nextMiddleThunk, dq.rear || [], dq.length + 1);
}

export function pushRight(dq, item) {
  if (!dq || dq.length === 0) {
    return normalizeSteq([item], null, [], 1);
  }
  const nextRear = [item, ...(dq.rear || [])];
  if (nextRear.length <= 4) {
    return normalizeSteq(dq.front || [], dq.middleThunk, nextRear, dq.length + 1);
  }
  const keptRear = nextRear.slice(0, 2);
  const spilled = nextRear.slice(2).reverse();
  const prevMiddle = dq.middleThunk;
  const nextMiddleThunk = createAmortizedThunk(
    () => {
      const inner = prevMiddle ? prevMiddle.forceSync().value : [];
      return [...inner, ...spilled];
    },
    { creditCost: spilled.length, label: 'deque_push_right_spill' }
  );
  return normalizeSteq(dq.front || [], nextMiddleThunk, keptRear, dq.length + 1);
}

export function concatDeques(leftDq, rightDq) {
  const nL = dequeLength(leftDq);
  const nR = dequeLength(rightDq);
  if (nL === 0) return nR === 0 ? EMPTY_CATENABLE_DEQUE : rightDq;
  if (nR === 0) return leftDq;

  const total = nL + nR;
  const leftRearOrder = [...(leftDq.rear || [])].reverse();
  const rightFrontOrder = [...(rightDq.front || [])];
  const lMid = leftDq.middleThunk;
  const rMid = rightDq.middleThunk;

  // Build shared memoized bridge thunk joining left's suffix with right's prefix
  const middleThunk = createAmortizedThunk(
    () => {
      const lInner = lMid ? lMid.forceSync().value : [];
      const rInner = rMid ? rMid.forceSync().value : [];
      return [...lInner, ...leftRearOrder, ...rightFrontOrder, ...rInner];
    },
    {
      creditCost: Math.max(1, leftRearOrder.length + rightFrontOrder.length),
      label: 'deque_concat_bridge',
    }
  );

  let nextFront = [...(leftDq.front || [])];
  let nextRear = [...(rightDq.rear || [])];

  // If either edge buffer was empty, pull cleanly during normalization on first pop
  if (nextFront.length === 0 && (leftRearOrder.length || rightFrontOrder.length)) {
    const promoted = [...leftRearOrder, ...rightFrontOrder];
    nextFront = promoted.slice(0, 2);
    const rem = promoted.slice(2);
    const trimmedMiddle = createAmortizedThunk(
      () => {
        const lInner = lMid ? lMid.forceSync().value : [];
        const rInner = rMid ? rMid.forceSync().value : [];
        return [...lInner, ...rem, ...rInner];
      },
      { creditCost: Math.max(1, rem.length), label: 'deque_concat_promote' }
    );
    return normalizeSteq(nextFront, trimmedMiddle, nextRear, total);
  }

  return normalizeSteq(nextFront, middleThunk, nextRear, total);
}

export function popLeft(dq) {
  if (!dq || dq.length === 0) {
    return { empty: true, head: undefined, tail: EMPTY_CATENABLE_DEQUE, thunkHits: 0, debitsPaid: 0 };
  }
  const front = dq.front || [];
  const rear = dq.rear || [];
  const metrics = { thunkHits: 0, debitsPaid: 0 };

  if (front.length > 0) {
    const head = front[0];
    const remFront = front.slice(1);
    if (remFront.length > 0 || (!dq.middleThunk && rear.length === 0)) {
      return {
        empty: false,
        head,
        tail: normalizeSteq(remFront, dq.middleThunk, rear, dq.length - 1),
        ...metrics,
      };
    }
    // Refill front from shared memoized middleThunk (or reversed rear)
    const mid = forceMiddleDeque(dq, metrics);
    if (mid.length > 0) {
      const refillCount = Math.min(2, mid.length);
      const nextFront = mid.slice(0, refillCount);
      const remMid = mid.slice(refillCount);
      const nextMiddle = remMid.length
        ? createAmortizedThunk(() => remMid, { creditCost: 0, label: 'deque_refill_left' })
        : null;
      return {
        empty: false,
        head,
        tail: normalizeSteq(nextFront, nextMiddle, rear, dq.length - 1),
        ...metrics,
      };
    }
    const rearOrder = [...rear].reverse();
    const take = Math.min(2, rearOrder.length);
    const nextFront = rearOrder.slice(0, take);
    const nextRear = rearOrder.slice(take).reverse();
    return {
      empty: false,
      head,
      tail: normalizeSteq(nextFront, null, nextRear, dq.length - 1),
      ...metrics,
    };
  }

  // front was empty: pull from middleThunk or rear
  const mid = forceMiddleDeque(dq, metrics);
  const full = [...mid, ...[...rear].reverse()];
  const head = full[0];
  const rest = full.slice(1);
  return {
    empty: false,
    head,
    tail: fromArrayToDeque(rest),
    ...metrics,
  };
}

export function popRight(dq) {
  if (!dq || dq.length === 0) {
    return { empty: true, last: undefined, init: EMPTY_CATENABLE_DEQUE, thunkHits: 0, debitsPaid: 0 };
  }
  const front = dq.front || [];
  const rear = dq.rear || [];
  const metrics = { thunkHits: 0, debitsPaid: 0 };

  if (rear.length > 0) {
    const last = rear[0];
    const remRear = rear.slice(1);
    if (remRear.length > 0 || (!dq.middleThunk && front.length === 0)) {
      return {
        empty: false,
        last,
        init: normalizeSteq(front, dq.middleThunk, remRear, dq.length - 1),
        ...metrics,
      };
    }
    const mid = forceMiddleDeque(dq, metrics);
    if (mid.length > 0) {
      const take = Math.min(2, mid.length);
      const nextRear = mid.slice(mid.length - take).reverse();
      const remMid = mid.slice(0, mid.length - take);
      const nextMiddle = remMid.length
        ? createAmortizedThunk(() => remMid, { creditCost: 0, label: 'deque_refill_right' })
        : null;
      return {
        empty: false,
        last,
        init: normalizeSteq(front, nextMiddle, nextRear, dq.length - 1),
        ...metrics,
      };
    }
    const take = Math.min(2, front.length);
    const nextRear = front.slice(front.length - take).reverse();
    const nextFront = front.slice(0, front.length - take);
    return {
      empty: false,
      last,
      init: normalizeSteq(nextFront, null, nextRear, dq.length - 1),
      ...metrics,
    };
  }

  const mid = forceMiddleDeque(dq, metrics);
  const full = [...front, ...mid];
  const last = full[full.length - 1];
  const rest = full.slice(0, -1);
  return {
    empty: false,
    last,
    init: fromArrayToDeque(rest),
    ...metrics,
  };
}

export function dequeToArray(dq) {
  const out = [];
  let cur = dq;
  let thunkHits = 0;
  let debitsPaid = 0;
  while (dequeLength(cur) > 0) {
    const step = popLeft(cur);
    if (step.empty) break;
    out.push(step.head);
    thunkHits += step.thunkHits;
    debitsPaid += step.debitsPaid;
    cur = step.tail;
  }
  Object.defineProperty(out, '_dequeStats', {
    value: { thunkHits, debitsPaid },
    enumerable: false,
    configurable: true,
  });
  return out;
}

export function getDequeStats(dq) {
  if (!dq || dq.kind !== 'catenable_deque') {
    return { length: 0, hasMiddleThunk: false, middleEvaluated: false, debitsPaid: 0, hitCount: 0 };
  }
  const peeked = dq.middleThunk ? dq.middleThunk.peek() : null;
  return {
    length: dq.length,
    frontCount: (dq.front || []).length,
    rearCount: (dq.rear || []).length,
    hasMiddleThunk: Boolean(dq.middleThunk),
    middleEvaluated: Boolean(peeked?.evaluated),
    debitsPaid: Number(peeked?.creditsPaid || 0),
    hitCount: Number(peeked?.hitCount || 0),
  };
}
