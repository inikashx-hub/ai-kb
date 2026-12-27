# Phase 7 Comprehensive Re-Audit Report — Agent Harness, Loop & Escalation Runtime

- **Audit Run:** Live Re-Audit (`benchmarks/phase7-audit-report.json`, **9/9 live Gemini API calls OK**)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Live Gemini API Run:** **9/9 calls succeeded** (`9,546` total tokens, est. `$0.001920`; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Note on Trial D model:* `gemini-helium` succeeded on both Trial B calls (`185,119 ms` easy, `93,308 ms` hard) but exceeded the 360 s shell timeout on Trial D's large structured JSON evaluation, so Trial D completed on `gemini-3.5-flash-lite` (`thinking_level: 'low'`, `3,915 ms`, `$0.000686`).
- **Audit Probes (`scripts/audit-phase7-roi.ts`):** **1/32 triggered** (`0/9 P1`, **`1/21 P2`**, `0/2 P3`) — **NEW finding `GC-03`** in `gemini-cascade.ts`.
- **Unit Test Suite:** `src/research/agents/agents.test.ts` — **52/52 passed** (`3.86 s`).
- **Static Quality Baseline (Phase 7 core 10 modules):** **12,958 LOC, 486,847 B, 0 `any` (10/10 at `0 any`), 43 `catch` (0 empty / 38 logged / 5 handled / 0 silent), 162 direct exports + 8 re-exports (`368` `index.ts` exports)**.
  - **Plus 4 extracted harness companion modules** (`harness-helpers.ts`, `harness-plan-cache.ts`, `harness-state-helpers.ts`, `harness-types.ts`): **1,661 LOC, 58,313 B, 0 `any`, 4 `catch` (0 empty / 4 logged / 0 handled / 0 silent)**.
  - **Combined Subsystem Total:** **14,619 LOC, 545,160 B, 47 `catch` (0 empty / 0 silent)**. *(Production code in `src/research/agents/` was NOT modified during this audit.)*

---

## 1. Module Inventory, Static Baseline & Delta vs Prior Audit

| Module | LOC (Prior) | Bytes (Prior) | `any` | Exports | Re-exports | `catch` (Empty / Logged / Handled / Silent) | Barrel Parity (`index.ts`) |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |
| `managed-agent-harness.ts` | 2,329 *(2,704)* | 100,167 *(119,517)* | **0** | 1 | 3 | 7 (0 / 5 / 2 / 0) | Re-exported (`export *`) |
| `cascade-routers.ts` | 2,083 *(2,078)* | 68,056 *(67,692)* | **0** | 25 | 0 | 3 (0 / 3 / 0 / 0) | Transitive via `gemini-cascade.ts` |
| `agent-runtime.ts` | 1,938 *(1,758)* | 80,565 *(72,808)* | **0** | 18 | 1 | 1 (0 / 1 / 0 / 0) | Re-exported (`export *`) |
| `agent-loop.ts` | 1,636 *(1,562)* | 63,416 *(60,752)* | **0** | 9 | 1 | 3 (0 / 3 / 0 / 0) | Re-exported (`export *`) |
| `harness-wrappers.ts` | 1,316 *(1,271)* | 47,139 *(45,354)* | **0** | 8 | 0 | 17 (0 / 16 / 1 / 0) | Complete (**8/8** exports) |
| `gemini-cascade.ts` | 1,195 *(951)* | 40,428 *(31,579)* | **0** | 30 | 1 | 2 (0 / 2 / 0 / 0) | Re-exported (`export *`) |
| `self-healing.ts` | 1,092 *(958)* | 37,464 *(32,306)* | **0** | 20 | 0 | 7 (0 / 6 / 1 / 0) | Re-exported (`export *`) |
| `provider-escalation.ts` | 1,012 *(820)* | 37,517 *(29,478)* | **0** | 23 | 0 | 3 (0 / 2 / 1 / 0) | Re-exported (`export *`) |
| `run-state.ts` | 352 *(319)* | 11,820 *(10,733)* | **0** | 28 | 0 | 0 (0 / 0 / 0 / 0) | Re-exported (`export *`) |
| `agent-loop-compaction.ts` | 5 *(4)* | 275 *(131)* | **0** | 0 | 2 | 0 (0 / 0 / 0 / 0) | Re-exported (`export *`, 78 symbols) |
| **Core 10 Total** | **12,958** *(12,425)* | **486,847** *(470,350)* | **0** | **162** | **8** | **43 (0 / 38 / 5 / 0)** | **10/10 full (`368` exports)** |

### Extracted Harness Companion Modules (new since prior audit)

| Module | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) |
| --- | ---: | ---: | ---: | ---: | :---: |
| `harness-helpers.ts` | 722 | 23,969 | 0 | 25 | 3 (0 / 3 / 0 / 0) |
| `harness-plan-cache.ts` | 438 | 15,185 | 0 | 2 | 1 (0 / 1 / 0 / 0) |
| `harness-state-helpers.ts` | 278 | 9,381 | 0 | 8 | 0 (0 / 0 / 0 / 0) |
| `harness-types.ts` | 223 | 9,778 | 0 | 4 | 0 (0 / 0 / 0 / 0) |
| **Helpers Total** | **1,661** | **58,313** | **0** | **39** | **4 (0 / 4 / 0 / 0)** |

*Architectural note:* Although `managed-agent-harness.ts` shrunk by `375 LOC` (`2,704 -> 2,329`), total harness orchestration code **grew to `3,990 LOC`** (`2,329 + 1,661` extracted helpers). Meanwhile, `managed-agent-harness.ts` now defaults to `routingMode: 'deterministic'` when no `banditRouter`/`cscrRouter` is supplied.

---

## 2. Time/Space Complexity, Measured Latency & Single-User ROI Matrix

Justifiable complexity scores (`1` = heavily over-engineered for single user, `10` = right-sized essential) and ROI tiers reflect the live Trial D evaluation cross-checked against empirical microbenchmarks and live Gemini trials.

| Module | Time Complexity | Space / Checkpoint Ratio | Measured Latency (µs / ms) | Score | ROI Tier | Single-User Verdict |
| --- | --- | --- | --- | :---: | :---: | --- |
| `agent-loop-compaction` | `O(1)` shim | `O(1)` | `0 us` (`78` re-exports) | **9/10** | `KEEP_BARREL` | 5-LOC (275 B) pure re-export barrel with zero runtime overhead. |
| `run-state` | `O(N log N)` queue sort, `O(1)` slice/clamp | `O(N)` | `9.67 / 13.46 / 33.54 us` (`N=10/50/200`); `0.37 us` slice; `0.06 us` clamp | **8/10** | `HIGH_ROI` | 352 LOC, 0 catches, 28 clean exports; exemplary right-sized core. |
| `self-healing` | `O(P)` schema repair, `O(1)` classify | `O(attempts)` | `4.45 us` classify; `20.46 / 72.36 / 135.47 us` repair (`P=5/25/60`) | **7/10** | `HIGH_ROI` | Clean diagnostics & in-loop arg repair with zero silent catches; fast even at `P=60`. |
| `agent-runtime` | `O(S)` sanitize, `O(C)` choice select | `O(S)` | `10.93 us` sanitize; `2.69 us` choice select | **6/10** | `POSITIVE` | Essential fail-closed approval gates & secret sanitization, though 1,938 LOC is wide. |
| `agent-loop` | `O(T)` checkpoint, `O(R)` repeat check | `1.11×` (`T=9`: `6,703/6,027 B`), `0.92×` (`T=41`: `27,249/29,651 B`), `0.31×` (`T=121`: `27,281/88,771 B`) | `14.11 / 26.55 / 24.79 us` (`T=9/41/121`); **`543.04 us` / 100 checks** (`5.43 us`/check)* | **6/10** | `POSITIVE` | Strong long-turn compression (`0.31×` at `T=121`) and fast per-check repeat detection. |
| `gemini-cascade` | `O(K × M)` attempt seq; `O(M)` deterministic | `O(K × M)` | `2.58 / 3.63 / 3.94 us` (`K=1/3/10`); `10.70 us` proactive; **`2.23 us` deterministic** | **5/10** | `POSITIVE` | **20.5× faster** than LinUCB (`2.23 us` vs `45.82 us`) and saves **87.04% cost / 244.9× latency** on easy tasks; docked for new **P2 bug `GC-03`**. |
| `harness-wrappers` | `O(T)` prompt est., `O(B)` awaited cache wrap | `O(cache)` (bounded) | **`5.83 us` awaited cache hit**; `6.26 / 19.41 / 54.57 us` char est. (`T=9/41/121`) | **5/10** | `NEUTRAL` | Properly awaited cache hit is only `5.83 us` (supports **40.95% token / 39.51% cost savings** from obs masking), but 17 catches reflect heavy defensive wrapping. |
| `managed-agent-harness` | `O(R × (compact + route + tools))` | 14+ subsystem refs + 4 helper files | **`1.467 ms`** 1-turn cold *(was 2.24 ms)*; **`5.625 ms`** 5-round 4-tool mocked *(was 9.43 ms)* | **4/10** | `OVER_ENGINEERED` | Noticeably faster after extraction, yet **3,990 LOC combined** (`2,329 + 1,661` helpers) remains oversized for a single-user study app. |
| `provider-escalation` | `O(T)` payload map; `O(E × C)` rank | `O(E)` | `29.13 / 215.15 / 354.61 us` Anthropic; `19.03 / 98.64 / 411.22 us` OpenAI (`T=9/41/121`); `52.05 us` rank (20 targets) | **4/10** | `OVER_ENGINEERED` | Grew to 1,012 LOC (`+192 LOC`) and payload mapping doubled at `T=121` (`~0.35–0.41 ms`). Retained for active callers in `src/server/services/*`. |
| `cascade-routers` | `O(A × d³)` / `O(d²)` Sherman-Morrison bandit, `O(E × d)` k-NN | `O(A × d² + E × d)` | `45.82 us` bandit select; `38.53 us` update (`d=8`); `37.95 us` k-NN (`E=72`); `9.70 us` role | **2/10** | `OVER_ENGINEERED` | 2,083 LOC of LinUCB/CSCR ML routing; **20.5× slower** than `selectDeterministicModelCascade` (`2.23 us`), bypassed by default in harness. |

*\*Unit verification note: Trial D's raw LLM summary misread `543.04 us` (for 100 checks) as `543 ms`. The actual measured cost is **`0.543 ms` total for 100 checks (`5.43 us`/check)** — not a latency bottleneck.*

---

## 3. Live Gemini API Trial Results (`9/9 OK`, `$0.001920` total)

| Trial | Configuration | Model | Latency | Input / Output (Thought) Tok | Est. Cost | Result / ROI |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **A: Obs Masking OFF** | 13 turns, raw (`11,423` chars) | `gemini-3.5-flash-lite` | `970 ms` | `2,762 / 24 (0)` | `$0.000286` | Accurate (`2025`, `6`) |
| **A: Obs Masking ON** | Masked (`6,331` chars) | `gemini-3.5-flash-lite` | `960 ms` | `1,631 / 24 (0)` | `$0.000173` | **Accurate — `-40.95%` tokens, `-39.51%` cost, `-10 ms` latency** |
| **B: Easy (Lite)** | JSON field extract | `gemini-3.5-flash-lite` | `756 ms` | `40 / 24 (0)` | `$0.000014` | Exact JSON |
| **B: Easy (Helium)** | Same JSON extract | `gemini-helium` | `185,119 ms` | `245 / 31 (0)` | `$0.000108` | **Lite is `87.04%` cheaper & `244.9×` faster** (Helium added `6.1×` input tokens) |
| **B: Hard (Lite)** | Art. 368 vs Basic Structure | `gemini-3.5-flash-lite` | `1,306 ms` | `69 / 237 (0)` | `$0.000102` | Concise summary |
| **B: Hard (Helium)** | Same synthesis | `gemini-helium` | `93,308 ms` | `210 / 324 (0)` | `$0.000539` | **Lite is `81.08%` cheaper & `71.4×` faster**; Helium gave richer synthesis (`324` out tok) |
| **C: `anyOf` Uppercase** | `toAnthropicMessagesPayload` schema | `gemini-3.5-flash-lite` | `2,142 ms` | `58 / 1 (0)` | `$0.000006` | Accepted |
| **C: `anyOf` Lowercase** | Lowercased JSON Schema types | `gemini-3.5-flash-lite` | `2,222 ms` | `58 / 1 (0)` | `$0.000006` | Accepted |
| **D: Single-User ROI Eval** | Full telemetry (10 core + 4 helpers) | `gemini-3.5-flash-lite` | `3,915 ms` | `2,790 / 1,017 (0)` | `$0.000686` | Structured 10-module JSON evaluation |

*(Note: `compactLoopContents` still left `11,423` chars untouched in Trial A; observation masking delivered 100% of the `40.95%` token savings.)*

---

## 4. Findings Register (1 / 32 Probes Triggered)

| ID | Severity | Module / Symbol | Failure Mode | Trigger & Impact | Evidence | Suggested Fix Direction | Test Status |
| --- | :---: | --- | --- | --- | --- | --- | --- |
| **GC-03** | **P2** | `gemini-cascade` / `selectDeterministicModelCascade` | Silently ignores non-Set/non-Array `Iterable<string>` `skippedModels` | Pass a generator or `Map.keys()` iterator containing `gemini-4-hydrogen` -> router selects the skipped model anyway instead of falling back. | `selectedModel=gemini-4-hydrogen`, `ordered=["gemini-4-hydrogen","gemini-3.8-flash","gemini-3.5-flash-lite"]` | Mirror `buildTextModelAttemptSequence` (`GC-01` fix): coerce any iterable (`typeof skippedModels?.[Symbol.iterator] === 'function'`, excluding strings) via `new Set(Array.from(...))`. | **Open (new probe triggered)** |

*(All 31 prior probes — including `9/9 P1`, `20/20 P2`, and `2/2 P3` — remain fixed and passed `0/31 triggered`.)*

---

## 5. Top Three Prioritized Follow-Ups

1. **Fix `GC-03` (`P2`) in `gemini-cascade.ts`:** coerce generic `Iterable<string>` `skippedModels` safely inside `selectDeterministicModelCascade` so exhausted models passed as generators or `Map.keys()` are never re-selected.
2. **Retire/quarantine `cascade-routers.ts` (2,083 LOC):** `managed-agent-harness.ts` already defaults to `deterministic` routing (`2.23 us`, **20.5× faster** than LinUCB `45.82 us`), leaving LinUCB/CSCR ML routing unjustified for single-user workloads.
3. **Prune & consolidate `managed-agent-harness` (`3,990 LOC` combined with helpers) and `provider-escalation.ts` (`1,012 LOC`):** keep trimming multi-provider translation and harness indirection once server callers migrate, preserving `run-state`, `self-healing`, and observation masking as the lean single-user core.
