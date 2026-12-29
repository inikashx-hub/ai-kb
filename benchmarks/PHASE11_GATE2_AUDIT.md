# Phase 11 — Gate 2 Audit Report (Fix, Cleanup, Wiring & Single-User Safety)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 11 — MCP Routing, Discovery & Directory
- **Verdict:** **`SIMPLIFY_DEFERRED`** *(cannot claim `PASS` because 6 oversized active modules remain uncollapsed pending coordinated refactors)*
- **Immutable Gate-1 Baseline:** `benchmarks/phase11-gate1-report.json` (`SHA-256: 2794b521fce7f181306fc812ce980231f8cb0afacc0827250724526d174b30eb`)
- **Gate-1 Retest Report:** `benchmarks/phase11-gate1-retest-report.json` (`SHA-256: f006e69059cfb70a28e704c66e9a5b39c6246e9597c6c7e26be55269313a5432`; **`18/18` deterministic OK**, `12/12` live Gemini calls OK, `10,916` tokens, `$0.001192`)
- **Machine Report:** `benchmarks/phase11-gate2-report.json`

## 1. Physical Cleanup Verification

- `0` Phase 11 modules qualified for `ARCHIVE` or `DELETE` — every non-barrel module has active direct or transitive runtime callers in `server-mcp.mjs`, `server-oauth-mcp.mjs`, `lib/mcp-*.mjs`, `workers/worker-workspace/`, `src/server/`, or `src/web/`.
- Barrels `src/research/mcp/mcp-routing.ts` (6/6 exact re-export parity with `mcp-ecosystem-routing.ts`) and `src/research/agents/index.ts` (32 `export *` re-exports) verified intact.

## 2. Canonical Gate-1 Bug Closure

| ID | Severity | Found In | Module | Status | Fix Summary |
| --- | :---: | :---: | --- | :---: | --- |
| `P11-B01` | **P1** | Gate 1 | `src/research/mcp/mcp-design.ts` | `fixed` | `augmentMcpToolDefinition` now returns real `postAudit.descriptionScorePct` instead of inflating by `preAudit.descriptionScorePct + 25`. |
| `P11-B02` | **P1** | Gate 1 | `src/research/mcp/mcp-eval.ts` | `fixed` | `runMcpConnectorReliabilityBenchmark:flt_transient_503_retry` now checks `connector?.enabled !== false` before invoking `executeToolFn`. |
| `P11-B03` | **P1** | Gate 1 | `src/research/mcp/mcp-discovery.ts` | `fixed` | `buildMcpGeminiToolDeclarations` parses `coarseSiteLimit` and `coarseConnectorLimit` with `Number.isFinite` so non-numeric inputs never yield `NaN` and disable Stage-1 pruning. |
| `P11-B04` | **P1** | Gate 1 | `src/research/mcp/mcp-apps-ui.ts` | `fixed` | `applyDeclarativeUiAction` (`log_drill_minutes`, `record_mock`) now rejects boolean/non-finite `accuracyPct`, `maxScore`, and `score` values with `{ ok: false, error }`. |
| `P11-B05` | **P1** | Gate 1 | `src/research/mcp/mcp-ecosystem-routing.ts` | `fixed` | `analyzeMcpEcosystem` clamps transition edge `successCount <= transitionCount` and `successRate <= 1.0`, and guards `Array.isArray(c.enabledRoles)` in delegation counts. |
| `P11-B07` | **P2** | Gate 1 | `src/research/mcp/mcp-automcp.ts` | `fixed` | `resolveOpenApiRef` object-clone loop skips `__proto__`, `constructor`, and `prototype` keys. |
| `P11-B08` | **P2** | Gate 1 | `src/research/mcp/mcp-directory.ts` | `fixed` | `parseMcpRegistryServerEntry` appends a deterministic 6-char FNV-1a hex suffix when `reg-${slug}` exceeds 28 chars, eliminating prefix collisions. |

## 3. Single-User Safety Tests, Unit Suites & Quality Ratchet

- **Deterministic Safety Suite:** **`19 / 19 passed`** (`P0`: 8/8, `P1`: 8/8, `P2`: 3/3).
- **Quality Ratchet (`scripts/check-quality-ratchet.mjs`):** **`passed = true`** (zero new drift over `.quality-baseline.json`).
- **Open P0/P1 Count:** **`0`**.
- **Compiled JS (`npx tsc -p tsconfig.research.json`):** **`0` errors**.
- **Existing MCP Unit Tests:** `18/18` passed in `src/research/mcp/*.test.ts`; `36/38` passed in `tests/mcp-*.test.mjs` + `tests/server-mcp.test.mjs`. The 2 failures in `tests/server-mcp.test.mjs` (`L1794`, `L2077`) are pre-existing strict-contract test mismatches logged in `benchmarks/PREEXISTING_FAILURES.md` as `PRE-06` and `PRE-07` (unrelated to Phase 11 bug fixes).

## 4. `SIMPLIFY_DEFERRED` Justifications (No Fake Cuts)

| Module | Gate-1 LOC | Gate-2 LOC | Body Delta | Status | Active Caller Proof |
| --- | ---: | ---: | ---: | :---: | --- |
| `src/research/mcp/mcp-directory.ts` | 1,505 | 1,517 | `+12` (`+0.8%`) | `SIMPLIFY_DEFERRED` | 13 refs (`server-mcp.mjs`, `server-oauth-mcp.mjs`, `tutor-mcp.ts`, OAuth 2.1 DCR/catalog). |
| `src/research/mcp/mcp-discovery.ts` | 1,473 | 1,476 | `+3` (`+0.2%`) | `SIMPLIFY_DEFERRED` | Via `mcp-core.ts` → `server-mcp.mjs`, `lib/mcp-routing-index.mjs` (**-34.7% to -52.0% live LLM tokens**). |
| `src/research/mcp/mcp-ecosystem-routing.ts` | 966 | 966 | `0` (`0.0%`) | `SIMPLIFY_DEFERRED` | Via `mcp-core.ts` & `mcp-routing.ts` → `server-mcp.mjs`, workers (**-52.0% live LLM tokens**). |
| `src/research/mcp/mcp-automcp.ts` | 1,448 | 1,449 | `+1` (`+0.1%`) | `SIMPLIFY_DEFERRED` | Via `mcp-core.ts` → `server-mcp.mjs` (`deriveMcpToolsFromOpenApiSpec`, Express AutoMCP). |
| `src/research/mcp/mcp-reverse-primitives.ts` | 1,245 | 1,245 | `0` (`0.0%`) | `SIMPLIFY_DEFERRED` | 9 refs (`lib/mcp-rpc-handlers.mjs`, `lib/mcp-two-way-bridge.mjs`, `chat-loop-tool-call.ts`, UI approval cards). |
| `src/research/mcp/mcp-apps-ui.ts` | 892 | 903 | `+11` (`+1.2%`) | `SIMPLIFY_DEFERRED` | Via `mcp/index.ts` → `src/web/features/mcp-workbench/render-apps-pane.ts` (`compileMcpWebSurfaceTools`, srcdoc sandbox). |

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase11-gate1-report.json` untouched; SHA-256 verified).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P11-B01`, `P11-B02`, `P11-B03`, `P11-B04`, `P11-B05`, `P11-B07`, `P11-B08`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` modules marked `ARCHIVE`/`DELETE`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — marked `SIMPLIFY_DEFERRED`** (`0%` cut on 6 oversized active modules; net Phase 11 delta `+27` LOC for bug fixes).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 2 report; no LLM judge used).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 2 report; Gate 3 marked `PENDING_DOGFOOD`).
