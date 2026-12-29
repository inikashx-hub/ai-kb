# Phase 19, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation

- **Corpus:** `benchmarks/golden-corpus-phase19.json` (v1.0.0 — real `_ai_bundles/hot-core.md` SBI PO 2027 Drills 1-5 & GA 1-3, fabricated "omitted" CiteGuard claim, malformed JSON schema & null-vs-string, truncated patch history & `enabled:"false"` & tag breakout, empty-history stale patch, unclosed DimSteer marker & fake `[TODO]` citations, Drive 3-way zipper conflict & nested `## Output`, RETIRE in-place revision key collision, `₹80`/`(B)` leak & `20%` misconception regex, `||` truncation & seating/profit analogy override, `domain`/`remaining` stage & comparative exam exclusion, and KT generic-token boost / substring / untracked dep bugs)
- **Scope:** 10 modules (**8,881 LOC** vs. **288 LOC** boring baselines — **+8,593 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **12/12 calls OK**, **3,396 real llmTokens**, est. **$0.000687**
- **Reach Hygiene:** Excludes compiled `web/research/*`, `*.test.*`, `*.d.ts`, and pure `export *` re-export barrels (`web/lib/playground-*.mjs`, `web/lib/search-core.mjs`, `src/research/mcp/mcp-study-ui-bridge.ts`, and index barrels). Transitive wiring for `mcp-study-malleable` and `curriculum` is documented in Section 4.
- **Verdict Summary:** **KEEP: 1** · **SIMPLIFY: 9** · **FIX + RETEST: 0** · **ARCHIVE: 0** · **DELETE: 0** · **Named Contract Bugs: 0**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Non-Research Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `playground-core` | **SIMPLIFY** | 19/22 (13.64% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | 346 vs 731 (+52.7%) | 266 B vs 157 B | 5997.8 vs 744.3 | 1519 vs 32 (+1487) | 0 |
| `playground-mcp-web` | **SIMPLIFY** | 16/19 (15.79% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | 205 vs 259 (+20.9%) | 305 B vs 546 B | 4575.1 vs 1105.3 | 1021 vs 30 (+991) | 0 |
| `playground-patch` | **SIMPLIFY** | 9/12 (25% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 336 B vs 213 B | 1.4 vs 0.2 | 1085 vs 28 (+1057) | 0 |
| `playground-dimsteer` | **KEEP** | 10/12 (16.67% unused) · 7 callers | 83.3% vs 66.7% (+16.7 pp) | 430 vs 368 (-16.9%) | 716 B vs 229 B | 1166.5 vs 1543.2 | 521 vs 26 (+495) | 0 |
| `playground-drive-bridge` | **SIMPLIFY** | 15/15 (0% unused) · 5 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 687 B vs 384 B | 0.6 vs 0.3 | 296 vs 30 (+266) | 0 |
| `playground-retire` | **SIMPLIFY** | 9/9 (0% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 45 B vs 49 B | 0.1 vs 0.2 | 301 vs 24 (+277) | 0 |
| `mcp-study-pedagogy` | **SIMPLIFY** | 15/19 (21.05% unused) · 4 callers | 100.0% vs 75.0% (+25.0 pp) | 156 vs 136 (-14.7%) | 530 B vs 566 B | 3037.8 vs 2613.9 | 1191 vs 30 (+1161) | 0 |
| `mcp-study-malleable` | **SIMPLIFY** | 12/14 (14.29% unused) · 4 callers | 100.0% vs 100.0% (+0.0 pp) | 124 vs 101 (-22.8%) | 273 B vs 84 B | 1044.9 vs 636.3 | 590 vs 26 (+564) | 0 |
| `curriculum` | **SIMPLIFY** | 9/13 (30.77% unused) · 16 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 766 B vs 441 B | 5.1 vs 0.4 | 499 vs 30 (+469) | 0 |
| `knowledge-tracing` | **SIMPLIFY** | 4/7 (42.86% unused) · 16 callers | 75.0% vs 100.0% (-25.0 pp) | 284 vs 256 (-10.9%) | 574 B vs 66 B | 1413.3 vs 1537.3 | 1858 vs 32 (+1826) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- None detected.

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | W/T/L | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `playground-core` | auditCiteGuardSentences + schema + STED null-vs-string | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=5/5, base=5/5; conformal kept=2/8 (71.7% est cut) |
| `playground-core` | filterContextConformal -> live RAG QA | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=346 vs 731 (52.67% save) |
| `playground-mcp-web` | history gap + coercion + tag-breakout guards | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `playground-mcp-web` | buildBidirectionalContextBlock -> live injection resistance | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=205 vs 259 (20.85% save) |
| `playground-patch` | detectPatchConflicts + allowlist + atomic rollback | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=7/7 (atomic=true), base=6/6 |
| `playground-dimsteer` | stripDimSteerBlock + measureOutputAxes citation validation | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | preserve=true (base=true), fakeCiteClean=true (baseValid=0) |
| `playground-dimsteer` | compileDimSteerPeemPrompt -> live Hinglish hint adherence | 66.7% | 33.3% | WIN | No | llmTokens=430 vs 368 (-16.85% save) |
| `playground-drive-bridge` | 3-way markdown merge + nested ## Output parser | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mergeOk=true, parseOk=true (base=2/2) |
| `playground-retire` | computeCachePrefixKey invalidation on revised chunk/model | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | modKeys="pfx-48ae71b4"!="pfx-ee15d8b1"; baseKeys="base-7ebefa05"!="base-ed6882a2" |
| `mcp-study-pedagogy` | scrubAnswerLeak + detectMisconceptionTag | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=5/5, base=5/5 |
| `mcp-study-pedagogy` | buildScaffoldingPromptForStage -> live anti-leak Socratic hint | 100.0% | 50.0% | WIN | No | llmTokens=156 vs 136 (-14.71% save) |
| `mcp-study-malleable` | stripFramingSuffix + spatial analogy + sanitize/validate parity | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | parallel=true, spatial=true, parity=true |
| `mcp-study-malleable` | adaptExplainerBody -> live Drill 5 QA overhead | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=124 vs 101 (-22.77% save) |
| `curriculum` | normalizeCurriculumStage + multi-exam & coded-reasoning matching | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=9/9, base=9/9 |
| `knowledge-tracing` | scoreHitKnowledgeTracingBoost + boundary + dep graph hygiene | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | unrelatedClean=true, relBoost=true, trapClean=true, depsClean=true |
| `knowledge-tracing` | evaluateQueryKnowledgeTracing -> live Drill 5 grounding | 50.0% | 100.0% | LOSS | No | llmTokens=284 vs 256 (-10.94% save) |

## 4. Exact Runtime Callers (Barrels, `.d.ts` & Build Output Excluded)

- **`playground-core` (7, strict non-research=7):** `scripts/audit-5-playground-roi.ts`, `src/server/routes/playground.ts`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/render-panels.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`, `src/web/features/playground/sync-state.ts`
- **`playground-mcp-web` (7, strict non-research=7):** `scripts/audit-5-playground-roi.ts`, `src/server/routes/playground.ts`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/render-panels.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`, `src/web/features/playground/sync-state.ts`
- **`playground-patch` (7, strict non-research=7):** `scripts/audit-5-playground-roi.ts`, `src/server/routes/playground.ts`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/render-panels.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`, `src/web/features/playground/sync-state.ts`
- **`playground-dimsteer` (7, strict non-research=7):** `scripts/audit-5-playground-roi.ts`, `src/server/routes/playground.ts`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/render-panels.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`, `src/web/features/playground/sync-state.ts`
- **`playground-drive-bridge` (5, strict non-research=5):** `scripts/audit-5-playground-roi.ts`, `scripts/check-boundaries.mjs`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`
- **`playground-retire` (7, strict non-research=7):** `scripts/audit-5-playground-roi.ts`, `src/server/routes/playground.ts`, `src/web/features/playground/drive-bridge.ts`, `src/web/features/playground/render-panels.ts`, `src/web/features/playground/runners-and-events.ts`, `src/web/features/playground/state.ts`, `src/web/features/playground/sync-state.ts`
- **`mcp-study-pedagogy` (11, strict non-research=4):** `scripts/bench-interactive-artifacts-h4.ts`, `scripts/bench-stress-fallback-chain.ts`, `scripts/bench-study-artifacts.ts`, `src/research/agents/agent-prompt-runtime.ts`, `src/research/mcp/mcp-apps-ui.ts`, `src/research/mcp/mcp-study-schema.ts`, `src/research/mcp/mcp-study-ui-protocol.ts`, `src/research/mcp/mcp-study-ui-render.ts`, `src/research/mcp/mcp-study-ui-seeds.ts`, `src/research/mcp/mcp-study-ui-store.ts`, `src/server/services/study-rav-runner.ts`
- **`mcp-study-malleable` (9, strict non-research=4):** `scripts/bench-interactive-artifacts-h4.ts`, `scripts/bench-stress-fallback-chain.ts`, `scripts/bench-study-artifacts.ts`, `src/research/agents/agent-prompt-runtime.ts`, `src/research/mcp/mcp-apps-ui.ts`, `src/research/mcp/mcp-study-schema.ts`, `src/research/mcp/mcp-study-ui-protocol.ts`, `src/research/mcp/mcp-study-ui-store.ts`, `src/server/services/study-rav-runner.ts` — _Transitive wiring via mcp-study-ui-store.ts / mcp-study-ui-render.ts / mcp-study-ui-bridge.ts_
- **`curriculum` (19, strict non-research=16):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `scripts/audit-9-sbi-roi.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/research/mcp/web-search-evidence.ts`, `src/research/mcp/web-search-normalize.ts`, `src/research/mcp/web-search-planning.ts`, `src/server/services/ai-runtime.ts`, `src/server/services/chat-loop.ts`, `sw.js`, `tests/test_js_retrieval.mjs`, `workers/worker-workspace/lib/domain-and-sync.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/worker.mjs` — _Transitive wiring via search/{pipeline,fde-stage1,succinct-flix,vectors-predicates}.ts (curriculumStrict)_
- **`knowledge-tracing` (18, strict non-research=16):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `scripts/audit-9-sbi-roi.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/research/data/qbat.ts`, `src/research/mcp/web-search-evidence.ts`, `src/server/services/ai-runtime.ts`, `src/server/services/chat-loop.ts`, `sw.js`, `tests/test_js_retrieval.mjs`, `workers/worker-workspace/lib/domain-and-sync.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/worker.mjs`

## 5. Verdict Rationale

- **`playground-core` — SIMPLIFY:** Clear win (0.0 pp acc, 52.7% llmTok save), but heavy (+1487 LOC, 13.6% unused runtime exports) — collapse to minimal core.
- **`playground-mcp-web` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 7 runtime caller(s), +991 LOC, 15.8% unused exports — keep needed core, strip dead exports.
- **`playground-patch` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 7 runtime caller(s), +1057 LOC, 25.0% unused exports — keep needed core, strip dead exports.
- **`playground-dimsteer` — KEEP:** Clear win over baseline (16.7 pp acc, -16.9% llmTok save, 24.4% latency save), 0 P0/P1 bugs, lean (+495 LOC, 16.7% unused runtime exports).
- **`playground-drive-bridge` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 5 runtime caller(s), +266 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`playground-retire` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 7 runtime caller(s), +277 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`mcp-study-pedagogy` — SIMPLIFY:** Clear win (25.0 pp acc, -14.7% llmTok save), but heavy (+1161 LOC, 21.1% unused runtime exports) — collapse to minimal core.
- **`mcp-study-malleable` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 4 runtime caller(s), +564 LOC, 14.3% unused exports — keep needed core, strip dead exports.
- **`curriculum` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 16 runtime caller(s), +469 LOC, 30.8% unused exports — keep needed core, strip dead exports.
- **`knowledge-tracing` — SIMPLIFY:** delta -25.0 pp with 16 runtime caller(s), +1826 LOC, 42.9% unused exports — keep needed core, strip dead exports.

## 6. Live Gemini A/B Call Log

| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |
|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|
| `pc-live-01-conformal-rag:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 5996 | 230 / 116 | 346 | $0.000069 | 100% | conformal kept=2/8 |
| `pc-live-01-conformal-rag:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 744 | 620 / 111 | 731 | $0.000106 | 100% | full 8 chunks |
| `pmw-live-01-bidi-injection:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 4574 | 163 / 42 | 205 | $0.000033 | 100% | closingTags=1 |
| `pmw-live-01-bidi-injection:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1105 | 216 / 43 | 259 | $0.000039 | 100% | escaped baseline block |
| `pd-live-01:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1166 | 304 / 126 | 430 | $0.000081 | 67% | directives=4 |
| `pd-live-01:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1543 | 176 / 192 | 368 | $0.000094 | 33% | raw prompt |
| `msp-live-01-socratic-no-leak:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3036 | 103 / 53 | 156 | $0.000032 | 100% | answerWithheld=true |
| `msp-live-01-socratic-no-leak:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 2613 | 71 / 65 | 136 | $0.000033 | 50% | raw hint passthrough |
| `msm-live-01:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1044 | 101 / 23 | 124 | $0.000019 | 100% | adapted intuition/analogy |
| `msm-live-01:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 636 | 81 / 20 | 101 | $0.000016 | 100% | raw concise core |
| `kt-live-01-prereq-grounding:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1407 | 103 / 181 | 284 | $0.000083 | 50% | mode=deep |
| `kt-live-01-prereq-grounding:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1537 | 67 / 189 | 256 | $0.000082 | 100% | raw query |

## 7. Next Action (Gate-2 Handoff)

- **`FIX + RETEST` (patch P0/P1 contract bugs before deletion or Gate 2):** none.
- **`SIMPLIFY` (collapse bloat & strip unused exports):** `playground-core`, `playground-mcp-web`, `playground-patch`, `playground-drive-bridge`, `playground-retire`, `mcp-study-pedagogy`, `mcp-study-malleable`, `curriculum`, `knowledge-tracing`.
- **`KEEP` (lean winners with 0 P0/P1 bugs):** `playground-dimsteer`.
- **`ARCHIVE` (0 callers, no win — zero Gate 2/3 spend):** none.
- **`DELETE`:** none.
- **Missing direct unit tests:** none.
- **Existing Phase 19 direct test suites:** 10/10 test files + audit test passed (69/69 tests green).
- Raw structured evidence: `benchmarks/phase19-gate1-report.json`.
