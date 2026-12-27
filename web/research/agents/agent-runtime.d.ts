/**
 * agent-runtime.ts
 *
 * Thin compatibility barrel re-exporting the split agent runtime domain modules:
 *   - agent-prompt-runtime.ts     (system prompt assembly, artifact/memory/wait parsing, token helpers)
 *   - agent-preference-forks.ts   (Morae preference ambiguity detection & choice resolution)
 *   - agent-approval-gate.ts      (ACRFence epoch/freshness, approval auth gate, notifications)
 *
 * Shared across server.js (Express) and workers/worker-workspace/worker.mjs (Cloudflare DO).
 */
export * from './agent-prompt-runtime.js';
export * from './agent-preference-forks.js';
export * from './agent-approval-gate.js';
//# sourceMappingURL=agent-runtime.d.ts.map