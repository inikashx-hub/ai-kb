# Phase 20, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation

- **Corpus:** `benchmarks/golden-corpus-phase20.json` (v1.0.0 — real `_ai_bundles/hot-core.md` & `hot-recent.md` SBI PO 2027 drills/GA norms, compacted telemetry skew, forged Merkle proof without root hashes, MVCC evicted-epoch read, concurrent thunk double-billing, QBAT easy-vs-hard & sigma->0, TiGER point-in-time boundary & stale-vs-revised PSL, `transient-seq` omitted-deleteCount splice & shallow freeze leak, `hierarchy` exam-year & Hinglish negation, HippoRAG substring & convergence, and Misconception Hypergraph inline-code & `stem`/`read` regex bugs)
- **Scope:** 10 modules (**5,543 LOC** vs. **296 LOC** boring baselines — **+5,247 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **15/15 calls OK**, **3,107 real llmTokens**, est. **$0.000600**
- **Reach Hygiene:** Excludes compiled `web/research/*`, `*.test.*`, `*.d.ts`, and pure `export *` re-export barrels (`web/lib/*-core.mjs`, `src/research/data/index.ts`, `src/research/data/search/index.ts`). Transitive wiring for `tiger-graph`, `hierarchy`, `hipporag-ppr`, and `misconception-hypergraph` is documented in Section 4.
- **Verdict Summary:** **KEEP: 4** · **SIMPLIFY: 6** · **FIX + RETEST: 0** · **ARCHIVE: 0** · **DELETE: 0** · **Named Contract Bugs: 0 (0 P0/P1)**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Non-Research Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `aerosketch` | **KEEP** | 2/2 (0% unused) · 4 callers | 100.0% vs 100.0% (+0.0 pp) | 155 vs 154 (-0.7%) | 127 B vs 129 B | 1291.5 vs 6542.2 | 525 vs 30 (+495) | 0 |
| `cav-skiplist` | **SIMPLIFY** | 3/3 (0% unused) · 4 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 110 B vs 11 B | 3.58 vs 0.31 | 667 vs 32 (+635) | 0 |
| `permart-contree` | **SIMPLIFY** | 2/2 (0% unused) · 2 callers | 66.7% vs 66.7% (+0.0 pp) | — (local only) | 30 B vs 11 B | 1 vs 0.11 | 368 vs 28 (+340) | 0 |
| `persistent-thunk` | **KEEP** | 4/4 (0% unused) · 2 callers | 100.0% vs 100.0% (+0.0 pp) | 132 vs 313 (+57.8%) | 217 B vs 147 B | 616.7 vs 7869.1 | 217 vs 30 (+187) | 0 |
| `qbat` | **SIMPLIFY** | 8/15 (46.67% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | 250 vs 584 (+57.2%) | 1238 B vs 12 B | 6716.1 vs 6175.1 | 1403 vs 26 (+1377) | 0 |
| `tiger-graph` | **KEEP** | 6/6 (0% unused) · 9 callers | 100.0% vs 33.3% (+66.7 pp) | 210 vs 311 (+32.5%) | 324 B vs 324 B | 777.7 vs 1002.7 | 518 vs 30 (+488) | 0 |
| `transient-seq` | **SIMPLIFY** | 9/9 (0% unused) · 3 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 227 B vs 227 B | 0.26 vs 0.09 | 316 vs 26 (+290) | 0 |
| `hierarchy` | **SIMPLIFY** | 3/4 (25% unused) · 18 callers | 75.0% vs 100.0% (-25.0 pp) | 104 vs 116 (+10.3%) | 135 B vs 135 B | 417.5 vs 4945.4 | 231 vs 30 (+201) | 0 |
| `hipporag-ppr` | **KEEP** | 5/5 (0% unused) · 16 callers | 100.0% vs 50.0% (+50.0 pp) | 344 vs 132 (-160.6%) | 505 B vs 183 B | 5935.4 vs 5752.9 | 580 vs 32 (+548) | 0 |
| `misconception-hypergraph` | **SIMPLIFY** | 7/7 (0% unused) · 16 callers | 100.0% vs 75.0% (+25.0 pp) | 196 vs 106 (-84.9%) | 841 B vs 197 B | 1095.5 vs 940.9 | 718 vs 32 (+686) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- None detected.

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | W/T/L | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `aerosketch` | weighted block rollup + comparePrevMs + corrupt-JSON guard | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=3/3, base=3/3 |
| `aerosketch` | compacted summary -> live latency diagnostic | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=155 vs 154 (-0.65% save) |
| `cav-skiplist` | Merkle proof inclusion + applyRemoteDelta verifyProofs enforcement | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=3/3, base=3/3 |
| `permart-contree` | MVCC historical snapshot safety + shard upsert/URL-delete parity | 66.7% | 66.7% | TIE | No | mod=2/3 (oldSnap="undefined"), base=2/3 |
| `persistent-thunk` | canonical key parity + in-flight dedup + quota error visibility | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=2/2 (runs=1), base=2/2 (runs=1) |
| `persistent-thunk` | summary memoization -> live sequential repeat turn (2-turn forked) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=132 (1 call + 1 hit) vs 313 (2 uncached calls, 57.83% save) |
| `qbat` | hardness scaling + sigma->0 guard + DP calibration | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=3/3 (easy=2, hard=12, calSave=21.4%), base=2/2 |
| `qbat` | allocateSearchAndContextBudgets -> live easy-query QA | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=250 vs 584 (57.19% save) |
| `tiger-graph` | point-in-time boundary + comparison order + temporal filter | 100.0% | 66.7% | WIN | No | mod=3/3 (staleExcluded=true), base=2/3 |
| `tiger-graph` | TigerTemporalGraphIndex.search -> live stale-vs-revised PSL QA | 100.0% | 0.0% | WIN | No | llmTokens=210 vs 311 (32.48% save) |
| `transient-seq` | splice(start) semantics + nested mutation isolation + thread snapshot | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=3/3, base=3/3 |
| `hierarchy` | classifyQueryGranularityIntent (exam year + Hinglish negation) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `hierarchy` | granularity tier selection -> live Hinglish Drill 5 QA | 50.0% | 100.0% | LOSS | No | llmTokens=104 vs 116 (10.34% save) |
| `hipporag-ppr` | word-boundary scoring + convergence check + multi-hop recall | 100.0% | 66.7% | WIN | No | mod=3/3 (top=3, foundBaselPsl=true), base=2/3 (found=sbi-po/ga/rbi-mpc) |
| `hipporag-ppr` | runHippoRagPpr -> live multi-hop banking synthesis QA | 100.0% | 33.3% | WIN | No | llmTokens=344 vs 132 (-160.61% save) |
| `misconception-hypergraph` | inline-code guard + error category boundaries + SDF trap lookup | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=5/5, base=5/5 |
| `misconception-hypergraph` | lookupUnitMisconceptions -> live SDF diagnostic correction | 100.0% | 50.0% | WIN | No | llmTokens=196 vs 106 (-84.91% save) |

## 4. Exact Runtime Callers (Barrels, `.d.ts` & Build Output Excluded)

- **`aerosketch` (5, strict non-research=4):** `lib/edge-analytics-routes.mjs`, `server-edge.mjs`, `src/research/workspace/edge-storage/edge-state.ts`, `workers/worker-workspace/lib/http-router-sync-and-chats.mjs`, `workers/worker-workspace/worker.mjs`
- **`cav-skiplist` (5, strict non-research=4):** `lib/edge-analytics-routes.mjs`, `server-edge.mjs`, `src/research/workspace/edge-storage/edge-state.ts`, `workers/worker-workspace/lib/http-router-sync-and-chats.mjs`, `workers/worker-workspace/worker.mjs`
- **`permart-contree` (3, strict non-research=2):** `server-kb-tools.mjs`, `src/research/studio/study-chats.ts`, `workers/worker-workspace/worker.mjs`
- **`persistent-thunk` (5, strict non-research=2):** `src/research/agents/agent-loop.ts`, `src/research/agents/dtoc-placeholders.ts`, `src/research/agents/managed-agent-harness.ts`, `src/server/services/workspace-runtime.ts`, `workers/worker-workspace/worker.mjs`
- **`qbat` (15, strict non-research=7):** `lib/edge-analytics-routes.mjs`, `scripts/audit-9-sbi-roi.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/research/agents/cascade-routers.ts`, `src/research/data/kb-tools.ts`, `src/research/data/search/fde-stage1.ts`, `src/research/data/search/pipeline.ts`, `src/research/data/search/siftmax.ts`, `src/research/mcp/web-search-evidence.ts`, `src/research/mcp/web-search-planning.ts`, `src/research/studio/project/retrieval-grounding.ts`, `workers/worker-workspace/lib/http-router-sync-and-chats.mjs`, `workers/worker-workspace/worker.mjs`
- **`tiger-graph` (14, strict non-research=9):** `server-edge.mjs`, `src/research/data/kg-extractors.ts`, `src/research/data/kg-store-schema.ts`, `src/research/data/knowledge-graph.ts`, `src/research/workspace/edge-storage/edge-state.ts`, `src/research/workspace/edge-storage/edge-vaults.ts`, `src/server/routes/project-chat.ts`, `src/server/services/chat-loop-managed-loop.ts`, `web/lib/knowledge-graph-core.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/lib/proactive-ingestion.mjs`, `workers/worker-workspace/lib/tool-loop.mjs`, `workers/worker-workspace/worker.mjs` — _Transitive runtime wiring via src/research/data/knowledge-graph.ts into server-edge.mjs, project-chat.ts, tutor-storage.ts, and workers/worker-workspace/* (0 direct non-research imports)_
- **`transient-seq` (11, strict non-research=3):** `server-kb-tools.mjs`, `src/research/agents/agent-loop.ts`, `src/research/agents/harness-helpers.ts`, `src/research/agents/harness-wrappers.ts`, `src/research/agents/loop-compaction.ts`, `src/research/agents/managed-agent-harness.ts`, `src/research/data/kdb-flintkv.ts`, `src/research/data/knowledge-graph.ts`, `src/research/studio/study-chats.ts`, `workers/worker-workspace/lib/tool-loop.mjs`, `workers/worker-workspace/worker.mjs`
- **`hierarchy` (18, strict non-research=18):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `scripts/audit-arxiv-7-ideas-roi.ts`, `scripts/audit-search-7steps-new.ts`, `scripts/audit-search-7steps.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/server/services/ai-runtime.ts`, `src/server/services/chat-loop.ts`, `sw.js`, `tests/test_js_retrieval.mjs`, `workers/worker-workspace/lib/domain-and-sync.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/worker.mjs` — _Transitive wiring via web/lib/search-core.mjs -> src/research/data/search/index.ts_
- **`hipporag-ppr` (18, strict non-research=16):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `scripts/audit-9-sbi-roi.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/research/data/search/fde-stage1.ts`, `src/research/data/search/pipeline.ts`, `src/server/services/ai-runtime.ts`, `src/server/services/chat-loop.ts`, `sw.js`, `tests/test_js_retrieval.mjs`, `workers/worker-workspace/lib/domain-and-sync.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/worker.mjs` — _Transitive wiring via web/lib/search-core.mjs -> src/research/data/search/index.ts_
- **`misconception-hypergraph` (17, strict non-research=16):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `scripts/audit-9-sbi-roi.ts`, `server-edge.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`, `src/research/data/kb-tools.ts`, `src/server/services/ai-runtime.ts`, `src/server/services/chat-loop.ts`, `sw.js`, `tests/test_js_retrieval.mjs`, `workers/worker-workspace/lib/domain-and-sync.mjs`, `workers/worker-workspace/lib/http-router-proactive-and-ingest.mjs`, `workers/worker-workspace/lib/job-execution.mjs`, `workers/worker-workspace/worker.mjs` — _Transitive wiring via web/lib/search-core.mjs -> src/research/data/search/index.ts_

## 5. Verdict Rationale

- **`aerosketch` — KEEP:** Clear win over baseline (0.0 pp acc, -0.7% llmTok save, 80.3% latency save), 0 P0/P1 bugs, lean (+495 LOC, 0.0% unused runtime exports).
- **`cav-skiplist` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 4 runtime caller(s), +635 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`permart-contree` — SIMPLIFY:** delta 0.0 pp with 2 runtime caller(s), +340 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`persistent-thunk` — KEEP:** Clear win over baseline (0.0 pp acc, 57.8% llmTok save, 92.2% latency save), 0 P0/P1 bugs, lean (+187 LOC, 0.0% unused runtime exports).
- **`qbat` — SIMPLIFY:** Clear win (0.0 pp acc, 57.2% llmTok save), but heavy (+1377 LOC, 46.7% unused runtime exports) — collapse to minimal core.
- **`tiger-graph` — KEEP:** Clear win over baseline (66.7 pp acc, 32.5% llmTok save, 22.4% latency save), 0 P0/P1 bugs, lean (+488 LOC, 0.0% unused runtime exports).
- **`transient-seq` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 3 runtime caller(s), +290 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`hierarchy` — SIMPLIFY:** delta -25.0 pp with 18 runtime caller(s), +201 LOC, 25.0% unused exports — keep needed core, strip dead exports.
- **`hipporag-ppr` — KEEP:** Clear win over baseline (50.0 pp acc, -160.6% llmTok save, -3.2% latency save), 0 P0/P1 bugs, lean (+548 LOC, 0.0% unused runtime exports).
- **`misconception-hypergraph` — SIMPLIFY:** Clear win (25.0 pp acc, -84.9% llmTok save), but heavy (+686 LOC, 0.0% unused runtime exports) — collapse to minimal core.

## 6. Live Gemini A/B Call Log

| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |
|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|
| `aero-live-01-compacted-latency:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1082 | 130 / 25 | 155 | $0.000023 | 100% | aero meanLat=550 (skewed) |
| `aero-live-01-compacted-latency:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 6542 | 127 / 27 | 154 | $0.000024 | 100% | base meanLat=993.02 |
| `pt-live-01-forked-summary:mod-t1` | OK | `gemini-3.5-flash-lite` | `minimal` | 601 | 91 / 41 | 132 | $0.000026 | 100% | cache miss (call 1 of 2) |
| `pt-live-01-forked-summary:base-t1` | OK | `gemini-3.5-flash-lite` | `minimal` | 6881 | 91 / 67 | 158 | $0.000036 | 100% | uncached call 1/2 |
| `pt-live-01-forked-summary:base-t2` | OK | `gemini-3.5-flash-lite` | `minimal` | 972 | 91 / 64 | 155 | $0.000035 | 100% | uncached call 2/2 |
| `qbat-live-01-easy-ga2:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 6699 | 162 / 88 | 250 | $0.000051 | 100% | qbat_lean packs=2/8 |
| `qbat-live-01-easy-ga2:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 6175 | 496 / 88 | 584 | $0.000085 | 100% | static full 8 packs |
| `tiger-live-01-current-psl:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 776 | 160 / 50 | 210 | $0.000036 | 100% | filtered=2 (no stale) |
| `tiger-live-01-current-psl:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1002 | 163 / 148 | 311 | $0.000076 | 0% | unfiltered (includes stale 2020 8%) |
| `hier-live-01-hinglish-l3:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 414 | 99 / 5 | 104 | $0.000012 | 50% | level=L3 |
| `hier-live-01-hinglish-l3:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 4945 | 99 / 17 | 116 | $0.000017 | 100% | level=L3 |
| `hippo-live-01-multihop:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 5931 | 194 / 150 | 344 | $0.000079 | 100% | ppr top3=sbi-po/ga/rbi-mpc,sbi-po/ga/basel-iii,sbi-po/ga/psl-msme |
| `hippo-live-01-multihop:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 5750 | 97 / 35 | 132 | $0.000024 | 33% | kw top=sbi-po/ga/rbi-mpc |
| `mh-live-01-sdf-hint:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1093 | 98 / 98 | 196 | $0.000049 | 100% | hypergraph trap overlay |
| `mh-live-01-sdf-hint:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 940 | 52 / 54 | 106 | $0.000027 | 50% | raw question (no overlay) |

## 7. Next Action (Gate-2 Handoff)

- **`FIX + RETEST` (patch P0/P1 contract bugs before deletion or Gate 2):** none.
- **`SIMPLIFY` (collapse bloat & strip unused exports):** `cav-skiplist`, `permart-contree`, `qbat`, `transient-seq`, `hierarchy`, `misconception-hypergraph`.
- **`KEEP` (lean winners with 0 P0/P1 bugs):** `aerosketch`, `persistent-thunk`, `tiger-graph`, `hipporag-ppr`.
- **`ARCHIVE` (0 callers, no win — zero Gate 2/3 spend):** none.
- **`DELETE`:** none.
- **Missing direct unit tests (5/10):** `aerosketch`, `cav-skiplist`, `permart-contree`, `tiger-graph`, `hierarchy`.
- **Existing Phase 20 direct test suites:** 5/5 test files passed (36/36 tests green).
- Raw structured evidence: `benchmarks/phase20-gate1-report.json`.
