# Phase 7 Audit Report — Agent Harness, Loop & Escalation Runtime

- **Mode:** Post-P1/P2/P3 Remediation Audit (all **9/9 P1 High**, **21/21 P2 Medium**, and **3/3 P3 Low** findings resolved & verified)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Phase 6 Status:** Frozen as-is (per Option C; untouched)
- **Re-Verified:** 2026-12-26 (`benchmarks/phase7-audit-report.json`)
- **Live Gemini Audit Calls (Latest Run):** 9/9 succeeded (`10,042` tokens, est. `$0.004818`, `47.6s` runtime; models: `gemini-3.5-flash-lite` + `gemini-helium`)
- **Verified Test Suites (Post-P1/P2/P3 Fix):**
  - TypeScript agent tests (`agents.test.ts` [48/48], `lost-in-middle.test.ts` [5/5], `wave1-compaction.test.ts` [14/14]): **67/67 pass**
  - Cross-module `.mjs` suites (`agent-loop-core`, `code-step2-escalation`, `harness-resilience`, `self-healing`, `job-checkpoint-hydration-and-escalation`, `agent-core-compaction`): **27/27 pass**
  - Phase 7 Audit Probes (`scripts/audit-phase7-roi.ts`): **0/31 triggered** (`0/9 P1`, `0/20 P2`, `0/2 P3`, plus `SH-05` & `CL-01` verified statically)

---

## 1. Module Inventory & Static Baseline (10 Modules, 11,685 LOC)

| Module | LOC | Bytes | `any` | Exports | Re-exports | `catch` (Empty / Logged / Silent) | Barrel Parity (`index.ts`) |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | --- |
| `managed-agent-harness.ts` | 2,739 | 116,282 | 41 | 4 | 2 | 11 (0 / 9 / 2) | Re-exported (`export *`) |
| `cascade-routers.ts` | 1,844 | 61,205 | 33 | 25 | 0 | 3 (0 / 3 / 0) | Transitively re-exported via `gemini-cascade.ts` |
| `agent-runtime.ts` | 1,584 | 66,881 | 34 | 18 | 1 | 1 (0 / 1 / 0) | Re-exported (`export *`) |
| `agent-loop.ts` | 1,369 | 53,613 | 36 | 5 | 1 | 3 (0 / 3 / 0) | Re-exported (`export *`) |
| `harness-wrappers.ts` | 1,193 | 42,082 | 36 | 7 | 0 | 17 (0 / 16 / 1) | Complete (7/7 via direct + `managed-agent-harness.ts` re-exports) |
| `gemini-cascade.ts` | 948 | 31,272 | 0 | 22 | 1 | 2 (0 / 2 / 0) | Re-exported (`export *`) |
| `self-healing.ts` | 910 | 31,336 | 30 | 16 | 0 | 6 (0 / 6 / 0) | Re-exported (`export *`) |
| `provider-escalation.ts` | 820 | 29,478 | 0 | 23 | 0 | 3 (0 / 2 / 1) | Re-exported (`export *`) |
| `run-state.ts` | 274 | 9,455 | 14 | 23 | 0 | 0 (0 / 0 / 0) | Re-exported (`export *`) |
| `agent-loop-compaction.ts` | 4 | 131 | 0 | 0 | 2 | 0 (0 / 0 / 0) | Re-exported (`export *`) |
| **Total** | **11,685** | **441,735** | **224** | **143** | **7** | **46 (0 / 42 / 4)** | **10/10 full** |

*(Note: `emptyCatch` is 0 across Phase 7; `self-healing.ts` [6/6], `gemini-cascade.ts`, and `cascade-routers.ts` now log all caught errors via `logSwallowed`.)*

---

## 2. Time/Space Complexity, Empirical Latency & Single-User ROI Matrix

Scores come from live `gemini-helium` structured evaluation (`Trial D`) grounded in the empirical microbenchmarks below (`1` = vastly over-engineered for single user, `10` = right-sized essential).

| Module | Time Complexity | Space / Expansion | Key Empirical Latency | Complexity Score | ROI Tier | Single-User Verdict |
| --- | --- | --- | --- | :---: | :---: | --- |
| `run-state` | `O(N log N)` queue sort, `O(1)` slice plan | `O(N)` | `8.0–23.5 us` (`N=50..200`); `0.37 us` slice plan | **8/10** | `HIGH_ROI` | Lean 269 LOC, 0 catches; fix RS-01/RS-02 and type the 14 `any`s. |
| `agent-loop-compaction` | `O(1)` re-export shim | `O(1)` | `0` runtime overhead | **8/10** | `KEEP_BARREL` | 4-line clean barrel (`78` re-exported symbols). Keep as-is. |
| `gemini-cascade` | `O(K × M)` attempt build | `O(K × M)` cooldown map | `3.3–4.4 us` (`K=1..10`); `5.76 us` proactive plan | **7/10** | `HIGH_ROI` | Zero `any`, enables **86.27% savings / 22.8× speedup** on easy rounds. Fix GC-01/GC-02. |
| `agent-runtime` | `O(S)` recursive sanitize, `O(C)` approval gate | `O(S)` copy | `11.17 us` sanitize; `2.43 us` choice select | **5/10** | `NEUTRAL` | Essential HITL/approval gate, but P1 tamper-bypass (AR-01) undermines safety until fixed. |
| `harness-wrappers` | `O(T)` prompt est., `O(B)` batch wrap | `O(cache)` | `5.4 us` cache-hit wrap; `0.9–2.2 us` char est. | **4/10** | `POSITIVE` | Observation masking delivers **40.95% token / 39.51% cost savings**, but P1 HW-01/HW-02 need immediate fixes. |
| `agent-loop` | `O(T log T)` rope + compact | **2.34–2.77×** dual-write JSON bloat (`T=9..41`) | `1.21 ms` (`T=9`), `5.01 ms` (`T=41`), `5.23 ms` (`T=121`) | **4/10** | `NEUTRAL` | Dual-write stores both `loopContents` and `ropeNodesDelta`; AL-01 drops latest `toolCalls`/`traceSteps`. |
| `self-healing` | `O(P)` schema repair | Unbounded `attemptsByCall` until export | `3.1 us` classify; `14.7–139.6 us` repair (`P=5..60`) | **3/10** | `OVER_ENGINEERED` | 6/6 silent catches, P1 alias overwrite (SH-01), aggressive coercion (SH-04), non-tripping drift breaker (SH-03). |
| `provider-escalation` | `O(T)` payload map; `O(E × C)` rankTargets | `O(E)` (cap 400) | `15.3–162.2 us` payload (`T=9..121`); `51.9 us` rank (20 targets) | **3/10** | `OVER_ENGINEERED` | Zero `any`, but high multi-provider maintenance cost carrying 3 P1s (PE-01/PE-02/PE-03) and 5 P2s. |
| `cascade-routers` | `O(A × d³)` Gauss-Jordan (`d=8`), `O(E × d)` k-NN | `O(A × d² + E × d)` | `37.2 us` LinUCB select; `33.4 us` update; `39.7 us` k-NN; `8.2 us` role | **2/10** | `OVER_ENGINEERED` | 1,807 LOC of ML bandit/k-NN overkill when simple deterministic rules capture the 86.27% tier win; carries P1 CR-02. |
| `managed-agent-harness` | `O(R × (compaction + routing + rope + tools))` | 14+ subsystem allocations per call | `1.89 ms` 1-turn cold; `7.62 ms` 5-round mocked | **2/10** | `OVER_ENGINEERED` | 2,722 LOC monolith (41 `any`) with outer cascade catch swallowing tool throws (MH-01: 4× duplicate side effects!). |

---

## 3. Live Gemini API Trial Results

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Result / ROI |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **A: Obs Masking OFF** | 13 turns, raw 1.6KB snippets (`11,423` chars) | `gemini-3.5-flash-lite` | `1,138 ms` | `2,762 / 24` | `$0.000286` | Accurate (`2025`, `6`) |
| **A: Obs Masking ON** | Same turns via `maskOldToolResponsesForPrompt` (`6,331` chars) | `gemini-3.5-flash-lite` | `1,115 ms` | `1,631 / 24` | `$0.000173` | **Accurate — `-40.95%` tokens, `-39.51%` cost, `-23 ms`** |
| **B: Easy (Lite)** | `TOOL_OUTPUT_PARSING` JSON extract | `gemini-3.5-flash-lite` | `828 ms` | `40 / 24` | `$0.000014` | Exact JSON — **`86.27%` cheaper, `22.8×` faster** |
| **B: Easy (Helium)** | Same JSON extract | `gemini-helium` | `18,882 ms` | `245 / 27` | `$0.000102` | Exact JSON (massive overkill) |
| **B: Hard (Lite)** | Article 368 vs Basic Structure synthesis | `gemini-3.5-flash-lite` | `1,856 ms` | `69 / 245` | `$0.000105` | Concise summary |
| **B: Hard (Helium)** | Same synthesis | `gemini-helium` | `22,460 ms` | `210 / 352` | `$0.000581` | Deeper constitutional citations/nuance |
| **C: `anyOf` Uppercase** | Output of `toAnthropicMessagesPayload` (`STRING`/`INTEGER`) | `gemini-3.5-flash-lite` | `795 ms` | `58 / 1` | `$0.000006` | Accepted by Gemini (Anthropic/OpenAI Draft-07 risk only) |
| **C: `anyOf` Lowercase** | Properly lowercased `string`/`integer` | `gemini-3.5-flash-lite` | `847 ms` | `58 / 1` | `$0.000006` | Accepted by Gemini |
| **D: Single-User ROI Eval** | Full telemetry for all 10 modules | `gemini-helium` | `9,039 ms` | `3,370 / 1,404` (`41` thought) | `$0.003010` | Structured 10-module audit saved in JSON |

*(Note: `compactLoopContents(rawTurns, { maxTurns: 10 })` kept all `11,423` chars unchanged in Trial A; observation masking delivered 100% of the byte/token reduction.)*

---

## 4. Prioritized Findings Register (P0–P3)

*No P0 issues were found; all **9/9 P1 High**, **21/21 P2 Medium**, and **3/3 P3 Low** issues are now **Fixed & Verified** (`0/31` probes triggered in rerun).*

### P1 — High (Security, Unsafe Retries, Integrity Bypass, Wrong Routing — 9/9 Fixed)

| ID | Module / Symbol | Failure Mode | Resolution Implemented | Re-Verified Evidence (`audit-phase7-roi.ts` + `agents.test.ts`) | Status |
| --- | --- | --- | --- | --- | --- |
| **AR-01** | `agent-runtime.ts` / `validateAndAuthorizeToolApprovalCore` | Tamper-detection bypass via self-supplied `argDigestSha256` | Removed `!claimedDigest &&` bypass; any digest divergence now returns `409 arg_tamper_detected` unless `confirmEditedArgs === true` or preference choice applied. | Probe `triggered=false` (`ok=false`); `AR-01` unit test asserts `409 arg_tamper_detected` then `ok=true` with `confirmEditedArgs: true`. | **Fixed** |
| **MH-01** | `managed-agent-harness.ts` / `runManagedToolLoop` | Outer LLM cascade `catch` wraps `executeCallBatch`, compaction, checkpoints, and `onChunk` | Scoped `activeLlmPhase` strictly to `generateRound` / `streamFinalAnswer` awaits (reset immediately after resolution and inside `onChunk` catch); catch breaks immediately when `!activeLlmPhase`. | Probe `triggered=false` (`toolExecCalls=1, banditFailureAttributedTo=[]`); `MH-01` unit test asserts 1 call + 0 router blame. | **Fixed** |
| **HW-01** | `harness-wrappers.ts` / `inferDefaultToolAccessLevel` | Missing mutating verbs defaulted to `'read'`, causing 3× auto-retries | Wired declaration metadata (`annotations`, `accessLevel`), `KNOWN_WRITE_BUILTIN_TOOLS` / `KNOWN_SAFE_READ_TOOLS`, prefix-stripped `classifyMcpToolAccess`, `READ_PREFIX_RE`, and fail-closed `'write'` default. | Probe `triggered=false` (`execCallsPerMutatingTool=1` across all 4 tools); `HW-01` test verifies 0 retries for mutating/unknown tools & retry kept for `read_study_log`. | **Fixed** |
| **HW-02** | `harness-wrappers.ts` / `isCacheableToolResultObject` | Cached `ok: false`, `racBlocked`, `ifcBlocked`, `httpStatus >= 400`, and allowed failed writes to invalidate reads | Rejected `ok === false`, `racBlocked`, `camelBlocked`, `ifcBlocked`, `hardBlocked`, `policyBlocked`, `takeoverRequired`, and `httpStatus`/`status >= 400`; guarded write invalidation on `isCacheableToolResultObject(resultObj)`. | Probe `triggered=false` on `ws_calendar_list_events` (`callsExecuted=2, secondWasCached=false`); `HW-02` test verifies no caching of errors & no invalidation on failed writes. | **Fixed** |
| **PE-01** | `provider-escalation.ts` / `validateExternalBaseUrl` | Accepted cleartext `http://` external base URLs | Enforced `parsed.protocol === 'https:'` before returning normalized URL. | Probe `triggered=false` (`"http://api.anthropic.com" -> "https://api.anthropic.com"`); `PE-01` unit test confirms fallback. | **Fixed** |
| **PE-02** | `provider-escalation.ts` / `toAnthropicMessagesPayload` & `toOpenAiChatPayload` | `callIdQueue.shift()` reused explicit response IDs causing duplicate `tool_use_id` / `tool_call_id` | Tracked `usedResponseIds`; explicit `functionResponse.id` splices out of `callIdQueue` and missing-ID fallback skips any used IDs. | Probe `triggered=false` (`anthropicIds=["id1","id2"], openaiIds=["id1","id2"]`); `PE-02` test verifies out-of-order mixed IDs never collide. | **Fixed** |
| **PE-03** | `provider-escalation.ts` / `createAcRouterFeedbackLog.rankTargets` | Unsmoothed `wins / attempts` over-ranked `1/1` vs `99/100` | Switched to Laplace / Beta(1,1) smoothing `(wins + 1) / (attempts + 2)`. | Probe `triggered=false` (`battle-tested(0.9804) > one-hit-wonder(0.6667) > untested(0.5) > unlucky-once(0.3333)`); `PE-03` test verifies exact order. | **Fixed** |
| **CR-02** | `cascade-routers.ts` / `selectModelCascade` | `forceEscalate` / `recommendedTier: 'frontier'` blindly pinned `primaryModel` | Checked `primaryInfo.tier === 'frontier'` first; otherwise promoted highest-scoring healthy `'frontier'` candidate in pool. | Probe `triggered=false` (`selectedModel=gemini-4-hydrogen`); `CR-02` test verifies frontier promotion over `gemini-3.5-flash-lite`. | **Fixed** |
| **SH-01** | `self-healing.ts` / `repairToolArgumentsFromSchema` | Case/snake/camel alias overwrote exact canonical key | Skipped alias mapping whenever canonical `matched` key already exists in `workingArgs` or `nextArgs`, logging `dropped_conflicting_alias`. | Probe `triggered=false` (`repairedArgs={"query":"canonical value"}`); `SH-01` test verifies preservation in both key orders. | **Fixed** |

### P2 — Medium (Correctness Edge Cases, Latent Bugs, Silent Catches — 21/21 Fixed)

| ID | Module / Symbol | Failure Mode | Resolution Implemented & Verified | Status |
| --- | --- | --- | --- | --- |
| **RS-01** | `run-state.ts` / `selectRunnableQueueCandidates` | Non-transitive comparator when mixing `queueSeq` and `null` | Strict total order: numeric `queueSeq` ordered ascending strictly before `null` entries, then timestamp tie-break (`["A","C","B"]` forward & reverse). | **Fixed** |
| **PE-04** | `provider-escalation.ts` / `toAnthropicMessagesPayload` | Negative `maxTokens` passes unclamped | Clamped `opts.maxTokens` to `[1, 64_000]` (default `4096`). | **Fixed** |
| **PE-05** | `provider-escalation.ts` / `lowercaseSchemaTypes` | Skipped `anyOf`, `oneOf`, `allOf`, `$defs`, `definitions`, `additionalProperties` | Recursed across combinators, `prefixItems`, `$defs`/`definitions`, `items`, `additionalProperties`, `not`/`if`/`then`/`else`, and `string[]` `type`. | **Fixed** |
| **PE-06** | `provider-escalation.ts` / `accumulateUsageMetadata` | `rawTotal: 0` overrode non-zero `input + output` | Falls back to `inTok + outTok` whenever `parsedTotal === 0 && inTok + outTok > 0`. | **Fixed** |
| **PE-07** | `provider-escalation.ts` / `fromOpenAiResponse` | Malformed tool-call JSON silently became `{}` | Added `argsParseError: true` and `rawArguments` whenever JSON parse fails or returns non-object. | **Fixed** |
| **PE-08** | `provider-escalation.ts` / `invokeExternalProvider` | Duplicated `/v1/messages` or `/v1/chat/completions` when present in `baseUrl` | Normalized `base` by stripping trailing `/v1/messages`, `/v1/chat/completions`, or `/v1`. | **Fixed** |
| **GC-01** | `gemini-cascade.ts` / `buildTextModelAttemptSequence` | Dropped generator / `Map.keys()` `Iterable<string>` | Added `toIterableSet` (`Symbol.iterator` support) for `skippedModels`, `cooldownPairs`, `disabledKeys`. | **Fixed** |
| **GC-02** | `gemini-cascade.ts` / `createCooldownTracker.syncKeys` | Reordering identical key pool wiped all cooldowns & disabled keys | Tracks sorted pool signature & remaps `disabledKeyCooldowns`, `pairCooldowns`, and `preferredKeyIndex` when pool is reordered. | **Fixed** |
| **CR-01** | `cascade-routers.ts` / `computeQuotaPressureSnapshot` | Failed to escalate `tier` when `quotaSummary.tier` was `'normal'`/`'ok'` | Escalates `tier` from pressure thresholds whenever raw tier is empty or `'nominal' | 'normal' | 'ok' | 'healthy'`. | **Fixed** |
| **CR-03** | `cascade-routers.ts` / `selectModelCascade` & `routeStep` | Dropped generator `Iterable<string>` `skippedModels` | Shared `toStringSet` helper + excludes `skipSet` from trailing `candidateList` fallback append. | **Fixed** |
| **CR-04** | `cascade-routers.ts` / `recordOutcome` | Transient 503 overload on cheap `flash_lite` inflated `lambdaDual` | Separated transient overload (`recent429Score`) from cost dual gradient (`lambdaDual = 0` on cheap `flash_lite` 503 at `qP=0.8`). | **Fixed** |
| **CR-05** | `cascade-routers.ts` / `classifyRoundStepRole` | Under-counted `1` tool error + `1` trace error as `1` | Combined `diag.recentErrorRounds + recentTraceErrs` so `1+1` escalates to `'frontier'` (`error_recovery`). | **Fixed** |
| **SH-02** | `self-healing.ts` / `classifyToolFailureDiagnostic` | Matched bare words `expected` / `schema` as `malformed_args` | Tightened regex so runtime phrases like `"expected database migration table to exist"` stay `'execution_error'`. | **Fixed** |
| **SH-03** | `self-healing.ts` / `createSelfHealingController` | `connectorDriftCircuitThreshold` never tripped on auto-healed schema drift | Increments `driftCountsByConnector` and trips `circuitBrokenConnectors` inside `recordHealAttempt`. | **Fixed** |
| **SH-04** | `self-healing.ts` / `coerceValueToPropertySchema` | Coerced `"1"` → `true` and `"abc"` → `["abc"]` | Restricted booleans to `'true'/'false'` and arrays to valid `[...]` JSON arrays. | **Fixed** |
| **SH-05** | `self-healing.ts` (all 6 catch blocks) | Swallowed `JSON.parse`/`JSON.stringify` silently | Imported and routed all 6 catch blocks through `logSwallowed` (0 silent catches remaining). | **Fixed** |
| **HW-03** | `harness-wrappers.ts` / `wrapExecuteCallBatchWithSelfHealing` | Dropped earlier healed `responseParts` & traces on retry HITL pause | Preserves `responseParts.slice(0, partIdx)` + `verifyOut.responseParts`, combined `traceSteps`, and self-healing stats/state on pause. | **Fixed** |
| **HW-04** | `harness-wrappers.ts` / `estimateHarnessPromptChars` | Counted every `functionResponse` as flat `240` chars | Added `estimateBoundedJsonChars` for accurate bounded sizing (`20KB` response → `20,054` estimated chars). | **Fixed** |
| **AL-01** | `agent-loop.ts` / `buildLoopCheckpoint` | Kept **oldest** 48 `toolCalls` / 60 `traceSteps` / 32 `addedSources` | Switched to `.slice(-N)` so latest `toolCalls`, `traceSteps`, and `addedSources` survive checkpointing. | **Fixed** |
| **AL-02** | `agent-loop.ts` & `managed-agent-harness.ts` | Clamped `sliceRounds` to `2` in `runManagedToolLoop` vs max `8` | Added `maxSliceRounds = DEFAULT_WORKER_SLICE_ROUNDS` (2) default in `planWorkerSliceExecution`; `runManagedToolLoop` passes `maxSliceRounds: 8`. | **Fixed** |
| **AR-02** | `agent-runtime.ts` / `resolvePreferenceChoiceSelection` & `validateAndAuthorizeToolApprovalCore` | Unknown `selectedChoiceId` silently fell back to `body.args` | Returns `invalidChoice: true`, omits `body.args`, and rejects approval with `400 invalid_choice_selection`. | **Fixed** |

*(Additional static fixes applied during P2/P3 pass: `managed-agent-harness.ts` now logs `apcErr` via `logSwallowed` and preserves/restores `lastNovelDtocState` + `lastNovelContextIndex` on loop-guard rollback; `gemini-cascade.ts` `unwrapGeminiError` and `cascade-routers.ts` `inspectLastTurnToolSignals` now log caught parse/stringify errors via `logSwallowed`.)*

### P3 — Low (Minor Gaps, Dead Code, Barrel Consistency — 3/3 Fixed)

| ID | Module / Symbol | Finding | Resolution Implemented & Verified | Status |
| --- | --- | --- | --- | --- |
| **RS-02** | `run-state.ts` / `planNextRunSlice` | Omitted explicit `pauseForSlice: false` on `budget_exceeded` | Added explicit `pauseForSlice: false` on `budget_exceeded` (`RS-02` probe `triggered=false`). | **Fixed** |
| **BR-01** | `src/research/agents/index.ts` | Omitted direct re-export of 5 `harness-wrappers.ts` helpers | Re-exported all 5 missing helpers directly from `'./harness-wrappers.js'` (`missingFromAgentsIndex=[]`). | **Fixed** |
| **CL-01** | `managed-agent-harness.ts` & `cascade-routers.ts` | Dead `roundEscalationAttempt` state + orphaned trailing JSDoc comment | Removed unused `roundEscalationAttempt` variable/assignments and orphaned trailing JSDoc block. | **Fixed** |

---

## 5. Single-User Architectural Recommendations

1. **Correctness & Reliability Baseline Complete:** All **9 P1**, **21 P2**, and **3 P3** findings across Phase 7 are now fixed and covered by unit/regression tests and automated audit probes (`0/31` triggered).
2. **Keep what delivers proven ROI:** `gemini-cascade` (`86.27%` cheaper / `22.8×` faster on easy turns), `run-state`, `agent-loop-compaction`, and observation masking (`40.95%` token / `39.51%` cost savings with zero accuracy drop).
3. **Optional Future Option-B De-bloat (Not Yet Requested):** If further simplification is desired later, consider retiring or gating LinUCB/CSCR ML routing (`cascade-routers.ts`, 1,844 LOC) behind simple deterministic tier rules, removing checkpoint dual-write (`loopContents` + `ropeNodesDelta`, `2.34–2.77×`), and decomposing `managed-agent-harness.ts` (2,739 LOC).
