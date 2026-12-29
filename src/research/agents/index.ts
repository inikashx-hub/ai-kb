/**
 * Agents & Routing domain package barrel.
 * Re-exports all agent run state, context optimization, routing, loop, harness, and proactivity cores.
 */

export * from './run-state.js';
export * from './focus-compression.js';
export * from './contextpilot.js';
export * from './recap-context-graph.js';
export * from './quota-pressure.js';
export * from './gemini-cascade.js';
export * from './proactivity.js';
export * from './agent-runtime.js';
export * from './agent-loop.js';
export * from './speculative-tool-cache.js';
export * from './managed-agent-harness.js';
export * from './iptc.js';
export * from './agentic-plan-cache.js';
export * from './sleep-time-compute.js';
export * from './agent-loop-compaction.js';
export * from './self-healing.js';
export * from './procut-pruning.js';
export * from './observation-masking.js';
export {
  FOCUS_TRIGGER_TOOL_RE,
  normalizeHarnessInputTurns,
  mergeHarnessToolDeclarations,
  estimateHarnessPromptChars,
  buildManagedLoopStepMeta,
  inferDefaultToolAccessLevel,
} from './harness-wrappers.js';
export * from './agent-approval-gate.js';
export * from './agent-preference-forks.js';
export * from './agent-prompt-runtime.js';
export * from './dtoc-placeholders.js';
export * from './gemini-usage.js';
export * from './harness-helpers.js';
export * from './harness-plan-cache.js';
export * from './harness-state-helpers.js';
export * from './harness-types.js';
export * from './loop-compaction.js';
export * from './proactivity-evpi.js';
export * from './proactivity-friction-queues.js';
export * from './proactivity-signals.js';
export * from './proactivity-triage.js';
export {
  CSCR_ROUTER_VERSION,
  CSCR_DIM,
  STEP_ROLES,
  DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES,
  DEFAULT_CSCR_CONFIG,
  l2Normalize,
  cosineSimilarity,
  inspectLastTurnToolSignals,
  classifyRoundStepRole,
  encodeStepPromptContrastive,
  createCscrRouter,
  PILOT_ROUTER_VERSION,
  PILOT_CONTEXT_DIM,
  type PilotArmDefinition,
  DEFAULT_PILOT_ARMS,
  DEFAULT_PILOT_CONFIG,
  shermanMorrisonRankOneUpdate,
  solveLinearSystem,
  invertSpdMatrix,
  normalizeModelTierInfo,
  estimateLexicalQueryHardness,
  extractRoutingContextVector,
  createPilotBanditRouter,
} from './cascade-routers.js';
export {
  type AcRouterFeedbackEntry,
  type PartialTrajectorySignals,
  type GeminiContentPart,
  type GeminiTurn,
  validateExternalBaseUrl,
  collectProviderApiKeys,
  getAvailableEscalationTargets,
  toAnthropicMessagesPayload,
  fromAnthropicResponse,
  toOpenAiChatPayload,
  fromOpenAiResponse,
  invokeExternalProvider,
  buildTaskSignature,
  extractPartialTrajectorySignals,
  createAcRouterFeedbackLog,
  evaluatePartialTrajectoryEscalation,
} from './provider-escalation.js';

