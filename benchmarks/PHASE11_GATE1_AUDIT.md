# Phase 11 — Gate 1 Audit Report (Immutable Baseline)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 11 — MCP Routing, Discovery & Directory (`8,595` LOC across 10 modules)
- **Baseline Artifact:** `benchmarks/phase11-gate1-report.json` (**IMMUTABLE** — never overwrite)
- **Baseline SHA-256:** `2794b521fce7f181306fc812ce980231f8cb0afacc0827250724526d174b30eb`
- **Golden Corpus:** `benchmarks/golden-corpus-phase11.json` (`24` tasks: `14` baseline-breakers, `18` local-only deterministic, `6` live Gemini pairs)
- **Live Model:** `gemini-3.5-flash-lite` (`store: false`, `thinking_level: "minimal"`, `25,000ms` hard timeout)
- **Pre-flight:** `tsc --ignoreConfig --noEmit` (0 errors) + local smoke check (`24/24` exports OK)

## 1. Module Inventory, Reach & Gate-1 Verdicts

| Module | LOC | Used / Total Exports | `% Unused` | Direct + Transitive Runtime Callers | Gate-1 Verdict | Notes |
| --- | ---: | ---: | ---: | --- | :---: | --- |
| `src/research/mcp/mcp-directory.ts` | 1,505 | 25 / 32 | 21.9% | `server-mcp.mjs`, `server-oauth-mcp.mjs`, `src/server/routes/*`, `src/web/features/tutor-mcp.ts`, `src/web/core/state.ts` (13 refs) | `FIX + RETEST` | Bug `P11-B08` (P2); >600 LOC heavy |
| `src/research/mcp/mcp-discovery.ts` | 1,473 | 4 / 12 (direct) | 66.7% | Via `mcp-core.ts` → `server-mcp.mjs`, `lib/mcp-routing-index.mjs` | `FIX + RETEST` | Bug `P11-B03` (P1); **-34.3% to -52.6% real LLM tokens**; >600 LOC & >40% unused direct exports |
| `src/research/mcp/mcp-routing.ts` | 10 | Barrel (6 re-exports) | N/A | `lib/mcp-routing-index.mjs`, `server-mcp.mjs`, `workers/worker-workspace/*` (5 refs) | `BARREL` | Exact parity with `mcp-ecosystem-routing.ts` |
| `src/research/mcp/mcp-ecosystem-routing.ts` | 966 | 6 / 6 | 0.0% | Via `mcp-core.ts` & `mcp-routing.ts` → `server-mcp.mjs`, `lib/mcp-routing-index.mjs`, workers | `FIX + RETEST` | Bug `P11-B05` (P1); **-52.6% real LLM tokens**; >600 LOC heavy |
| `src/research/mcp/mcp-automcp.ts` | 1,448 | 7 / 14 (direct) | 50.0% | Via `mcp-core.ts` → `server-mcp.mjs` (`deriveMcpToolsFromOpenApiSpec`) | `FIX + RETEST` | Bug `P11-B07` (P2); >600 LOC & 50% unused direct exports |
| `src/research/mcp/mcp-reverse-primitives.ts` | 1,245 | 16 / 19 | 15.8% | `lib/mcp-rpc-handlers.mjs`, `lib/mcp-two-way-bridge.mjs`, `server-mcp.mjs`, `src/research/agents/agent-approval-gate.ts`, `src/server/services/chat-loop-tool-call.ts`, `src/web/features/*` (9 refs) | `SIMPLIFY` | 0 Gate-1 bugs, active callers, >600 LOC heavy |
| `src/research/mcp/mcp-design.ts` | 445 | 3 / 6 (direct) | 50.0% | `lib/mcp-two-way-bridge.mjs`, `server-mcp.mjs`, `src/web/features/mcp-workbench/render-panes.ts` (5 refs) | `FIX + RETEST` | Bug `P11-B01` (P1); 50% unused direct exports |
| `src/research/mcp/mcp-eval.ts` | 550 | 7 / 8 | 12.5% | `lib/mcp-two-way-bridge.mjs`, `server-mcp.mjs`, `src/web/features/mcp-workbench/*` (7 refs) | `FIX + RETEST` | Bug `P11-B02` (P1); ≤600 LOC lean |
| `src/research/mcp/mcp-apps-ui.ts` | 892 | 8 / 10 | 20.0% | Via `mcp/index.ts` → `src/web/features/mcp-workbench/render-apps-pane.ts` (`compileMcpWebSurfaceTools`) | `FIX + RETEST` | Bug `P11-B04` (P1); >600 LOC heavy |
| `src/research/agents/index.ts` | 71 | Barrel (32 `export *`) | N/A | 31 refs across `src/server/`, `src/web/`, `web/lib/` | `BARREL` | Valid barrel re-exporting agents runtime |

*Zero modules qualify for `ARCHIVE` or `DELETE`: every non-barrel module has active direct or transitive runtime callers in `server-mcp.mjs`, `lib/mcp-*.mjs`, `workers/`, `src/server/`, or `src/web/`.*

## 2. Deterministic Suite Summary

- **Passed:** `11 / 18`
- **Failed:** `7 / 18`
- **Canonical Gate-1 Bugs (7 IDs):**

| ID | Severity | Module | Symbol | Status | Finding |
| --- | :---: | --- | --- | :---: | --- |
| `P11-B01` | **P1** | `src/research/mcp/mcp-design.ts` | `augmentMcpToolDefinition` | `open` | Artificially inflates `postDescriptionScorePct` via `Math.max(postAudit.descriptionScorePct, preAudit.descriptionScorePct + 25)`. For `"ok read-only"` → `"ok read-only."` (real pre=55, real post=55 because `\bread\b` matches `read-only`), it reported `80`. |
| `P11-B02` | **P1** | `src/research/mcp/mcp-eval.ts` | `runMcpConnectorReliabilityBenchmark:flt_transient_503_retry` | `open` | Calls `executeToolFn` without checking `connector?.enabled !== false` (unlike lines 366/378/409/499), executing disabled connectors during fault benchmarks. |
| `P11-B03` | **P1** | `src/research/mcp/mcp-discovery.ts` | `buildMcpGeminiToolDeclarations` | `open` | Non-numeric `coarseSiteLimit` (e.g. `"abc"`) produces `NaN` for `coarseCap`; `roleEligible.length > NaN` is `false`, silently disabling Stage-1 coarse-to-fine pruning across large fleets. |
| `P11-B04` | **P1** | `src/research/mcp/mcp-apps-ui.ts` | `applyDeclarativeUiAction` | `open` | In `record_mock` and `log_drill_minutes`, invalid non-numeric or boolean inputs (e.g. `score: "abc"`, `score: true`) are silently ignored or coerced to `1` while returning `{ ok: true }`. |
| `P11-B05` | **P1** | `src/research/mcp/mcp-ecosystem-routing.ts` | `analyzeMcpEcosystem` | `open` | Truthy non-array `enabledRoles` (e.g. `{}`) throws `TypeError`, and transition edge `successRate` is not clamped to `<= 1.0` (unlike `computeGraphPriorScore` in `mcp-discovery.ts`). |
| `P11-B07` | **P2** | `src/research/mcp/mcp-automcp.ts` | `resolveOpenApiRef` | `open` | Object-clone branch copies entries directly onto plain `{}` (`out[k] = ...`) without filtering `__proto__`, `constructor`, or `prototype` keys. |
| `P11-B08` | **P2** | `src/research/mcp/mcp-directory.ts` | `parseMcpRegistryServerEntry` | `open` | Truncating `connectorId` to 28 chars (`reg-${slug}.slice(0, 28)`) causes distinct registry servers sharing a 24-char prefix (e.g. `io.modelcontextprotocol/*`) to collide on `reg-io-modelcontextprotocol-`. |

*Transparency note on `P11-T08`: The Gate-1 test used `tinyFleet` with 3 tools and `topK: 3`, so `prunedCount` was `0` and the discovery meta-tool was not added (`flatTokens: 360, routedTokens: 360, savedTokens: 0`). Because this Gate-1 report is immutable, we do NOT fabricate a `P11-B06` ID retroactively; the clamping behavior (`Math.max(0, flatTokens - routedTokens)`) will be inspected honestly in Gate 2 without altering any existing API contract expectations.*

## 3. Live Gemini Paired Trials (`gemini-3.5-flash-lite`, `store: false`, `thinking_level: minimal`)

- **API Reliability:** `12 / 12 OK` (`0` errors, `0` timeouts)
- **Total Real Tokens:** `10,940` tokens (`$0.001201`)

| Task | Pair Group | Breaker? | Outcome | Module Pass / Tokens / Latency | Baseline Pass / Tokens / Latency |
| --- | --- | :---: | :---: | --- | --- |
| `P11-L01` | `rag_mcp_routing` | No | `TIE` | `true` / `589` / `942ms` | `true` / `1,188` / `1,009ms` |
| `P11-L02` | `rag_mcp_routing` | Yes | `TIE` | `true` / `562` / `2,795ms` | `true` / `1,172` / `885ms` |
| `P11-L03` | `rag_mcp_routing` | Yes | `TIE` | `true` / `515` / `5,864ms` | `true` / `1,155` / `3,924ms` |
| `P11-L04` | `schema_constraint_hints` | Yes | `TIE` | `true` / `732` / `503ms` | `true` / `1,146` / `9,294ms` |
| `P11-L05` | `schema_constraint_hints` | No | `TIE` | `true` / `792` / `16,875ms` | `true` / `1,171` / `3,931ms` |
| `P11-L06` | `schema_constraint_hints` | Yes | `TIE` | `true` / `760` / `11,008ms` | `true` / `1,158` / `3,260ms` |

- **`rag_mcp_routing` summary:** `0 W / 3 T / 0 L` accuracy (`100%` vs `100%`), **`1,666` vs `3,515` real `llmTokens` = `-52.6%` token saving** (p50 latency: `2,795ms` vs `1,009ms`, `n = 3` — latency NOT counted toward KEEP).
- **`schema_constraint_hints` summary:** `0 W / 3 T / 0 L` accuracy (`100%` vs `100%`), **`2,284` vs `3,475` real `llmTokens` = `-34.3%` token saving** (p50 latency: `11,008ms` vs `3,931ms`, `n = 3` — latency NOT counted toward KEEP).
- **Verdict Qualification:** Both live capability groups **clear the `≥25%` real `llmTokens` saving threshold with zero accuracy loss**, though accuracy alone is `INCONCLUSIVE (saturated)` on an 18-tool fleet.

## 4. Pre-Existing Unrelated Failures

- No Phase 11 unit test failures (`17/17` in `tests/mcp-*.test.mjs` and `18/18` in `src/research/mcp/*.test.ts` passed prior to edits).
- Pre-existing unrelated failure remains `PRE-05` (`tests/make-studio-core.test.mjs:34:1`, Phase 17 `catalog.ts`), tracked in `benchmarks/PREEXISTING_FAILURES.md`.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (immutable baseline written once; SHA-256 recorded above).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`N/A` in Gate 1; canonical list is `P11-B01`, `P11-B02`, `P11-B03`, `P11-B04`, `P11-B05`, `P11-B07`, `P11-B08`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` modules marked `ARCHIVE`/`DELETE`; all have active runtime callers).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **Pending Gate 2** (0% cut in Gate 1).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM-judge calls in Gate 1).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 1 only).
