# Pre-Existing Unrelated Failures Backlog

All three build blockers recorded during the Phase 9 audit were resolved to restore the dev server startup chain (`tsc -p tsconfig.research.json && tsc -p tsconfig.server.json && tsc -p tsconfig.web.json && node server.js`).

| ID | Phase / Area | Resolution | Status |
| --- | --- | --- | --- |
| `PRE-01` | Phase 7 (`agents`) | Removed dead `provider-escalation.js` re-export block from `src/research/agents/index.ts` (replaced by `gemini-usage.ts`, 0 callers). | Resolved |
| `PRE-02` | Phase 13 (`data`) | Repointed `src/research/data/index.ts` and `web/lib/feavl-core.mjs` to `./hashrope.js` (`createFeavlDocHistoryStore` and `createSqlFeavlDocRevisionStore`). | Resolved |
| `PRE-03` | Phase 12 (`search`) | Restored `src/research/data/search/fde-stage1.ts` from the existing compiled output and declaration file with strict TypeScript types. | Resolved |
| `PRE-04` | Phase 17 (`workspace`) | Removed 4 orphaned compiled `web/research/workspace/code-pack-connectors.*` files flagged by `verify-build.mjs`. | Resolved |
| `PRE-05` | Phase 17 (`make-studio/catalog.ts`) | Fixed via `P17-B01`: `classifyDeliverableCategory` now checks `item.isRoutineOutput !== false` so plain outbox items return `'routine'`; `tests/make-studio-core.test.mjs` passes `16/16`. | Resolved |
| `PRE-06` | Phase 11 (`tests/server-mcp.test.mjs:1794`) | Test sends `id: "rev-1"` with JSON-RPC notification `notifications/resources/updated`, which `parseReverseJsonRpcEnvelope` rightly rejects with HTTP 400 per JSON-RPC 2.0 spec. | Open (Test Stale) |
| `PRE-07` | Phase 11 (`tests/server-mcp.test.mjs:2077`) | Test sends `servers: [{ url: rootOrigin }]` (`http://127.0.0.1:...`) to `/api/mcp/auto/import-openapi`, which `deriveMcpToolsFromOpenApiSpec` rightly rejects with HTTP 400 (`allowLocalhost: false` SSRF guard). | Open (Test Stale) |
| `PRE-08` | Phase 12 (`src/research/data/search/rm3-expansion.test.ts:101`) | Confirmed orphaned test file is no longer present on disk (`rm3-expansion` was pruned per `benchmarks/SEARCH_7STEPS_NEW_AUDIT.md`). | Resolved |
| `PRE-09` | Phase 12 (`src/research/data/search/granularity-entropy.test.ts:1`) | Confirmed orphaned test file is no longer present on disk (`granularity-entropy` was pruned per `benchmarks/SEARCH_7STEPS_NEW_AUDIT.md`). | Resolved |
