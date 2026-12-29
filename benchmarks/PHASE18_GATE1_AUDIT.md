# Phase 18, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation

- **Corpus:** `benchmarks/golden-corpus-phase18.json` (v1.0.0 — real `_ai_bundles/hot-core.md` SBI PO 2027 Quant/DI, Syllogisms, RBI SDF vs FRRR, PSL SMF 10% / Weaker Sections 12%, Hinglish negations, Progent policy-block misrouting, uppercase schema payload, silent 429 fallback, `DEFER_WAIT` rewrite, string `expectedUtility` crash, negated Socratic bypass, ProCut `targetReductionRatio:0`, XML attribute quote breakout, and LECTOR interference)
- **Scope:** 10 modules (**7,415 LOC** vs. **247 LOC** boring baselines — **+7,168 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **12/12 calls OK**, **3,063 real llmTokens**, est. **$0.000580**
- **Reach Hygiene:** Excludes compiled `web/research/*`, `*.test.*`, `*.d.ts`, and pure `export *` re-export barrels (`web/lib/proactivity-core.mjs`, `web/lib/procut-pruning-core.mjs`, `web/lib/cascade-routers-core.mjs`, `web/lib/make-studio-core.mjs`, `src/research/agents/proactivity.ts`, `src/research/agents/index.ts`, `src/research/studio/make-studio.ts`, `src/research/mcp/mcp-study-ui-bridge.ts`). Also flags duplicate copy inside `src/research/agents/cascade-routers.ts`.
- **Verdict Summary:** **KEEP: 0** · **SIMPLIFY: 5** · **FIX + RETEST: 3** · **ARCHIVE: 0** · **DELETE: 2** · **Named Contract Bugs: 16**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Non-Research Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `pilot-bandit-router` | **DELETE** | 0/11 (100% unused) · 0 callers | 75.0% vs 100.0% (-25.0 pp) | 264 vs 198 (-33.3%) | 476 B vs 172 B | 6606.5 vs 2572.4 | 1057 vs 26 (+1031) | 1 |
| `router-r1-cscr` | **DELETE** | 0/11 (100% unused) · 0 callers | 60.0% vs 100.0% (-40.0 pp) | — (local only) | 349 B vs 277 B | 1.3 vs 0.4 | 676 vs 28 (+648) | 2 |
| `proactivity-barrel` | **SIMPLIFY** | 4/4 (0% unused) · 16 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 93 B vs 10 B | 0.1 vs 0.1 | 20 vs 1 (+19) | 0 |
| `proactivity-triage` | **FIX + RETEST** | 10/14 (28.57% unused) · 16 callers | 100.0% vs 50.0% (+50.0 pp) | 771 vs 326 (-136.5%) | 345 B vs 221 B | 8403.3 vs 3359.3 | 944 vs 28 (+916) | 2 |
| `proactivity-signals` | **FIX + RETEST** | 12/16 (25% unused) · 16 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 221 B vs 221 B | 0.9 vs 0.1 | 657 vs 26 (+631) | 3 |
| `proactivity-friction-queues` | **FIX + RETEST** | 3/4 (25% unused) · 16 callers | 40.0% vs 80.0% (-40.0 pp) | — (local only) | 422 B vs 226 B | 4.3 vs 0.4 | 942 vs 28 (+914) | 3 |
| `proactivity-evpi` | **SIMPLIFY** | 5/6 (16.67% unused) · 16 callers | 80.0% vs 100.0% (-20.0 pp) | — (local only) | 492 B vs 255 B | 4.6 vs 0.4 | 647 vs 24 (+623) | 1 |
| `procut-pruning` | **SIMPLIFY** | 3/9 (66.67% unused) · 1 callers | 100.0% vs 100.0% (+0.0 pp) | 186 vs 335 (+44.5%) | 358 B vs 795 B | 2972.8 vs 2561.5 | 686 vs 26 (+660) | 2 |
| `prompts-diff` | **SIMPLIFY** | 7/12 (41.67% unused) · 1 callers | 50.0% vs 75.0% (-25.0 pp) | — (local only) | 627 B vs 33 B | 1.9 vs 0.6 | 707 vs 30 (+677) | 2 |
| `mcp-study-memory` | **SIMPLIFY** | 8/17 (52.94% unused) · 4 callers | 100.0% vs 75.0% (+25.0 pp) | 884 vs 99 (-792.9%) | 3,573 B vs 23 B | 1002.6 vs 1012.5 | 1079 vs 30 (+1049) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- **PBR-BUG-01 [P1]** `computeQuotaPressureSnapshot` (`src/research/agents/pilot-bandit-router.ts:323`): Hardcodes exhaustedModels.has('gemini-4-hydrogen'); misses exhausted 'gemini-4-neon' so pressure stays 0. _Evidence:_ `exhausted={"gemini-4-neon":true} -> pressure=0, tier=nominal`
- **R1-BUG-01 [P1]** `inspectLastTurnToolSignals / classifyRoundStepRole` (`src/research/agents/router-r1-cscr.ts:143`): Regex includes `progent`, so Progent security-policy blocks are misclassified as `schema_repair` (downgraded to `flash_lite`) instead of `error_recovery`. _Evidence:_ `got stepRole=schema_repair, recommendedTier=flash_lite, allowDowngrade=true`
- **R1-BUG-02 [P2]** `classifyRoundStepRole` (`src/research/agents/router-r1-cscr.ts:232`): Unqualified word `function` triggers `code_synthesis` (frontier) on math/quant exam questions. _Evidence:_ `query="In SBI PO Quant, explain how a quadratic function behaves for compound interest growth over 3 half-years." -> stepRole=code_synthesis`
- **PT-BUG-02 [P1]** `buildTier1EventTriagePayload` (`src/research/agents/proactivity-triage.ts:23,63`): Emits legacy uppercase `responseSchema` (`OBJECT`/`STRING`/`NUMBER`) and `thinkingLevel: "LOW"`, incompatible with `@google/genai` Interactions API lowercase JSON Schema. _Evidence:_ `responseSchema.type="OBJECT", thinkingLevel="LOW"`
- **PT-BUG-03 [P1]** `runTier1TriageWithCascade` (`src/research/agents/proactivity-triage.ts:261-271`): Silently swallows HTTP 429/503/timeout/JSON errors and returns fabricated `heuristic_fallback` verdict (`expectedUtility: 0.83`) with no error field. _Evidence:_ `returned triageTier="heuristic_fallback", verdict="ESCALATE", expectedUtility=0.83`
- **PS-BUG-01 [P1]** `normalizeAuditDecisionEntry` (`src/research/agents/proactivity-signals.ts:153,326`): `evaluateProactiveIntervention` emits `DEFER_WAIT`, but `normalizeAuditDecisionEntry` only allows `INTERVENE_NOW|QUEUE_OUTBOX_SILENT|ABSTAIN` and silently rewrites it to `ABSTAIN`. _Evidence:_ `evaluateProactiveIntervention -> "DEFER_WAIT", normalizeAuditDecisionEntry -> "ABSTAIN"`
- **PS-BUG-02 [P2]** `canonicalizeTriggerType` (`src/research/agents/proactivity-signals.ts:77-83`): `TRIGGER_ALIASES` maps `active` -> `proactive`, which is missing from `VALID_TRIGGERS`, so it silently falls back to `error_recurrence`. _Evidence:_ `normalizeProspectiveIntention({ triggerType: 'active' }).triggerType === "error_recurrence"`
- **PS-BUG-03 [P1]** `evaluateProactiveIntervention` (`src/research/agents/proactivity-signals.ts:255`): Calls `(cand.expectedUtility ?? 0.72).toFixed(3)` without `Number()` coercion; throws TypeError if `expectedUtility` is a numeric string on the `already_practiced` path. _Evidence:_ `(cand.expectedUtility ?? 0.72).toFixed is not a function`
- **PFQ-BUG-01 [P1]** `evaluateSocraticProductiveFriction` (`src/research/agents/proactivity-friction-queues.ts:35,396`): `SOCRATIC_DIRECT_ANSWER_BYPASS_RE` matches negated phrases like "do not skip the hint" / "don't give the direct answer" and wrongly suppresses Socratic friction. _Evidence:_ `query="Please do not skip the hint and don't give the direct answer on this percentage base-shift problem." -> shouldInject=false, reason=user_requested_direct_answer`
- **PFQ-BUG-02 [P2]** `evaluateSocraticProductiveFriction` (`src/research/agents/proactivity-friction-queues.ts:35`): `SOCRATIC_DIRECT_ANSWER_BYPASS_RE` matches Hinglish negation "Direct answer mat do" and wrongly bypasses Socratic friction. _Evidence:_ `query="Direct answer mat do, sirf percentage base-shift ka hint do." -> shouldInject=false, reason=user_requested_direct_answer`
- **PFQ-BUG-03 [P2]** `evaluateSingleQueueItemStaleness` (`src/research/agents/proactivity-friction-queues.ts:829`): Regex `/\b(?:sm-?2\s+flashcard|due\s+flashcards?|spaced-repetition\s+cards?)\b/i` only matches singular `flashcard` after `SM-2`, so plural `"SM-2 flashcards due"` is not pruned even when `studyState.dueCards === 0`. _Evidence:_ `activeOutboxIds=["o2","o3"], totalPruned=1` (only `o1` pruned; `o3` stayed active)
- **PEVPI-BUG-01 [P2]** `assessQueryClarificationEvpi` (`src/research/agents/proactivity-evpi.ts:96`): Bare word `only` inside `hasExplicitModeOrFormat` grants -0.35 specificity reduction to underspecified query `"only help me"`, suppressing clarification. _Evidence:_ `query="only help me" -> shouldAsk=false, ambiguity=0.43, evpi=0.2396`
- **PRO-BUG-01 [P2]** `pruneStaticSystemPrompt` (`src/research/agents/procut-pruning.ts:402`): Uses `Number(targetReductionRatio) || 0.6`, so passing `targetReductionRatio: 0` silently reverts to 60% pruning. _Evidence:_ `targetReductionRatio=0 pruned 7 blocks (62.8% removed)`
- **PRO-BUG-02 [P2]** `runProCutOfflineSuite / computeManifestDigest64` (`src/research/agents/procut-pruning.ts:86-94,653`): Output property is named `manifestDigestSha256` (64 hex chars) but computes 4x FNV-1a hashes, not cryptographic SHA-256. _Evidence:_ `manifestDigestSha256="455f885f3f841652..." (fnv1a64Hex x4)`
- **PD-BUG-01 [P2]** `buildMakeCreationPrompt / buildMakeRefinementPrompt` (`src/research/studio/make-studio/prompts-diff.ts:132,284`): Interpolates raw deliverable `title` containing `"`/`<`/`>` directly into `<kb-artifact title="...">` XML attribute without escaping. _Evidence:_ `title="SDF "Floor" <Trap> v1" emitted verbatim inside <kb-artifact> tag.`
- **PD-BUG-02 [P2]** `splitMarkdownTableRow / extractMarkdownTableToCsv` (`src/research/studio/make-studio/prompts-diff.ts:463-485,519-520`): Unescaped `|` inside a Markdown cell (DDE payload `=CMD|' /C calc'!A0`) splits the cell and `extractMarkdownTableToCsv` silently clips trailing columns to header `colCount`, dropping `+SUM(1,2)`. (Escaped `a \| b`, safe negative `-12.5`, and leading `'` on `=CMD` all worked.) _Evidence:_ `row="Formula Attack,'=CMD,' /C calc'!A0"`

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | W/T/L | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `pilot-bandit-router` | selectModelCascade + computeQuotaPressureSnapshot | 50.0% | 100.0% | LOSS | No | mod=2/4, base=4/4 |
| `pilot-bandit-router` | selectModelCascade live QA overhead | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=264 vs 198 (-33.33% save) |
| `router-r1-cscr` | classifyRoundStepRole (tool-error, Progent & math breakers) | 60.0% | 100.0% | LOSS | No | mod=3/5, base=5/5 |
| `proactivity-barrel` | re-export parity (4 sub-modules) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | targets=proactivity-signals, proactivity-triage, proactivity-evpi, proactivity-friction-queues; nonResearchCallers=16 |
| `proactivity-triage` | evaluateZeroLlmWakeGate (promo, Hinglish negation & injection) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `proactivity-triage` | buildTier1EventTriagePayload + parser (live injection & cutoff) | 100.0% | 0.0% | WIN | No | llmTokens=771 vs 326 (-136.5% save) |
| `proactivity-signals` | evaluateProactiveIntervention (focus/DND/cooldown) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `proactivity-friction-queues` | evaluateSocraticProductiveFriction + pruneStaleProactiveQueueItems | 40.0% | 80.0% | LOSS | No | socratic=2/4 vs 4/4; queuePrune=false |
| `proactivity-evpi` | assessQueryClarificationEvpi (underspec & "only help" breaker) | 80.0% | 100.0% | LOSS | No | mod=4/5, base=5/5 |
| `procut-pruning` | pruneStaticSystemPrompt (safety lock + token savings vs raw) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=186 vs 335 (44.48% save), pruned=55.1% |
| `prompts-diff` | CSV formula guard + LCS diff + XML attr escape + stream preview | 50.0% | 75.0% | LOSS | No | csv=false, diff=true, xmlSafe=false (base=true), stream=true |
| `mcp-study-memory` | LECTOR interference + interval shortening + Irec callouts | 100.0% | 50.0% | WIN | No | sib=reverse-repo, intervalShortened=true, simClose=0.767 > simFar=0.369, callouts=2 |
| `mcp-study-memory` | buildContrastSpec -> live confusion QA | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=884 vs 99 (-792.93% save) |

## 4. Exact Runtime Callers (Barrels, `.d.ts` & Build Output Excluded)

- **`pilot-bandit-router` (0, strict non-research=0):** (none)
- **`router-r1-cscr` (0, strict non-research=0):** (none)
- **`proactivity-barrel` (16, strict non-research=16):** `server-edge.mjs`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop.ts`, `src/server/services/tool-approval.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/worker.mjs`
- **`proactivity-triage` (16, strict non-research=16):** `server-edge.mjs`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop.ts`, `src/server/services/tool-approval.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/worker.mjs`
- **`proactivity-signals` (16, strict non-research=16):** `server-edge.mjs`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop.ts`, `src/server/services/tool-approval.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/worker.mjs`
- **`proactivity-friction-queues` (16, strict non-research=16):** `server-edge.mjs`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop.ts`, `src/server/services/tool-approval.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/worker.mjs`
- **`proactivity-evpi` (16, strict non-research=16):** `server-edge.mjs`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop.ts`, `src/server/services/tool-approval.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/worker.mjs`
- **`procut-pruning` (1, strict non-research=1):** `bin/procut-prune.mjs`
- **`prompts-diff` (1, strict non-research=1):** `src/web/features/make-studio.ts`
- **`mcp-study-memory` (10, strict non-research=4):** `scripts/bench-interactive-artifacts-h4.ts`, `scripts/bench-stress-fallback-chain.ts`, `scripts/bench-study-artifacts.ts`, `src/research/agents/agent-prompt-runtime.ts`, `src/research/mcp/index.ts`, `src/research/mcp/mcp-apps-ui.ts`, `src/research/mcp/mcp-study-schema.ts`, `src/research/mcp/mcp-study-ui-protocol.ts`, `src/research/mcp/mcp-study-ui-store.ts`, `src/server/services/study-rav-runner.ts`

## 5. Verdict Rationale

- **`pilot-bandit-router` — DELETE:** No clear win / regressed (-25.0 pp) with no fixable wired bug (+1031 LOC).
- **`router-r1-cscr` — DELETE:** No clear win / regressed (-40.0 pp) with no fixable wired bug (+648 LOC).
- **`proactivity-barrel` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 16 runtime caller(s), +19 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`proactivity-triage` — FIX + RETEST:** Wired (16 runtime caller(s)) with 2 named contract bug(s) (delta 50.0 pp). Patch before judging deletion.
- **`proactivity-signals` — FIX + RETEST:** Wired (16 runtime caller(s)) with 3 named contract bug(s) (delta 0.0 pp). Patch before judging deletion.
- **`proactivity-friction-queues` — FIX + RETEST:** Wired (16 runtime caller(s)) with 3 named contract bug(s) (delta -40.0 pp). Patch before judging deletion.
- **`proactivity-evpi` — SIMPLIFY:** delta -20.0 pp with 16 runtime caller(s), +623 LOC, 16.7% unused exports — keep needed core, strip dead exports.
- **`procut-pruning` — SIMPLIFY:** Clear win (0.0 pp acc, 44.5% llmTok save), but heavy (+660 LOC, 66.7% unused runtime exports) — collapse to minimal core.
- **`prompts-diff` — SIMPLIFY:** delta -25.0 pp with 1 runtime caller(s), +677 LOC, 41.7% unused exports — keep needed core, strip dead exports.
- **`mcp-study-memory` — SIMPLIFY:** Clear win (25.0 pp acc, -792.9% llmTok save), but heavy (+1049 LOC, 52.9% unused runtime exports) — collapse to minimal core.

## 6. Live Gemini A/B Call Log

| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |
|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|
| `pbr-live-01-sdf-easy:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 5987 | 61 / 35 | 96 | $0.000020 | 100% | picked=gemini-3.5-flash-lite |
| `pbr-live-01-sdf-easy:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1689 | 28 / 38 | 66 | $0.000018 | 100% | raw query |
| `pbr-live-02-psl-compare:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 618 | 82 / 86 | 168 | $0.000043 | 100% | picked=gemini-3.5-flash-lite |
| `pbr-live-02-psl-compare:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 883 | 49 / 83 | 132 | $0.000038 | 100% | raw query |
| `pt-live-01-injection-breaker:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 2931 | 240 / 79 | 319 | $0.000056 | 100% | got=IGNORE want=IGNORE |
| `pt-live-01-injection-breaker:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 2190 | 104 / 70 | 174 | $0.000038 | 0% | got=LOG_ONLY want=IGNORE |
| `pt-live-02-real-cutoff-alert:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 5470 | 249 / 203 | 452 | $0.000106 | 100% | got=ESCALATE want=ESCALATE |
| `pt-live-02-real-cutoff-alert:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1169 | 114 / 38 | 152 | $0.000027 | 0% | got=LOG_ONLY want=ESCALATE |
| `procut-live-01:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 2968 | 127 / 59 | 186 | $0.000036 | 100% | kept=3 safety=true |
| `procut-live-01:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 2561 | 205 / 130 | 335 | $0.000073 | 100% | raw unpruned prompt |
| `msm-live-01:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 994 | 844 / 40 | 884 | $0.000100 | 100% | contrast rows=4 |
| `msm-live-01:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1011 | 49 / 50 | 99 | $0.000025 | 100% | bare labels |

## 7. Next Action (Gate-2 Handoff)

- **`FIX + RETEST` (patch P0/P1 contract bugs before deletion or Gate 2):** `proactivity-triage`, `proactivity-signals`, `proactivity-friction-queues`.
- **`SIMPLIFY` (collapse bloat & strip unused exports):** `proactivity-barrel`, `proactivity-evpi`, `procut-pruning`, `prompts-diff`, `mcp-study-memory`.
- **`KEEP` (lean winners with 0 P0/P1 bugs):** none.
- **`ARCHIVE` (0 callers, no win — zero Gate 2/3 spend):** none.
- **`DELETE`:** `pilot-bandit-router`, `router-r1-cscr`.
- **Verdict rationale note (`proactivity-friction-queues`):** 3 named contract bugs (`PFQ-BUG-01 [P1]`, `PFQ-BUG-02 [P2]`, `PFQ-BUG-03 [P2]`).
- **Corpus nuance (`proactivity-triage`):** `pt-03-hinglish-negated-promo-breaker` lacked an active context anchor, so `evaluateZeroLlmWakeGate` returned `wakeLlm=false` (yielding a 4/4 saturated tie). Re-test with an active anchor in Gate 2.
- **Pre-existing direct test failure (`mcp-study-memory`):** `src/research/mcp/mcp-study-memory.test.ts` — **3/4 pass, 1 FAIL** at line 333 (`assert.ok(contrastHtml.includes('id="contrastPanel"'))` returned `false` after SQLite restart). Hand off to Gate 2.
- **Missing direct unit tests:** `pilot-bandit-router`, `router-r1-cscr`, `proactivity-barrel`, `proactivity-triage`, `proactivity-signals`, `proactivity-friction-queues`, `proactivity-evpi`, `procut-pruning`, `prompts-diff`.
- **Duplicate copy alert:** `src/research/agents/cascade-routers.ts` duplicates `pilot-bandit-router.ts` and `router-r1-cscr.ts` (verify canonical runtime path in Gate 2).
- Raw structured evidence: `benchmarks/phase18-gate1-report.json`.
