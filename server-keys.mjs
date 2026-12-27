export {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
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
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
  createCooldownTracker,
  planProactiveModelCascade,
  computeQuotaPressureSnapshot,
} from './web/lib/gemini-cascade-core.mjs';
export {
  createPilotBanditRouter,
  extractRoutingContextVector,
  STEP_ROLES,
  CSCR_DIM,
  DEFAULT_CSCR_CONFIG,
  classifyRoundStepRole,
  encodeStepPromptContrastive,
  createCscrRouter,
  inspectLastTurnToolSignals,
} from './web/lib/cascade-routers-core.mjs';
export {
  detectProviderForModel,
  accumulateUsageMetadata,
} from './web/lib/gemini-cascade-core.mjs';
