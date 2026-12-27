# Phase 7 Comprehensive Audit Report — Agent Harness, Loop & Escalation Runtime

- **Audit Run:** Live Rerun (`2026-12-27T05:59:02.054Z` — `benchmarks/phase7-audit-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Live Gemini API Run:** **7/9 calls succeeded** (`47.6s` runtime, `8,740` total tokens, est. `$0.003402`; models: `gemini-3.5-flash-lite` + `gemini-helium`; 2 Free Tier `429` daily rate-limit errors on `TrialB_Easy_Helium` & `TrialB_Hard_Helium`, limit 20 req/day)
- **Audit Probes (`scripts/audit-phase7-roi.ts`):** **0/31 triggered** (`0/9 P1`, `0/20 P2`, `0/2 P3`)
- **Static Quality Baseline (Phase 7):** **10 modules, 12,425 LOC, 470,350 B, 0 `any` (10/10 modules at `0 any`), 43 `catch` (0 empty / 39 logged / 4 handled / 0 silent), 154 direct exports + 8 re-exports (`359` `index.ts` exports)** *(plus extracted typed helper module `src/research/agents/harness-helpers.ts`: `0 any`)*

---

## 1. Module Inventory & Static Baseline

| Module | LOC | Bytes | `any` | Exports | Re-exports | `catch` (Empty / Logged / Handled / Silent) | Barrel Parity (`index.ts`) |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |
| `managed-agent-harness.ts` | 2,704 | 119,517 | **0** | 2 | 3 | 8 (0 / 6 / 2 / 0) | Re-exported (`export *`) |
| `cascade-routers.ts` | 2,078 | 67,692 | **0** | 25 | 0 | 3 (0 / 3 / 0 / 0) | Transitively re-exported via `gemini-cascade.ts` |
| `agent-runtime.ts` | 1,758 | 72,808 | **0** | 18 | 1 | 1 (0 / 1 / 0 / 0) | Re-exported (`export *`) |
| `agent-loop.ts` | 1,562 | 60,752 | **0** | 9 | 1 | 3 (0 / 3 / 0 / 0) | Re-exported (`export *`) |
| `harness-wrappers.ts` | 1,271 | 45,354 | **0** | 7 | 0 | 17 (0 / 16 / 1 / 0) | Complete (7/7 via direct re-exports) |
| `gemini-cascade.ts` | 951 | 31,579 | **0** | 22 | 1 | 2 (0 / 2 / 0 / 0) | Re-exported (`export *`) |
| `self-healing.ts` | 958 | 32,306 | **0** | 20 | 0 | 6 (0 / 6 / 0 / 0) | Re-exported (`export *`) |
| `provider-escalation.ts` | 820 | 29,478 | **0** | 23 | 0 | 3 (0 / 2 / 1 / 0) | Re-exported (`export *`) |
| `run-state.ts` | 319 | 10,733 | **0** | 28 | 0 | 0 (0 / 0 / 0 / 0) | Re-exported (`export *`) |
| `agent-loop-compaction.ts` | 4 | 131 | **0** | 0 | 2 | 0 (0 / 0 / 0 / 0) | Re-exported (`export *`) |
| **Total** | **12,425** | **470,350** | **0** | **154** | **8** | **43 (0 / 39 / 4 / 0)** | **10/10 full (`359` index exports)** |

---

## 2. Time/Space Complexity, Latency & Single-User ROI Matrix

Justifiable complexity scores (`1` = heavily over-engineered for single user, `10` = right-sized essential) and ROI tiers come directly from the live `gemini-helium` `Trial D` evaluation grounded in empirical microbenchmarks and live Gemini trials.

| Module | Time Complexity | Space / Checkpoint Ratio | Measured Latency | Score | ROI Tier | Single-User Verdict |
| --- | --- | --- | --- | :---: | :---: | --- |
| `agent-loop-compaction` | `O(1)` re-export shim | `O(1)` | `0 us` (`78` re-exports) | **10/10** | `KEEP_BARREL` | 4-LOC (131 B) pure re-export barrel with zero runtime overhead. |
| `run-state` | `O(N log N)` queue sort, `O(1)` slice | `O(N)` | `13.88 / 21.60 / 19.78 us` (`N=10/50/200`); `0.36 us` slice; `0.06 us` clamp | **9/10** | `HIGH_ROI` | 319 LOC, 0 catches, 28 clean exports; exemplary right-sized engineering. |
| `gemini-cascade` | `O(K × M)` attempt build | `O(K × M)` | `4.12 / 6.94 / 2.71 us` (`K=1/3/10`); `6.62 us` proactive plan | **7/10** | `HIGH_ROI` | Ultra-fast attempt sequencing; `easyLite` returned in `605 ms` (`$0.000014`). |
| `self-healing` | `O(P)` schema repair | `O(attempts)` | `3.13 us` classify; `20.02 / 93.44 / 170.89 us` repair (`P=5/25/60`) | **7/10** | `POSITIVE` | Clean failure diagnostics & schema arg repair with zero silent failures. |
| `harness-wrappers` | `O(T)` prompt est., `O(B)` wrap | `O(cache)` (bounded) | `3.33 us` cache hit; `7.10 / 23.76 / 69.51 us` char est. (`T=9/41/121`) | **6/10** | `HIGH_ROI` | Negligible cache overhead supporting **40.95% token / 39.51% cost savings** from observation masking; 17 catches (16 logged). |
| `agent-runtime` | `O(S)` sanitize, `O(C)` select | `O(S)` | `13.49 us` sanitize; `3.71 us` choice select | **5/10** | `NEUTRAL` | Clean and fast helpers, though 1,758 LOC is large for single-user runtime glue. |
| `agent-loop` | `O(T)` default checkpoint | `1.11×` (`T=9`: `6,703/6,027 B`), `0.92×` (`T=41`: `27,249/29,651 B`), `0.31×` (`T=121`: `27,281/88,771 B`) | `18.21 / 31.26 / 30.20 us` (`T=9/41/121`); `669.85 us` / 100 repeat checks | **5/10** | `POSITIVE` | Strong long-turn compression (`T=121`: `0.31×`) and fast repeat-call detection. |
| `managed-agent-harness` | `O(R × (compact + route + tools))` | 14+ subsystem refs | `2.24 ms` 1-turn cold; `9.43 ms` 5-round 4-tool mocked | **3/10** | `OVER_ENGINEERED` | 2,704 LOC monolith (2 direct exports, 3 re-exports); further split under 600 LOC advised. |
| `provider-escalation` | `O(T)` payload map; `O(E × C)` rank | `O(E)` | `13.79 / 55.13 / 189.61 us` Anthropic; `19.88 / 99.08 / 196.07 us` OpenAI (`T=9/41/121`); `64.92 us` rank (20 targets) | **3/10** | `OVER_ENGINEERED` | 820 LOC cross-provider translation/ranking; **retained for active live callers** in `src/server/services/*`. |
| `cascade-routers` | `O(A × d³)` bandit, `O(E × d)` k-NN | `O(A × d² + E × d)` | `52.78 us` bandit select; `35.25 us` update; `40.83 us` k-NN; `10.45 us` role | **2/10** | `OVER_ENGINEERED` | 2,078 LOC LinUCB/CSCR ML routing; **retained for active live callers** (`workers/worker-workspace/worker.mjs` & tests). |

---

## 3. Live Gemini API Trial Results (`2026-12-27T05:59:02Z`)

| Trial | Configuration | Model | Latency | Input / Output (Thought) Tok | Est. Cost | Result / ROI |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **A: Obs Masking OFF** | 13 turns, raw snippets (`11,423` chars) | `gemini-3.5-flash-lite` | `902 ms` | `2,762 / 24 (0)` | `$0.000286` | Accurate (`2025`, `6`) |
| **A: Obs Masking ON** | Same turns masked (`6,331` chars) | `gemini-3.5-flash-lite` | `1,233 ms` | `1,631 / 24 (0)` | `$0.000173` | **Accurate — `-40.95%` tokens, `-39.51%` cost** (`+331 ms` variance) |
| **B: Easy (Lite)** | `TOOL_OUTPUT_PARSING` JSON extract | `gemini-3.5-flash-lite` | `605 ms` | `40 / 24 (0)` | `$0.000014` | Exact JSON |
| **B: Easy (Helium)** | Same JSON extract | `gemini-helium` | `33,895 ms` | `0 / 0 (0)` | `$0.000000` | `429` Free Tier limit (20 req/day) — no cost delta computed |
| **B: Hard (Lite)** | Art. 368 vs Basic Structure synthesis | `gemini-3.5-flash-lite` | `1,746 ms` | `69 / 234 (0)` | `$0.000101` | Concise summary |
| **B: Hard (Helium)** | Same synthesis | `gemini-helium` | `34,816 ms` | `0 / 0 (0)` | `$0.000000` | `429` Free Tier limit (20 req/day) |
| **C: `anyOf` Uppercase** | `toAnthropicMessagesPayload` schema | `gemini-3.5-flash-lite` | `877 ms` | `58 / 1 (0)` | `$0.000006` | Accepted by Gemini |
| **C: `anyOf` Lowercase** | Lowercased JSON Schema types | `gemini-3.5-flash-lite` | `2,159 ms` | `58 / 1 (0)` | `$0.000006` | Accepted by Gemini |
| **D: Single-User ROI Eval** | Full telemetry for all 10 modules | `gemini-helium` | `7,711 ms` | `2,324 / 1,490 (0)` | `$0.002816` | Structured 10-module audit saved to JSON |

*(Note: `compactLoopContents` kept all `11,423` chars unchanged in Trial A; observation masking delivered 100% of the 40.95% token reduction. Also note `easyHelium` hit a `429` rate limit, so Trial B cost savings are omitted for this run and `33,895 ms` reflects rate-limit wait time rather than successful generation latency.)*

---

## 4. Top Three Prioritized Follow-Ups (`gemini-helium` Trial D)

1. Retire LinUCB/CSCR ML routing in `cascade-routers` (2,078 LOC) in favor of a deterministic rule table backed by `gemini-cascade` once active worker/test callers migrate.
2. Decompose the 2,704-LOC `managed-agent-harness` monolith into smaller, single-responsibility modules under 600 LOC.
3. Prune unused Anthropic/OpenAI multi-provider escalation adapters in `provider-escalation` (820 LOC) once server callers migrate.
