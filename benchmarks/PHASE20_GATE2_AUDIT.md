# Phase 20, Gate 2 Audit — Fix, Shrink, Real Wiring & Single-User Safety

- **Scope:** 10 Phase-20 modules (`aerosketch`, `cav-skiplist`, `permart-contree`, `persistent-thunk`, `qbat`, `tiger-graph`, `transient-seq`, `hierarchy`, `hipporag-ppr`, `misconception-hypergraph`) + wired canonical callers (`lib/edge-analytics-routes.mjs`, `workers/worker-workspace/lib/http-router-sync-and-chats.mjs`, `server-kb-tools.mjs`)
- **Status:** **PASS** — **0 P0 / 0 P1 / 0 P2 open** across all 10 Phase-20 modules and audited wiring paths
- **Gate-1 Closure:** All **17/17** Gate-1 contract bugs fixed (`1 P0`, `8 P1`, `8 P2`) and verified clean on live Gemini retest (`KEEP: 4`, `SIMPLIFY: 6`, `FIX + RETEST: 0`, `bugs: 0`).
- **Verification:** **13/13** Gate-2 safety tests (`scripts/audit-phase20-gate2.test.ts`) · **52/52** Phase-20/data suites · **47/47** `tests/search-core.test.mjs` · **29/31** `tests/worker-workspace.test.mjs` (all sync/CAV/AeroSketch tests pass; 2 unrelated pre-existing failures) · Clean `npm run build` (`220` artifacts, `0` orphans, `52/207` parity checks) · `tsc` / `check-syntax` / `check-boundaries` clean.
- **Structured Artifact:** `benchmarks/phase20-gate2-report.json`

## 1. Gate-2 Wiring & Single-User Safety Fixes Closed

| ID | Severity | Location | Root Cause | Fix & Verification |
|---|:---:|---|---|---|
| `G2-P0-1` | P0 | `src/research/data/cav-skiplist.ts:345-352` | Empty `catch {}` on corrupt `payload_json` silently substituted `null` payloads during Merkle/integrity reads. (Last empty catch in Phase 20.) | Replaced with `console.warn` including namespace, entry key, and error message. Verified in `audit-phase20-gate2.test.ts`. |
| `G2-P1-1` | P1 | `server-kb-tools.mjs:1578-1595` | Now that `PermArtTree.beginSnapshot` rejects evicted epochs, passing an outdated `snapshotVersion` threw unhandled out of `executeServerKbTool`. | Caught evicted-epoch errors and returned `{ toolResult: { ok: false, error: 'snapshot_epoch_evicted', message }, sources: [] }`. Verified in `audit-phase20-gate2.test.ts`. |
| `G2-P2-1` | P2 | `lib/edge-analytics-routes.mjs:285-291` & `workers/worker-workspace/lib/http-router-sync-and-chats.mjs:415-417` | `POST /sync/delta` accepted unbounded `entries` arrays (unlike `GET /sync/delta`'s `2000` limit). | Enforced HTTP `400` rejection above `2000` entries on both Express and Cloudflare Worker sync routes. Verified over HTTP in `audit-phase20-gate2.test.ts`. |
| `G2-P2-2` | P2 | `lib/edge-analytics-routes.mjs:300-305` & `workers/worker-workspace/lib/http-router-sync-and-chats.mjs:430-435` | `GET /sync/proof` returned HTTP `200` with `ok: true` even when proof was missing or invalid. | Returned HTTP `404` / `ok: false` when proof is absent and `ok: Boolean(verification?.valid)` otherwise. Verified over HTTP in `audit-phase20-gate2.test.ts`. |
| `G2-P2-3` | P2 | `src/research/data/aerosketch.ts:378-382` | In-memory stream cache grew unboundedly with distinct `streamKey` values. | Capped cache at `128` entries (FIFO eviction) while preserving SQLite durability. Verified with 160 streams in `audit-phase20-gate2.test.ts`. |

## 2. `SIMPLIFY` Surface Cleanup

- Narrowed `2` zero-external-caller exports in `src/research/data/qbat.ts`: `QBAT_MODES`, `QBAT_DEFAULT_TARGET_RECALL` (exports: `17 → 15`).
- Preserved `7` `qbat.ts` exports and `RETRIEVAL_INTENT_PROFILES` (`hierarchy.ts`) because they are actively imported by existing unit/integration tests (`tests/qbat-core.test.mjs`, `src/research/data/data.test.ts`, `tests/search-core.test.mjs`).

## 3. Single-User Safety Coverage (`scripts/audit-phase20-gate2.test.ts`)

- **P0 (Data loss / local compromise):** Merkle root bypass blocked when `namespaceRoot`/`namespaceRoots` omitted; `applyRemoteDelta` rejects missing proofs and unproved deletes against `expectedRemoteRoot`; corrupt `payload_json` (`cav-skiplist`) and `sketch_json` (`aerosketch`) warn and never wipe metadata silently; inline backtick prompt/tag injection blocked (`misconception-hypergraph`).
- **P1 (Silent wrong answer / broken core flow):** Evicted MVCC epoch rejected in `PermArtTree` and cleanly surfaced as `snapshot_epoch_evicted` in `executeServerKbTool`; weighted block rollups + `comparePrevMs` block coverage (`aerosketch`); canonical thunk keys, in-flight coalescing, and quota error propagation (`persistent-thunk`); inclusive `point_in_time` boundary + chronological comparison order (`tiger-graph`); `splice(start)` and nested snapshot isolation (`transient-seq`); exam-year and Hinglish negation handling (`hierarchy`); real `l1Delta` convergence and word-boundary matching (`hipporag-ppr`); truthful `404`/`ok: false` on missing `GET /sync/proof`.
- **P2 (Quota / latency blowups):** `POST /sync/delta` capped at `2000` entries on both Express and Worker routers; `aerosketch` stream cache capped at `128` entries.

## 4. Pre-Existing Out-of-Scope Notes

- `npm run lint` passes all 3 `tsc --noEmit` configs, `check-syntax.mjs`, and `check-boundaries.mjs`; it flags pre-existing `.quality-baseline.json` drift (`silentReturnCatch: 56 > baseline 55 (+1)`, `topSingletons: 116 > baseline 108 (+8)`).
- `tests/worker-workspace.test.mjs` has 29/31 passing; the 2 unrelated failures are test #4 (background job cancel `abortSeen`) and test #18 (remote browser approval status `waiting_approval`).
