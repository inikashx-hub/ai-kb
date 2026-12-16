/**
 * Shared Agent Tool-Loop State Machine for Express (`server.js`) and Cloudflare Worker (`worker.mjs`).
 * Provides:
 * - Deterministic `stableJsonArgs` & `(toolName, stableJsonArgs)` repeat-hash loop detector
 * - Per-round checkpoint builder (`loopContents`, `citedSources`, `taintedReasons`, `round`)
 * - Worker slice execution planner (1-2 rounds per `ctx.waitUntil` slice + 50ms alarm)
 */

import {
  DEFAULT_MAX_RUN_STEPS,
  clampMaxRunSteps,
  clampSliceRounds,
  planNextRunSlice,
} from './run-state-core.mjs';
import {
  appendRopeItem,
  collectReachableHashes,
  commonPrefixLength,
  computeRopeStats,
  concatRopes,
  createRopeStore,
  exportRopeDelta,
  fromArrayToRope,
  hydrateRopeFromSnapshot,
  ropeToArray,
  splitRope,
} from './hashrope-core.mjs';
import {
  concatSequences,
  createPersistentSequence,
  isPersistentSequence,
  isTransientSequence,
  splitSequence,
} from './transient-seq-core.mjs';
import {
  computeContentAddressedArtifactId,
  computeContentHashKey,
  computeSummaryThunkKey,
  createPersistentThunkPool,
} from './persistent-thunk-core.mjs';
import {
  classifySourceIfcLabel,
  normalizeRunIfcState,
} from './fides-ifc-core.mjs';
import { normalizeProgentPolicy } from './progent-policy-core.mjs';
import {
  buildOrUpdateContextGraph,
  normalizeContextGraph,
  selectContextFromGraph,
} from './recap-context-graph-core.mjs';
import { normalizeFocusState } from './focus-compression-core.mjs';
import {
  computePrefixHash61,
  deduplicateConversationContextTurns,
  normalizeContextPilotIndex,
} from './contextpilot-core.mjs';

export const DEFAULT_REPEAT_WINDOW_ROUNDS = 3;
export const DEFAULT_REPEAT_THRESHOLD = 3;
export const DEFAULT_WORKER_SLICE_ROUNDS = 2;
export const DEFAULT_WORKER_ALARM_DELAY_MS = 50;

/**
 * Recursively produce canonical JSON with sorted object keys so semantically
 * identical tool arguments always hash to the exact same signature string.
 */
export function stableJsonArgs(value, { maxStringLen = 2000, maxDepth = 8 } = {}, depth = 0) {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'boolean' || t === 'number') {
    return Number.isFinite(value) || t === 'boolean' ? JSON.stringify(value) : 'null';
  }
  if (t === 'string') {
    const trimmed = value.length > maxStringLen ? value.slice(0, maxStringLen) : value;
    return JSON.stringify(trimmed);
  }
  if (depth >= maxDepth) {
    return JSON.stringify(String(value).slice(0, 200));
  }
  if (Array.isArray(value)) {
    const parts = value.slice(0, 64).map(item => stableJsonArgs(item, { maxStringLen, maxDepth }, depth + 1));
    return `[${parts.join(',')}]`;
  }
  if (t === 'object') {
    const keys = Object.keys(value)
      .filter(k => value[k] !== undefined)
      .sort();
    const parts = [];
    for (const k of keys.slice(0, 64)) {
      parts.push(`${JSON.stringify(k)}:${stableJsonArgs(value[k], { maxStringLen, maxDepth }, depth + 1)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(String(value).slice(0, 200));
}

export function buildToolCallSignature(toolName = '', args = {}) {
  const name = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' ? args : {};
  return `${name}:${stableJsonArgs(safeArgs)}`;
}

export function normalizeRepeatHistory(rawHistory = [], windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS) {
  const cap = Math.max(1, Math.min(10, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .slice(-cap)
    .map(roundSigs =>
      Array.isArray(roundSigs)
        ? roundSigs.map(s => String(s || '').slice(0, 4200)).filter(Boolean).slice(0, 16)
        : []
    )
    .filter(arr => arr.length > 0);
}

/**
 * Inspect whether any `(toolName, stableJsonArgs)` in `calls` has repeated
 * consecutively across the sliding window of the last `windowRounds` rounds
 * (including the current round).
 */
export function evaluateRepeatToolCalls({
  history = [],
  calls = [],
  windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS,
  threshold = DEFAULT_REPEAT_THRESHOLD,
} = {}) {
  const win = Math.max(2, Math.min(8, Number(windowRounds) || DEFAULT_REPEAT_WINDOW_ROUNDS));
  const reqCount = Math.max(2, Math.min(win, Number(threshold) || DEFAULT_REPEAT_THRESHOLD));
  const prevHistory = normalizeRepeatHistory(history, win);

  const currentSigs = [];
  const toolNameBySig = new Map();
  for (const fc of Array.isArray(calls) ? calls : []) {
    const toolName = String(fc?.name || fc?.toolName || '').trim();
    if (!toolName) continue;
    const sig = buildToolCallSignature(toolName, fc?.args || {});
    currentSigs.push(sig);
    toolNameBySig.set(sig, toolName);
  }

  const nextHistory = [...prevHistory, Array.from(new Set(currentSigs))].slice(-win);
  const counts = new Map();
  for (const roundSet of nextHistory) {
    for (const sig of new Set(roundSet)) {
      counts.set(sig, (counts.get(sig) || 0) + 1);
    }
  }

  let matchedSig = '';
  let matchedCount = 0;
  for (const sig of currentSigs) {
    const count = counts.get(sig) || 0;
    if (count >= reqCount && count > matchedCount) {
      matchedSig = sig;
      matchedCount = count;
    }
  }

  if (!matchedSig) {
    return {
      repeated: false,
      toolName: '',
      signature: '',
      count: 0,
      nextHistory,
      promptMessage: '',
    };
  }

  const toolName = toolNameBySig.get(matchedSig) || matchedSig.split(':')[0] || 'tool';
  return {
    repeated: true,
    toolName,
    signature: matchedSig,
    count: matchedCount,
    nextHistory,
    promptMessage: `Stopped repeated loop: "${toolName}" was invoked with identical arguments across ${matchedCount} consecutive rounds. Review the last error/output or provide updated instructions before retrying.`,
  };
}

export function createRepeatCallDetector({
  windowRounds = DEFAULT_REPEAT_WINDOW_ROUNDS,
  threshold = DEFAULT_REPEAT_THRESHOLD,
  initialHistory = [],
} = {}) {
  let history = normalizeRepeatHistory(initialHistory, windowRounds);
  return {
    checkAndRecord(calls = []) {
      const verdict = evaluateRepeatToolCalls({ history, calls, windowRounds, threshold });
      history = verdict.nextHistory;
      return verdict;
    },
    getHistory() {
      return history.map(r => [...r]);
    },
  };
}

function compactContentParts(parts = []) {
  if (!Array.isArray(parts)) return [];
  return parts.map(p => {
    if (!p || typeof p !== 'object') return {};
    const out = {};
    if (typeof p.text === 'string') out.text = p.text.slice(0, 24000);
    if (p.functionCall) out.functionCall = { ...p.functionCall };
    if (p.functionResponse) out.functionResponse = { ...p.functionResponse };
    if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
    if (p.thought !== undefined) out.thought = p.thought;
    return out;
  });
}

export function compactLoopContents(loopContents = [], maxTurns = 36) {
  if (Array.isArray(loopContents)) {
    return loopContents.slice(-Math.max(4, Number(maxTurns) || 36)).map(c => ({
      role: String(c?.role || 'user'),
      parts: compactContentParts(c?.parts || []),
    }));
  }
  if (loopContents && typeof loopContents === 'object' && Array.isArray(loopContents.messages)) {
    return {
      ...loopContents,
      messages: loopContents.messages.slice(-Math.max(4, Number(maxTurns) || 36)).map(c => ({
        role: String(c?.role || 'user'),
        parts: compactContentParts(c?.parts || []),
      })),
    };
  }
  return [];
}

export const DEFAULT_OFFLOAD_THRESHOLD_BYTES = 8192;
export const DEFAULT_COMPACTION_TURN_THRESHOLD = 28;
export const DEFAULT_COMPACTION_BYTE_THRESHOLD = 96_000;
export const DEFAULT_COMPACTION_RECENT_TURNS = 10;
export const DEFAULT_COMPACTION_MODEL = 'gemini-3.5-flash-lite';
export const COMPACTION_FALLBACK_MODEL = 'gemini-4-hydrogen';
export const FREE_COMPACTION_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];
export const DEFAULT_COMPACTION_TIMEOUT_MS = 50_000;
export const DEFAULT_MAX_CONTEXT_INPUT_TOKENS = 48_000;

export function estimateTextTokens(text = '') {
  const s = String(text || '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 3.8));
}

export function estimateTurnTokens(turn = {}) {
  if (!turn || typeof turn !== 'object') return 0;
  const parts = Array.isArray(turn.parts) ? turn.parts : [];
  let tokens = 12;
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string') {
      tokens += estimateTextTokens(part.text);
    } else if (part.functionCall) {
      try {
        tokens += estimateTextTokens(JSON.stringify(part.functionCall));
      } catch {
        tokens += 64;
      }
    } else if (part.functionResponse) {
      try {
        tokens += estimateTextTokens(JSON.stringify(part.functionResponse));
      } catch {
        tokens += 128;
      }
    } else {
      tokens += 16;
    }
  }
  return tokens;
}

function normalizeRawChatMessage(m = {}, maxPartChars = 24000) {
  const role = m?.role === 'model' ? 'model' : 'user';
  if (Array.isArray(m?.parts) && m.parts.length > 0) {
    const cleanParts = m.parts
      .map(p => {
        if (!p || typeof p !== 'object') return null;
        const out = {};
        if (typeof p.text === 'string' && p.text.trim()) {
          out.text = p.text.slice(0, maxPartChars);
        }
        if (p.functionCall) out.functionCall = p.functionCall;
        if (p.functionResponse) out.functionResponse = p.functionResponse;
        if (p.thoughtSignature) out.thoughtSignature = p.thoughtSignature;
        if (p.thought !== undefined) out.thought = p.thought;
        return Object.keys(out).length ? out : null;
      })
      .filter(Boolean);
    if (!cleanParts.length) return null;
    return { role, parts: cleanParts };
  }
  const text = String(m?.text || '').slice(0, maxPartChars);
  if (!text.trim()) return null;
  return { role, parts: [{ text }] };
}

/**
 * Dynamically assemble conversation history by token budget instead of a fixed `.slice(-16)` clip.
 * Preserves the initial user objective turn and fits as many recent turns (without splitting tool
 * call/response pairs) as fit within `maxTokens`.
 */
export function assembleTokenBudgetedMessages(
  rawMessages = [],
  {
    maxTokens = DEFAULT_MAX_CONTEXT_INPUT_TOKENS,
    maxPartChars = 24_000,
    summaryText = '',
    ropeStore = null,
    ropeRootHash = '',
    recapGraph = null,
    runSteps = [],
    taskQuery = '',
    useRecapGraph = true,
    contextIndex = null,
    useContextPilot = true,
  } = {}
) {
  const budgetCap = Math.max(4096, Math.min(240_000, Number(maxTokens) || DEFAULT_MAX_CONTEXT_INPUT_TOKENS));
  const store = ropeStore || createRopeStore();
  let normalized = (Array.isArray(rawMessages) ? rawMessages : [])
    .map(m => normalizeRawChatMessage(m, maxPartChars))
    .filter(Boolean);

  while (normalized.length && normalized[0].role === 'model') normalized.shift();
  while (normalized.length && normalized[normalized.length - 1].role === 'model') normalized.pop();

  if (!normalized.length) {
    const emptyStats = computeRopeStats(store, '', { mode: 'empty' });
    return {
      contents: [],
      droppedMessages: [],
      ropeStore: store,
      ropeRootHash: '',
      hashropeStats: emptyStats,
      recapGraph: normalizeContextGraph(recapGraph),
      contextIndex: normalizeContextPilotIndex(contextIndex),
      stats: {
        inputMessages: 0,
        keptMessages: 0,
        droppedMessages: 0,
        totalTokensEst: 0,
        usedTokensEst: 0,
        maxTokens: budgetCap,
        utilizationPct: 0,
        hasSummaryAnchor: false,
        prefixHash: emptyStats.prefixHash,
        sharedPrefixTurns: 0,
        recapPreservedErrorChains: 0,
        contextPilotDeduplicatedBlocks: 0,
        contextPilotSavedBytes: 0,
        contextPilotPrefixHash: '',
      },
    };
  }

  let activeContextIndex = normalizeContextPilotIndex(contextIndex);
  let contextPilotDeduplicatedBlocks = 0;
  let contextPilotSavedBytes = 0;
  if (useContextPilot !== false && normalized.length > 2) {
    const deduped = deduplicateConversationContextTurns(normalized, activeContextIndex);
    normalized = deduped.contents;
    activeContextIndex = deduped.contextIndex;
    contextPilotDeduplicatedBlocks = deduped.deduplicatedBlocks;
    contextPilotSavedBytes = deduped.savedBytes;
  }

  const inputRootHash = ropeRootHash && store.get(ropeRootHash)
    ? String(ropeRootHash)
    : fromArrayToRope(store, normalized);
  const perTurnTokens = normalized.map(estimateTurnTokens);
  const totalTokensEst = perTurnTokens.reduce((sum, t) => sum + t, 0);
  const builtGraph = useRecapGraph
    ? buildOrUpdateContextGraph(normalized, {
        existingGraph: recapGraph,
        ropeRootHash: inputRootHash,
        runSteps,
      })
    : null;

  if (totalTokensEst <= budgetCap && !summaryText) {
    const keptStats = computeRopeStats(store, inputRootHash, {
      parentRootHash: inputRootHash,
      mode: 'dual_write',
    });
    const cpPrefixHash = computePrefixHash61(normalized.slice(0, Math.max(1, normalized.length - 1)));
    activeContextIndex.messagePrefixHash = cpPrefixHash;
    return {
      contents: normalized,
      droppedMessages: [],
      ropeStore: store,
      ropeRootHash: inputRootHash,
      hashropeStats: keptStats,
      recapGraph: builtGraph,
      contextIndex: activeContextIndex,
      stats: {
        inputMessages: normalized.length,
        keptMessages: normalized.length,
        droppedMessages: 0,
        totalTokensEst,
        usedTokensEst: totalTokensEst,
        maxTokens: budgetCap,
        utilizationPct: Math.min(100, Math.round((totalTokensEst / budgetCap) * 100)),
        hasSummaryAnchor: false,
        prefixHash: keptStats.prefixHash,
        sharedPrefixTurns: normalized.length,
        recapPreservedErrorChains: builtGraph ? builtGraph.errorChains.length : 0,
        contextPilotDeduplicatedBlocks,
        contextPilotSavedBytes,
        contextPilotPrefixHash: cpPrefixHash,
      },
    };
  }

  if (useRecapGraph && builtGraph && normalized.length > 4 && !summaryText) {
    const recapSel = selectContextFromGraph({
      graph: builtGraph,
      contents: normalized,
      maxTokens: budgetCap,
      byteThreshold: budgetCap * 4,
      keepRecentTurns: 8,
      taskQuery,
      preserveErrorChains: true,
      includeSummaryAnchor: true,
      previousSummary: summaryText,
    });
    const recapContents = [...recapSel.contents];
    while (recapContents.length && recapContents[recapContents.length - 1].role === 'model') {
      recapContents.pop();
    }
    if (recapContents.length > 0) {
      const usedTokensEst = recapContents.reduce((sum, t) => sum + estimateTurnTokens(t), 0);
      const outRootHash = fromArrayToRope(store, recapContents);
      const sharedPrefixTurns = commonPrefixLength(store, inputRootHash, store, outRootHash);
      const outRopeStats = computeRopeStats(store, outRootHash, {
        parentRootHash: inputRootHash,
        mode: 'dual_write',
      });
      const cpPrefixHash = computePrefixHash61(recapContents.slice(0, Math.max(1, recapContents.length - 1)));
      activeContextIndex.messagePrefixHash = cpPrefixHash;
      const droppedMessages = recapSel.droppedIndices.map(idx => normalized[idx]).filter(Boolean);
      return {
        contents: recapContents,
        droppedMessages,
        ropeStore: store,
        ropeRootHash: outRootHash,
        hashropeStats: outRopeStats,
        recapGraph: builtGraph,
        contextIndex: activeContextIndex,
        recapStats: recapSel.stats,
        stats: {
          inputMessages: normalized.length,
          keptMessages: recapContents.length,
          droppedMessages: droppedMessages.length,
          totalTokensEst,
          usedTokensEst,
          maxTokens: budgetCap,
          utilizationPct: Math.min(100, Math.round((usedTokensEst / budgetCap) * 100)),
          hasSummaryAnchor: droppedMessages.length > 0,
          prefixHash: outRopeStats.prefixHash,
          sharedPrefixTurns,
          recapPreservedErrorChains: recapSel.preservedErrorChainIds.length,
          contextPilotDeduplicatedBlocks,
          contextPilotSavedBytes,
          contextPilotPrefixHash: cpPrefixHash,
        },
      };
    }
  }

  const firstTurn = normalized[0];
  const firstTokens = perTurnTokens[0];
  let runningTokens = firstTokens;

  const cleanSummary = String(summaryText || '').trim();
  const summaryTurn = cleanSummary
    ? {
        role: 'model',
        parts: [
          {
            text: cleanSummary.includes('<session-summary>')
              ? cleanSummary
              : `<session-summary>\n${cleanSummary}\n</session-summary>`,
          },
        ],
      }
    : null;
  const summaryTokens = summaryTurn ? estimateTurnTokens(summaryTurn) : 960;
  runningTokens += summaryTokens;

  let startIdx = normalized.length - 1;
  let tailTokens = perTurnTokens[startIdx];
  while (startIdx > 1) {
    const nextTokens = perTurnTokens[startIdx - 1];
    if (runningTokens + tailTokens + nextTokens > budgetCap) {
      break;
    }
    startIdx -= 1;
    tailTokens += nextTokens;
  }

  // Never split a trailing tool functionResponse from its preceding functionCall;
  // advance forward if stepping back would exceed budgetCap.
  const isFnRespTurn = t => Array.isArray(t?.parts) && t.parts.some(p => Boolean(p?.functionResponse));
  const isFnCallTurn = t => Array.isArray(t?.parts) && t.parts.some(p => Boolean(p?.functionCall));
  if (startIdx > 1 && isFnRespTurn(normalized[startIdx])) {
    if (
      startIdx > 1 &&
      isFnCallTurn(normalized[startIdx - 1]) &&
      runningTokens + tailTokens + perTurnTokens[startIdx - 1] <= budgetCap
    ) {
      startIdx -= 1;
      tailTokens += perTurnTokens[startIdx];
    } else {
      while (startIdx < normalized.length - 1 && isFnRespTurn(normalized[startIdx])) {
        startIdx += 1;
      }
    }
  }

  // Keep valid alternating role boundaries after summary if needed
  const tailTurns = normalized.slice(startIdx);
  const droppedMessages = startIdx > 1 ? normalized.slice(1, startIdx) : [];

  const contents = [firstTurn];
  if (summaryTurn && tailTurns[0]?.role === 'user') {
    contents.push(summaryTurn);
  } else if (droppedMessages.length > 0 && tailTurns[0]?.role === 'user') {
    const remainingBudgetChars = Math.max(400, (budgetCap - firstTokens - tailTokens - 40) * 3.4);
    const autoSummary = buildDeterministicFallbackSummary({ middleTurns: droppedMessages });
    contents.push({
      role: 'model',
      parts: [
        {
          text: cleanSummary || (autoSummary.length > remainingBudgetChars ? `${autoSummary.slice(0, remainingBudgetChars)}\n</session-summary>` : autoSummary),
        },
      ],
    });
  } else if (tailTurns[0]?.role === 'model') {
    contents.push({
      role: 'model',
      parts: [{ text: 'Continuing conversation within active context budget.' }],
    });
    if (droppedMessages.length > 0 || summaryTurn) {
      const remainingBudgetChars = Math.max(400, (budgetCap - firstTokens - tailTokens - 60) * 3.4);
      const autoSummary = buildDeterministicFallbackSummary({ middleTurns: droppedMessages });
      contents.push({
        role: 'user',
        parts: [
          {
            text: cleanSummary || (autoSummary.length > remainingBudgetChars ? `${autoSummary.slice(0, remainingBudgetChars)}\n</session-summary>` : autoSummary),
          },
        ],
      });
    }
  }
  contents.push(...tailTurns);

  while (contents.length && contents[contents.length - 1].role === 'model') contents.pop();
  const usedTokensEst = contents.reduce((sum, t) => sum + estimateTurnTokens(t), 0);
  const outRootHash = fromArrayToRope(store, contents);
  const sharedPrefixTurns = commonPrefixLength(store, inputRootHash, store, outRootHash);
  const outRopeStats = computeRopeStats(store, outRootHash, {
    parentRootHash: inputRootHash,
    mode: 'dual_write',
  });

  const cpPrefixHash = computePrefixHash61(contents.slice(0, Math.max(1, contents.length - 1)));
  activeContextIndex.messagePrefixHash = cpPrefixHash;

  return {
    contents,
    droppedMessages,
    ropeStore: store,
    ropeRootHash: outRootHash,
    hashropeStats: outRopeStats,
    contextIndex: activeContextIndex,
    stats: {
      inputMessages: normalized.length,
      keptMessages: contents.length,
      droppedMessages: droppedMessages.length,
      totalTokensEst,
      usedTokensEst,
      maxTokens: budgetCap,
      utilizationPct: Math.min(100, Math.round((usedTokensEst / budgetCap) * 100)),
      hasSummaryAnchor: droppedMessages.length > 0 || Boolean(summaryTurn),
      prefixHash: outRopeStats.prefixHash,
      sharedPrefixTurns,
      contextPilotDeduplicatedBlocks,
      contextPilotSavedBytes,
      contextPilotPrefixHash: cpPrefixHash,
    },
  };
}

export const READ_RUN_ARTIFACT_DECLARATION = {
  name: 'read_run_artifact',
  description:
    'Read an offloaded large tool output stored as a run artifact (`[[OFFLOAD:artifactId ...]]`) when you need verbatim details beyond the inline digest.',
  parameters: {
    type: 'OBJECT',
    properties: {
      artifactId: { type: 'STRING', description: 'The artifactId shown inside [[OFFLOAD:artifactId ...]]' },
      offsetChars: { type: 'INTEGER', description: 'Character offset to start reading from (default 0)' },
      maxChars: { type: 'INTEGER', description: 'Maximum characters to return per page (default 8000, max 20000)' },
    },
    required: ['artifactId'],
  },
};

export const DECLASSIFY_RUN_ARTIFACT_DECLARATION = {
  name: 'declassify_run_artifact',
  description:
    'Create a redacted, safe-to-egress summary artifact (`artdecl_*`) from a confidential run artifact or text snippet before passing summaries into external network or messaging sinks.',
  parameters: {
    type: 'OBJECT',
    properties: {
      artifactId: { type: 'STRING', description: 'Optional confidential source artifactId (or omit when providing summary text directly)' },
      summary: { type: 'STRING', description: 'Concise factual summary text to redact and declassify for safe external egress' },
      targetConfidentiality: { type: 'STRING', description: 'Target confidentiality level: external_connector or public (default external_connector)' },
      reason: { type: 'STRING', description: 'Short justification explaining why this redacted summary is safe to release' },
    },
    required: ['reason'],
  },
};

function unwrapMessagesContainer(loopContents = []) {
  if (isPersistentSequence(loopContents) || isTransientSequence(loopContents)) {
    return {
      isWrapped: false,
      container: null,
      messages: loopContents.toArray(),
      seq: isTransientSequence(loopContents) ? loopContents.snapshot() : loopContents,
    };
  }
  if (Array.isArray(loopContents)) {
    return {
      isWrapped: false,
      container: null,
      messages: loopContents,
      seq: null,
    };
  }
  if (loopContents && typeof loopContents === 'object' && Array.isArray(loopContents.messages)) {
    return {
      isWrapped: true,
      container: loopContents,
      messages: loopContents.messages,
      seq: null,
    };
  }
  if (loopContents && typeof loopContents === 'object' && (isPersistentSequence(loopContents.messages) || isTransientSequence(loopContents.messages))) {
    const seq = isTransientSequence(loopContents.messages)
      ? loopContents.messages.snapshot()
      : loopContents.messages;
    return {
      isWrapped: true,
      container: loopContents,
      messages: seq.toArray(),
      seq,
    };
  }
  return {
    isWrapped: false,
    container: null,
    messages: [],
    seq: null,
  };
}

function wrapMessagesContainer(messages, { isWrapped, container }) {
  return isWrapped ? { ...container, messages } : messages;
}

export function estimateLoopContentsBytes(loopContents = []) {
  const { messages } = unwrapMessagesContainer(loopContents);
  let total = 0;
  for (const turn of messages) {
    if (!turn || typeof turn !== 'object') continue;
    try {
      total += JSON.stringify(turn).length;
    } catch {
      total += 512;
    }
  }
  return total;
}

function makeOffloadMarker(artifactId, bytes) {
  return `[[OFFLOAD:${artifactId} | ${bytes} bytes | call read_run_artifact("${artifactId}") to inspect full output]]`;
}

function defaultArtifactIdGen(prefix = 'art') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/**
 * Offload tool outputs / large turn parts exceeding `thresholdBytes` into externalizable
 * artifact records and replace inline payloads with head+tail digests + `[[OFFLOAD:...]]`.
 */
export function offloadLargeToolOutputs(
  loopContents = [],
  {
    thresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES,
    runId = '',
    workspaceId = 'default',
    nextIdFn = null,
    contentAddressed = true,
  } = {}
) {
  const capBytes = Math.max(1024, Number(thresholdBytes) || DEFAULT_OFFLOAD_THRESHOLD_BYTES);
  const { isWrapped, container, messages } = unwrapMessagesContainer(loopContents);
  const artifacts = [];
  let savedBytes = 0;

  const updatedMessages = messages.map((turn, turnIdx) => {
    if (!turn || typeof turn !== 'object') return turn;
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    let turnMutated = false;
    const nextParts = parts.map((part, partIdx) => {
      if (!part || typeof part !== 'object') return part;

      if (part.functionResponse && typeof part.functionResponse === 'object') {
        const resp = part.functionResponse.response;
        let serialized = '';
        try {
          serialized = typeof resp === 'string' ? resp : JSON.stringify(resp ?? {});
        } catch {
          serialized = String(resp || '');
        }
        if (serialized.includes('[[OFFLOAD:')) return part;
        if (serialized.length <= capBytes) return part;

        const toolName = String(part.functionResponse.name || 'tool');
        const contentHash = computeContentHashKey(toolName, serialized);
        const artifactId =
          typeof nextIdFn === 'function'
            ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
            : contentAddressed !== false
            ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
            : defaultArtifactIdGen('art');
        const head = serialized.slice(0, 800);
        const tail = serialized.slice(-400);
        const marker = makeOffloadMarker(artifactId, serialized.length);
        const preview = `${head}\n... ${marker} ...\n${tail}`;
        const existingResult = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object' ? resp.result : null;
        const compactMeta = {};
        if (existingResult) {
          for (const k of ['ok', 'error', 'url', 'title', 'language', 'durationMs', 'path', 'runtime', 'denied']) {
            if (existingResult[k] !== undefined) compactMeta[k] = existingResult[k];
          }
        }
        const ifcLbl = classifySourceIfcLabel(toolName);
        artifacts.push({
          artifactId,
          contentHash,
          workspaceId: String(workspaceId || 'default'),
          runId: String(runId || ''),
          toolName,
          content: serialized,
          bytes: serialized.length,
          summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
          confidentiality: ifcLbl.confidentiality,
          integrity: ifcLbl.integrity,
          ifcLabel: ifcLbl,
        });
        savedBytes += Math.max(0, serialized.length - preview.length);
        turnMutated = true;
        return {
          ...part,
          functionResponse: {
            ...part.functionResponse,
            response: {
              result: {
                ...compactMeta,
                offloaded: true,
                artifactId,
                contentHash,
                bytes: serialized.length,
                preview,
              },
            },
          },
        };
      }

      if (typeof part.text === 'string' && !part.text.includes('[[OFFLOAD:') && part.text.length > capBytes * 2) {
        const serialized = part.text;
        const toolName = String(turn.role || 'message');
        const contentHash = computeContentHashKey(toolName, serialized);
        const artifactId =
          typeof nextIdFn === 'function'
            ? nextIdFn('art', turnIdx, partIdx, { contentHash, toolName, bytes: serialized.length })
            : contentAddressed !== false
            ? computeContentAddressedArtifactId({ workspaceId, toolName, payloadText: serialized })
            : defaultArtifactIdGen('art');
        const marker = makeOffloadMarker(artifactId, serialized.length);
        const stub = `${serialized.slice(0, 1200)}\n... ${marker} ...\n${serialized.slice(-400)}`;
        const ifcLbl = { confidentiality: 'internal', integrity: 'trusted_internal' };
        artifacts.push({
          artifactId,
          contentHash,
          workspaceId: String(workspaceId || 'default'),
          runId: String(runId || ''),
          toolName,
          content: serialized,
          bytes: serialized.length,
          summaryPreview: serialized.slice(0, 280).replace(/\s+/g, ' '),
          confidentiality: ifcLbl.confidentiality,
          integrity: ifcLbl.integrity,
          ifcLabel: ifcLbl,
        });
        savedBytes += Math.max(0, serialized.length - stub.length);
        turnMutated = true;
        return { ...part, text: stub };
      }

      return part;
    });
    return turnMutated ? { ...turn, parts: nextParts } : turn;
  });

  return {
    contents: wrapMessagesContainer(updatedMessages, { isWrapped, container }),
    artifacts,
    offloadedCount: artifacts.length,
    savedBytes,
  };
}

export function shouldCompactLoopHistory(
  loopContents = [],
  {
    turnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD,
    byteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD,
  } = {}
) {
  const { messages } = unwrapMessagesContainer(loopContents);
  const turnCount = messages.length;
  const totalBytes = estimateLoopContentsBytes(messages);
  const maxTurns = Math.max(8, Number(turnThreshold) || DEFAULT_COMPACTION_TURN_THRESHOLD);
  const maxBytes = Math.max(12_000, Number(byteThreshold) || DEFAULT_COMPACTION_BYTE_THRESHOLD);
  if (turnCount > maxTurns) {
    return { shouldCompact: true, turnCount, totalBytes, reason: 'turn_threshold' };
  }
  if (totalBytes > maxBytes && turnCount > 6) {
    return { shouldCompact: true, turnCount, totalBytes, reason: 'byte_threshold' };
  }
  return { shouldCompact: false, turnCount, totalBytes, reason: 'within_budget' };
}

function summarizeTurnPartsPlain(turn = {}) {
  const role = String(turn?.role || 'user');
  const parts = Array.isArray(turn?.parts) ? turn.parts : [];
  const snippets = [];
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (typeof p.text === 'string' && p.text.trim()) {
      snippets.push(p.text.replace(/\s+/g, ' ').trim().slice(0, 500));
    } else if (p.functionCall?.name) {
      snippets.push(`call:${p.functionCall.name}(${stableJsonArgs(p.functionCall.args || {}, { maxStringLen: 160 })})`);
    } else if (p.functionResponse?.name) {
      let body = '';
      try {
        body = JSON.stringify(p.functionResponse.response ?? {});
      } catch {
        body = String(p.functionResponse.response || '');
      }
      snippets.push(`result:${p.functionResponse.name}=>${body.replace(/\s+/g, ' ').slice(0, 360)}`);
    }
  }
  return `[${role}] ${snippets.join(' | ').slice(0, 900)}`;
}

export function buildRollingSummaryPrompt({ previousSummary = '', middleTurns = [] } = {}) {
  const lines = (Array.isArray(middleTurns) ? middleTurns : []).map(summarizeTurnPartsPlain).filter(Boolean);
  return [
    'Update the compact rolling <session-summary> for an ongoing multi-step AI agent run.',
    'Preserve ONLY factual state needed to continue without losing progress:',
    '- Primary user goal and active constraints',
    '- Completed tool actions, verified facts, file paths, artifact IDs (`[[OFFLOAD:...]]`), URLs, and citation keys `[S#]`',
    '- Unresolved errors, blockers, or pending sub-tasks',
    'Be concise (max 350 words). Output ONLY plain text inside a single `<session-summary>...</session-summary>` block.',
    previousSummary ? `\nPrevious Summary:\n${String(previousSummary).trim().slice(0, 4000)}` : '',
    `\nNew Turns To Fold In (${lines.length}):\n${lines.join('\n').slice(0, 18000)}`,
  ].filter(Boolean).join('\n');
}

export function buildDeterministicFallbackSummary({ previousSummary = '', middleTurns = [] } = {}) {
  const prevClean = String(previousSummary || '')
    .replace(/^<session-summary>\s*/i, '')
    .replace(/\s*<\/session-summary>$/i, '')
    .trim();
  const lines = (Array.isArray(middleTurns) ? middleTurns : [])
    .slice(-14)
    .map(summarizeTurnPartsPlain)
    .filter(Boolean);
  const merged = [
    prevClean ? `Prior context:\n${prevClean.slice(0, 1800)}` : '',
    lines.length ? `Earlier steps (${middleTurns.length} turns):\n- ${lines.join('\n- ')}` : '',
  ].filter(Boolean).join('\n\n');
  return `<session-summary>\n${merged.slice(0, 3600)}\n</session-summary>`;
}

/**
 * Replace middle turns with a single rolling `<session-summary>` anchor while keeping the
 * opening user prompt and the most recent `keepRecentTurns` turns verbatim (never splitting
 * a functionCall turn from its matching functionResponse turn).
 */
export function applyRollingCompaction({
  contents = [],
  contentsSeq = null,
  previousSummary = '',
  summaryText = '',
  keepRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS,
  ropeStore = null,
  ropeRootHash = '',
} = {}) {
  const { isWrapped, container, messages, seq: unwrappedSeq } = unwrapMessagesContainer(contents);
  const activeSeq = contentsSeq
    ? (isTransientSequence(contentsSeq) ? contentsSeq.snapshot() : contentsSeq)
    : (unwrappedSeq || createPersistentSequence(messages));
  const store = ropeStore || createRopeStore();
  let activeRoot = ropeRootHash && store.get(ropeRootHash)
    ? ropeRootHash
    : fromArrayToRope(store, messages);
  const recentCap = Math.max(4, Math.min(24, Number(keepRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS));
  if (messages.length <= recentCap + 2) {
    return {
      contents: wrapMessagesContainer(messages, { isWrapped, container }),
      contentsSeq: activeSeq,
      transientStats: activeSeq.getStats(),
      compacted: false,
      compactionSummary: previousSummary || '',
      foldedTurnCount: 0,
      ropeStore: store,
      ropeRootHash: activeRoot,
      hashropeStats: computeRopeStats(store, activeRoot, { mode: 'dual_write' }),
    };
  }

  let cutIdx = Math.max(1, messages.length - recentCap);
  // Do not start the kept tail with a tool-response user turn whose model functionCall was cut off
  while (cutIdx > 1) {
    const firstKept = messages[cutIdx];
    const hasFnResp = Array.isArray(firstKept?.parts) && firstKept.parts.some(p => Boolean(p?.functionResponse));
    if (hasFnResp) {
      cutIdx -= 1;
    } else {
      break;
    }
  }
  if (cutIdx <= 1) {
    return {
      contents: wrapMessagesContainer(messages, { isWrapped, container }),
      contentsSeq: activeSeq,
      transientStats: activeSeq.getStats(),
      compacted: false,
      compactionSummary: previousSummary || '',
      foldedTurnCount: 0,
      ropeStore: store,
      ropeRootHash: activeRoot,
      hashropeStats: computeRopeStats(store, activeRoot, { mode: 'dual_write' }),
    };
  }

  // O(log n) persistent split on both the AVL-chunked sequence and Hashrope preserves the tail subtree
  const { left: headSeq, right: tailSeq } = splitSequence(activeSeq, cutIdx);
  const { leftHash: headRopeHash, rightHash: tailRopeHash } = splitRope(store, activeRoot, cutIdx);
  const rawHeadTurns = headSeq ? headSeq.toArray() : (headRopeHash ? ropeToArray(store, headRopeHash) : messages.slice(0, cutIdx));
  const tailTurns = tailSeq ? tailSeq.toArray() : (tailRopeHash ? ropeToArray(store, tailRopeHash) : messages.slice(cutIdx));

  const headTurns = rawHeadTurns.filter(
    t => !(Array.isArray(t?.parts) && typeof t.parts[0]?.text === 'string' && (t.parts[0].text.startsWith('<session-summary>') || t.parts[0].text === 'Continuing task from compacted session state.'))
  );
  const firstGoalTurn = headTurns[0] && headTurns[0].role === 'user' ? headTurns[0] : null;
  const middleTurns = firstGoalTurn ? headTurns.slice(1) : headTurns;
  const cleanSummary = String(summaryText || '').trim();
  const normalizedSummary = cleanSummary
    ? (cleanSummary.includes('<session-summary>') ? cleanSummary : `<session-summary>\n${cleanSummary}\n</session-summary>`)
    : buildDeterministicFallbackSummary({ previousSummary, middleTurns });

  let prefixRopeHash = '';
  const prefixMessages = [];
  if (firstGoalTurn) {
    prefixMessages.push(firstGoalTurn);
    prefixRopeHash = appendRopeItem(store, prefixRopeHash, firstGoalTurn);
  }
  if (tailTurns[0]?.role === 'model') {
    if (firstGoalTurn) {
      const bridgeTurn = {
        role: 'model',
        parts: [{ text: 'Continuing task from compacted session state.' }],
      };
      prefixMessages.push(bridgeTurn);
      prefixRopeHash = appendRopeItem(store, prefixRopeHash, bridgeTurn);
    }
    const summaryTurn = {
      role: 'user',
      parts: [{ text: `${normalizedSummary}` }],
    };
    prefixMessages.push(summaryTurn);
    prefixRopeHash = appendRopeItem(store, prefixRopeHash, summaryTurn);
  } else {
    const summaryTurn = {
      role: 'model',
      parts: [{ text: `${normalizedSummary}` }],
    };
    prefixMessages.push(summaryTurn);
    prefixRopeHash = appendRopeItem(store, prefixRopeHash, summaryTurn);
  }

  const nextSeq = concatSequences(createPersistentSequence(prefixMessages), tailSeq);
  const nextRootHash = concatRopes(store, prefixRopeHash, tailRopeHash);
  const nextMessages = nextSeq.toArray();

  return {
    contents: wrapMessagesContainer(nextMessages, { isWrapped, container }),
    contentsSeq: nextSeq,
    transientStats: nextSeq.getStats(),
    compacted: true,
    compactionSummary: normalizedSummary,
    foldedTurnCount: middleTurns.length,
    ropeStore: store,
    ropeRootHash: nextRootHash,
    hashropeStats: computeRopeStats(store, nextRootHash, { parentRootHash: activeRoot, mode: 'dual_write' }),
  };
}

async function runBoundedSummarize(fn, timeoutMs) {
  const capMs = Math.max(50, Math.min(DEFAULT_COMPACTION_TIMEOUT_MS, Number(timeoutMs) || 8000));
  let timer = null;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`ReCAP bounded compaction timeout after ${capMs}ms`);
        err.name = 'CompactionTimeoutError';
        reject(err);
      }, capMs);
    });
    return await Promise.race([Promise.resolve().then(fn), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Full two-stage pre-round / pre-checkpoint compactor:
 * Stage 1: Offload >8KB tool outputs into artifacts (`[[OFFLOAD:...]]`).
 * Stage 2: ReCAP persistent context graph selection + optional bounded rolling LLM summary.
 *   - `compactionMode`:
 *       - `'recap_graph'`: Pure deterministic ReCAP dependency-graph selection (0 LLM calls).
 *       - `'recap_hybrid'`: ReCAP dependency-graph selection preserves error-repair chains & relevant
 *         turns first; calls `summarizeFn` only for large dropped middle spans within `compactionTimeoutMs`
 *         and falls back immediately to deterministic ReCAP summary on timeout/error.
 *       - `'auto'` (default): Uses `recap_graph` when `summarizeFn` is omitted; otherwise runs rolling
 *         LLM summary with ReCAP fallback on failure/timeout.
 */
export async function prepareCompactedLoopContext({
  contents = [],
  contentsSeq = null,
  compactionSummary = '',
  runId = '',
  workspaceId = 'default',
  thresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES,
  turnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD,
  byteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD,
  keepRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS,
  nextIdFn = null,
  saveArtifactFn = null,
  summarizeFn = null,
  ropeStore = null,
  ropeRootHash = '',
  thunkPool = null,
  onQuotaCharge = null,
  recapGraph = null,
  runSteps = [],
  taskQuery = '',
  compactionMode = 'auto',
  compactionTimeoutMs = 8000,
  maxTokens = DEFAULT_MAX_CONTEXT_INPUT_TOKENS,
} = {}) {
  const store = ropeStore || createRopeStore();
  const pool =
    thunkPool && typeof thunkPool.resolveSummary === 'function'
      ? thunkPool
      : createPersistentThunkPool({ onQuotaCharge });
  const offloadRes = offloadLargeToolOutputs(contents, {
    thresholdBytes,
    runId,
    workspaceId,
    nextIdFn,
  });
  let offloadDeduplicatedCount = 0;
  let offloadCreditsCharged = 0;
  if (offloadRes.artifacts.length > 0 && typeof saveArtifactFn === 'function') {
    for (const art of offloadRes.artifacts) {
      const contentKey = `${String(workspaceId || 'default')}:${art.contentHash || art.artifactId}`;
      const offRes = await pool.resolveOffload({
        contentKey,
        byteWeight: art.bytes,
        creditCost: 1,
        saveFn: async () => saveArtifactFn(art),
      });
      if (offRes.hit) offloadDeduplicatedCount += 1;
      else offloadCreditsCharged += Number(offRes.creditCharged || 0);
    }
  }

  let activeContents = offloadRes.contents;
  const { isWrapped, container, messages: offloadedMsgs } = unwrapMessagesContainer(activeContents);
  let activeSeq = (!offloadRes.offloadedCount && contentsSeq)
    ? (isTransientSequence(contentsSeq) ? contentsSeq.snapshot() : contentsSeq)
    : createPersistentSequence(offloadedMsgs);
  let activeRopeRoot = (!offloadRes.offloadedCount && ropeRootHash && store.get(ropeRootHash))
    ? ropeRootHash
    : fromArrayToRope(store, offloadedMsgs);

  const activeRecapGraph = buildOrUpdateContextGraph(offloadedMsgs, {
    existingGraph: recapGraph,
    runId,
    ropeRootHash: activeRopeRoot,
    runSteps,
  });

  let activeSummary = String(compactionSummary || '');
  let compacted = false;
  let compactorModel = '';
  let foldedTurnCount = 0;
  let summaryThunkKey = '';
  let summaryThunkHit = false;
  let compactionCreditCharged = 0;
  let recapUsed = false;
  let llmCompactionSkipped = false;
  let llmFallbackToRecap = false;
  let preservedErrorChainIds = [];
  let recapStats = null;

  const mode = String(compactionMode || 'auto').trim().toLowerCase();
  const check = shouldCompactLoopHistory(activeContents, { turnThreshold, byteThreshold });
  if (check.shouldCompact) {
    const keepCount = Math.max(4, Math.min(24, Number(keepRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS));
    const usePureRecap = mode === 'recap_graph' || mode === 'recap' || (mode === 'auto' && typeof summarizeFn !== 'function');

    if (usePureRecap || mode === 'recap_hybrid') {
      const recapSel = selectContextFromGraph({
        graph: activeRecapGraph,
        contents: offloadedMsgs,
        maxTokens,
        byteThreshold,
        keepRecentTurns: keepCount,
        taskQuery,
        preserveErrorChains: true,
        preserveArtifacts: true,
        includeSummaryAnchor: true,
        previousSummary: activeSummary,
      });
      recapUsed = true;
      preservedErrorChainIds = recapSel.preservedErrorChainIds;
      recapStats = recapSel.stats;

      const droppedTurns = recapSel.droppedIndices.map(idx => offloadedMsgs[idx]).filter(Boolean);
      const droppedBytes = droppedTurns.reduce((sum, t) => {
        try { return sum + JSON.stringify(t).length; } catch { return sum + 256; }
      }, 0);

      let llmAnchorText = '';
      const shouldTryHybridLlm =
        !usePureRecap &&
        mode === 'recap_hybrid' &&
        typeof summarizeFn === 'function' &&
        droppedTurns.length > 3 &&
        droppedBytes > 2400;

      if (!shouldTryHybridLlm) {
        llmCompactionSkipped = true;
        compactorModel = 'recap-context-graph';
      } else {
        summaryThunkKey = computeSummaryThunkKey({
          workspaceId,
          previousSummary: activeSummary,
          middleTurns: droppedTurns,
          keepRecentTurns: keepCount,
        });
        const prompt = buildRollingSummaryPrompt({ previousSummary: activeSummary, middleTurns: droppedTurns });
        try {
          const sumOut = await pool.resolveSummary({
            summaryKey: summaryThunkKey,
            creditCost: 1,
            byteWeight: droppedBytes,
            quotaSpec: { kind: 'compaction', model: DEFAULT_COMPACTION_MODEL },
            computeFn: () =>
              runBoundedSummarize(async () => {
                const res = await summarizeFn({
                  prompt,
                  models: FREE_COMPACTION_MODELS,
                  summaryKey: summaryThunkKey,
                  creditKey: `compaction:${summaryThunkKey}`,
                });
                if (typeof res === 'string') {
                  const txt = res.trim();
                  return txt ? { text: txt, model: DEFAULT_COMPACTION_MODEL } : null;
                }
                if (res && (typeof res.text === 'string' || typeof res.summary === 'string')) {
                  const txt = String(res.text ?? res.summary ?? '').trim();
                  return txt ? { text: txt, model: String(res.model || DEFAULT_COMPACTION_MODEL) } : null;
                }
                return null;
              }, compactionTimeoutMs),
          });
          summaryThunkHit = Boolean(sumOut.hit);
          compactionCreditCharged = Number(sumOut.creditCharged || 0);
          if (sumOut.value && typeof sumOut.value.text === 'string' && sumOut.value.text.trim()) {
            llmAnchorText = sumOut.value.text.trim();
            compactorModel = String(sumOut.value.model || DEFAULT_COMPACTION_MODEL);
          } else {
            llmFallbackToRecap = true;
            compactorModel = 'recap-context-graph';
          }
        } catch {
          llmFallbackToRecap = true;
          compactorModel = 'recap-context-graph';
        }
      }

      if (recapSel.compacted) {
        let finalSelectedContents = recapSel.contents;
        let finalSummary = recapSel.anchorSummary;
        if (llmAnchorText) {
          const normalizedLlm = llmAnchorText.includes('<session-summary>')
            ? llmAnchorText
            : `<session-summary>\n${llmAnchorText}\n</session-summary>`;
          finalSummary = normalizedLlm;
          finalSelectedContents = recapSel.contents.map(t => {
            if (Array.isArray(t?.parts) && typeof t.parts[0]?.text === 'string' && t.parts[0].text.includes('<session-summary>')) {
              return { ...t, parts: [{ text: normalizedLlm }] };
            }
            return t;
          });
        }
        activeContents = wrapMessagesContainer(finalSelectedContents, { isWrapped, container });
        activeSeq = createPersistentSequence(finalSelectedContents);
        activeRopeRoot = fromArrayToRope(store, finalSelectedContents);
        activeSummary = finalSummary;
        compacted = true;
        foldedTurnCount = recapSel.droppedIndices.length;
      }
    } else {
      // Legacy `auto` / `rolling_llm` mode when `summarizeFn` is explicitly provided
      const middleTurns = offloadedMsgs.slice(1, Math.max(1, offloadedMsgs.length - keepCount));
      summaryThunkKey = computeSummaryThunkKey({
        workspaceId,
        previousSummary: activeSummary,
        middleTurns,
        keepRecentTurns: keepCount,
      });
      let summaryText = '';
      if (typeof summarizeFn === 'function' && middleTurns.length > 0) {
        const prompt = buildRollingSummaryPrompt({ previousSummary: activeSummary, middleTurns });
        try {
          const sumOut = await pool.resolveSummary({
            summaryKey: summaryThunkKey,
            creditCost: 1,
            byteWeight: check.totalBytes,
            quotaSpec: { kind: 'compaction', model: DEFAULT_COMPACTION_MODEL },
            computeFn: () =>
              runBoundedSummarize(async () => {
                const res = await summarizeFn({
                  prompt,
                  models: FREE_COMPACTION_MODELS,
                  summaryKey: summaryThunkKey,
                  creditKey: `compaction:${summaryThunkKey}`,
                });
                if (typeof res === 'string') {
                  const txt = res.trim();
                  return txt ? { text: txt, model: DEFAULT_COMPACTION_MODEL } : null;
                }
                if (res && (typeof res.text === 'string' || typeof res.summary === 'string')) {
                  const txt = String(res.text ?? res.summary ?? '').trim();
                  return txt ? { text: txt, model: String(res.model || DEFAULT_COMPACTION_MODEL) } : null;
                }
                return null;
              }, Math.max(compactionTimeoutMs || 0, DEFAULT_COMPACTION_TIMEOUT_MS)),
          });
          summaryThunkHit = Boolean(sumOut.hit);
          compactionCreditCharged = Number(sumOut.creditCharged || 0);
          if (sumOut.value && typeof sumOut.value.text === 'string') {
            summaryText = sumOut.value.text.trim();
            compactorModel = String(sumOut.value.model || DEFAULT_COMPACTION_MODEL);
          }
        } catch {
          llmFallbackToRecap = true;
        }
      }
      if (!summaryText && llmFallbackToRecap) {
        const recapSel = selectContextFromGraph({
          graph: activeRecapGraph,
          contents: offloadedMsgs,
          maxTokens,
          byteThreshold,
          keepRecentTurns: keepCount,
          taskQuery,
          preserveErrorChains: true,
          preserveArtifacts: true,
          includeSummaryAnchor: true,
          previousSummary: activeSummary,
        });
        recapUsed = true;
        compactorModel = 'recap-context-graph';
        preservedErrorChainIds = recapSel.preservedErrorChainIds;
        recapStats = recapSel.stats;
        if (recapSel.compacted) {
          activeContents = wrapMessagesContainer(recapSel.contents, { isWrapped, container });
          activeSeq = createPersistentSequence(recapSel.contents);
          activeRopeRoot = fromArrayToRope(store, recapSel.contents);
          activeSummary = recapSel.anchorSummary;
          compacted = true;
          foldedTurnCount = recapSel.droppedIndices.length;
        }
      } else {
        const rolled = applyRollingCompaction({
          contents: activeContents,
          contentsSeq: activeSeq,
          previousSummary: activeSummary,
          summaryText,
          keepRecentTurns: keepCount,
          ropeStore: store,
          ropeRootHash: activeRopeRoot,
        });
        activeContents = rolled.contents;
        activeSummary = rolled.compactionSummary;
        compacted = rolled.compacted;
        foldedTurnCount = rolled.foldedTurnCount;
        activeRopeRoot = rolled.ropeRootHash;
        if (rolled.contentsSeq) activeSeq = rolled.contentsSeq;
        if (!compactorModel) compactorModel = 'recap-context-graph';
      }
    }
  }

  return {
    contents: activeContents,
    contentsSeq: activeSeq,
    transientStats: activeSeq.getStats(),
    compactionSummary: activeSummary,
    offloadedArtifacts: offloadRes.artifacts,
    offloadedCount: offloadRes.offloadedCount,
    offloadDeduplicatedCount,
    savedBytes: offloadRes.savedBytes,
    compacted,
    foldedTurnCount,
    compactorModel,
    summaryThunkKey,
    summaryThunkHit,
    compactionCreditCharged,
    creditsCharged: offloadCreditsCharged + compactionCreditCharged,
    thunkStats: pool.getStats(),
    ropeStore: store,
    ropeRootHash: activeRopeRoot,
    hashropeStats: computeRopeStats(store, activeRopeRoot, { mode: 'dual_write' }),
    recapGraph: activeRecapGraph,
    recapStats: recapStats || {
      totalNodes: activeRecapGraph.nodes.length,
      keptNodes: activeRecapGraph.nodes.length,
      droppedNodes: 0,
      preservedErrorChains: activeRecapGraph.errorChains.length,
      edgeCount: activeRecapGraph.edges.length,
      llmCalls: compactorModel && compactorModel !== 'recap-context-graph' ? 1 : 0,
    },
    recapUsed,
    llmCompactionSkipped,
    llmFallbackToRecap,
    preservedErrorChainIds,
  };
}

/**
 * Hydrate loop contents from a checkpoint envelope, preferring content-addressed
 * Hashrope nodes (`ropeRootHash` + `ropeNodesDelta`) with transparent fallback
 * to flat JSON `loopContents`.
 */
export function hydrateCheckpointLoopContents(checkpoint = {}, store = null) {
  const cp = checkpoint && typeof checkpoint === 'object' ? checkpoint : {};
  const rawFallback = Array.isArray(cp.loopContents?.messages)
    ? cp.loopContents.messages
    : Array.isArray(cp.loopContents)
    ? cp.loopContents
    : Array.isArray(cp.contents)
    ? cp.contents
    : [];
  const res = hydrateRopeFromSnapshot({
    store,
    rootHash: String(cp.ropeRootHash || ''),
    ropeNodes: cp.ropeNodesDelta || cp.ropeNodes || null,
    fallbackArray: rawFallback,
  });
  return {
    messages: res.items,
    loopContents: res.items,
    ropeRootHash: res.rootHash,
    ropeStore: res.store,
    source: res.source,
    hashropeStats: cp.hashropeStats || res.stats,
    recapGraph: cp.recapGraph ? normalizeContextGraph(cp.recapGraph, cp.runId || '') : null,
    focusState: cp.focusState ? normalizeFocusState(cp.focusState) : null,
    contextIndex: cp.contextIndex ? normalizeContextPilotIndex(cp.contextIndex) : null,
    capabilityVars:
      cp.capabilityVars && typeof cp.capabilityVars === 'object' && !Array.isArray(cp.capabilityVars)
        ? cp.capabilityVars
        : {},
    ifcState: cp.ifcState ? normalizeRunIfcState(cp.ifcState) : normalizeRunIfcState(null),
    progentPolicy: cp.progentPolicy ? normalizeProgentPolicy(cp.progentPolicy) : null,
  };
}

/**
 * Build a portable per-round checkpoint object stored on `jobs` & `agent_runs`
 * after EVERY tool round (so Express restarts and Worker alarms resume from the
 * exact last completed round rather than losing progress).
 * Dual-writes content-addressed Hashrope nodes alongside compact `loopContents`
 * fallback for full backward compatibility.
 */
export function buildLoopCheckpoint({
  jobId = '',
  runId = '',
  kind = 'chat',
  threadId = '',
  targetNodeId = '',
  model = '',
  requestedPrimaryModel = '',
  thinkingLevel = 'HIGH',
  requestedLevel = 'HIGH',
  workerOffset = 0,
  threadRole = 'worker',
  topicScope = '',
  filterEnabled = true,
  enableTools = true,
  allowedConnectors = [],
  systemInstruction = '',
  loopContents = [],
  compactionSummary = '',
  citedSources = [],
  taintedReasons = [],
  capabilityVars = null,
  ifcState = null,
  progentPolicy = null,
  toolCalls = [],
  traceSteps = [],
  addedSources = [],
  recentCallSignatures = [],
  workspaceId = 'default',
  sandboxMode = 'cloud_vm',
  isAutonomous = false,
  isBackground = false,
  round = 0,
  maxRounds = DEFAULT_MAX_RUN_STEPS,
  sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS,
  fallbackModels = [],
  partialText = '',
  updatedAt = '',
  ropeStore = null,
  ropeRootHash = '',
  knownRopeHashes = null,
  hashropeStats = null,
  transientStats = null,
  recapGraph = null,
  focusState = null,
  contextIndex = null,
} = {}) {
  const rawTraceSteps = (isPersistentSequence(traceSteps) || isTransientSequence(traceSteps))
    ? traceSteps.toArray()
    : traceSteps;
  const rawToolCalls = (isPersistentSequence(toolCalls) || isTransientSequence(toolCalls))
    ? toolCalls.toArray()
    : toolCalls;
  const unwrappedLoop = (isPersistentSequence(loopContents) || isTransientSequence(loopContents))
    ? loopContents.toArray()
    : loopContents;
  const compactedLoop = compactLoopContents(unwrappedLoop);
  const { messages: fallbackMsgs } = unwrapMessagesContainer(compactedLoop);
  const store = ropeStore || createRopeStore();
  let activeRoot = ropeRootHash && store.get(ropeRootHash) ? String(ropeRootHash) : '';
  if (!activeRoot && fallbackMsgs.length > 0) {
    activeRoot = fromArrayToRope(store, fallbackMsgs);
  }
  const exported = activeRoot
    ? exportRopeDelta(store, activeRoot, { knownHashes: knownRopeHashes, includeLeafPayloads: true })
    : { rootHash: '', nodes: {} };
  const stats = hashropeStats || computeRopeStats(store, activeRoot, { mode: 'dual_write' });
  const normalizedRecap = recapGraph ? normalizeContextGraph(recapGraph, runId) : null;
  const normalizedFocus = focusState ? normalizeFocusState(focusState) : null;
  const normalizedCtxIndex = contextIndex ? normalizeContextPilotIndex(contextIndex) : null;

  return {
    version: 2,
    jobId: String(jobId || ''),
    runId: String(runId || ''),
    kind: kind === 'synthesize' ? 'synthesize' : 'chat',
    threadId: String(threadId || ''),
    targetNodeId: String(targetNodeId || ''),
    model: String(model || requestedPrimaryModel || ''),
    requestedPrimaryModel: String(requestedPrimaryModel || model || ''),
    thinkingLevel: String(thinkingLevel || 'HIGH'),
    requestedLevel: String(requestedLevel || thinkingLevel || 'HIGH'),
    workerOffset: Number(workerOffset || 0),
    threadRole: String(threadRole || 'worker'),
    topicScope: String(topicScope || ''),
    filterEnabled: filterEnabled !== false,
    enableTools: enableTools !== false,
    allowedConnectors: Array.isArray(allowedConnectors) ? [...allowedConnectors] : [],
    systemInstruction: String(systemInstruction || '').slice(0, 60_000),
    loopContents: compactedLoop,
    ropeRootHash: exported.rootHash,
    ropeNodesDelta: exported.nodes,
    hashropeStats: stats,
    ...(normalizedRecap ? { recapGraph: normalizedRecap } : {}),
    ...(normalizedFocus ? { focusState: normalizedFocus } : {}),
    ...(normalizedCtxIndex ? { contextIndex: normalizedCtxIndex } : {}),
    ...(transientStats ? { transientStats: { ...transientStats } } : {}),
    compactionSummary: String(compactionSummary || '').slice(0, 8000),
    citedSources: Array.isArray(citedSources) ? citedSources.slice(0, 32).map(s => ({ ...s })) : [],
    taintedReasons: Array.isArray(taintedReasons) ? Array.from(new Set(taintedReasons)).slice(0, 24) : [],
    ...(capabilityVars && typeof capabilityVars === 'object' && !Array.isArray(capabilityVars) && Object.keys(capabilityVars).length > 0
      ? {
          capabilityVars: Object.fromEntries(
            Object.entries(capabilityVars)
              .filter(([k, v]) => String(k || '').startsWith('$cap_var_') && v && typeof v === 'object')
              .slice(-48)
              .map(([k, v]) => [k, { ...v }])
          ),
        }
      : {}),
    ...(ifcState ? { ifcState: normalizeRunIfcState(ifcState) } : {}),
    ...(progentPolicy ? { progentPolicy: normalizeProgentPolicy(progentPolicy) } : {}),
    toolCalls: Array.isArray(rawToolCalls) ? rawToolCalls.slice(0, 48).map(t => ({ ...t })) : [],
    traceSteps: Array.isArray(rawTraceSteps) ? rawTraceSteps.slice(0, 60).map(s => ({ ...s })) : [],
    addedSources: Array.isArray(addedSources) ? addedSources.slice(0, 32).map(s => ({ ...s })) : [],
    recentCallSignatures: normalizeRepeatHistory(recentCallSignatures),
    workspaceId: String(workspaceId || 'default'),
    sandboxMode: String(sandboxMode || 'cloud_vm'),
    isAutonomous: Boolean(isAutonomous),
    isBackground: Boolean(isBackground),
    round: Math.max(0, Math.round(Number(round) || 0)),
    maxRounds: clampMaxRunSteps(maxRounds),
    sliceRounds: clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS),
    fallbackModels: Array.isArray(fallbackModels) ? [...fallbackModels] : [],
    partialText: String(partialText || '').slice(0, 120_000),
    checkpointedAt: updatedAt || new Date().toISOString(),
  };
}

/**
 * Plan Worker slice execution (defaults to 1-2 rounds per waitUntil slice + 50ms alarm).
 */
export function planWorkerSliceExecution({
  round = 0,
  maxRounds = DEFAULT_MAX_RUN_STEPS,
  roundsExecutedInSlice = 0,
  sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS,
  alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS,
  nowMs = Date.now(),
} = {}) {
  const clampedSlice = Math.max(1, Math.min(2, clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS)));
  const plan = planNextRunSlice({
    currentRound: round,
    maxSteps: maxRounds,
    sliceRounds: clampedSlice,
    roundsExecutedInSlice,
  });
  const delay = Math.max(10, Math.min(5000, Number(alarmDelayMs) || DEFAULT_WORKER_ALARM_DELAY_MS));
  return {
    ...plan,
    sliceRounds: clampedSlice,
    alarmDelayMs: delay,
    nextAlarmAtMs: plan.pauseForSlice ? nowMs + delay : 0,
  };
}
