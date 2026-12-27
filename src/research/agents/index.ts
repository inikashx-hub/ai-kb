/**
 * Agents & Routing domain package barrel.
 * Re-exports all agent run state, context optimization, routing, loop, harness, and proactivity cores.
 */

export * from './run-state.js';
export * from './focus-compression.js';
export * from './contextpilot.js';
export * from './recap-context-graph.js';
export * from './gemini-cascade.js';
export {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  FREE_TEXT_MODELS,
  isFreeTierGeminiModel,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  collectGeminiApiKeys,
  unwrapGeminiError,
  formatGeminiError,
  isModelUnavailableError,
  isTransientModelError,
  isModelWideOverloadError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  type CascadeAttemptStep,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
  createCooldownTracker,
  planProactiveModelCascade,
} from './gemini-cascade.js';
export * from './proactivity.js';
export * from './agent-runtime.js';
export * from './agent-loop.js';
export { DEFAULT_WORKER_ALARM_DELAY_MS } from './run-state.js';
export * from './speculative-tool-cache.js';
export * from './managed-agent-harness.js';
export * from './iptc.js';
export * from './agentic-plan-cache.js';
export * from './sleep-time-compute.js';
export * from './agent-loop-compaction.js';
export * from './self-healing.js';
export * from './procut-pruning.js';
export * from './provider-escalation.js';
export * from './observation-masking.js';
export {
  FOCUS_TRIGGER_TOOL_RE,
  normalizeHarnessInputTurns,
  mergeHarnessToolDeclarations,
  estimateHarnessPromptChars,
  buildManagedLoopStepMeta,
  inferDefaultToolAccessLevel,
} from './harness-wrappers.js';
