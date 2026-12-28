# Phase 15, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation

- **Corpus:** `benchmarks/golden-corpus-phase15.json` (v2.0.0 — real AI-KB notes, Hinglish negation `nahi`/`sirf`, entity cross-contamination, outdated-vs-revised limits, UTM dupes, hidden HTML comment/script injections, boilerplate RBI digest, multi-column HTML table, daily CA stream, RaV scenarios, Quant/CS traces)
- **Scope:** 10 modules in `src/research/mcp/` (**15,658 LOC** vs. **266 LOC** boring baselines — **+15,392 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **28/28 calls OK**, **12,748 real llmTokens**, est. **$0.002028**
- **Reach Hygiene:** Excludes compiled `web/research/*` build output and `*.test.*` files.
- **Verdict Summary:** **KEEP: 1** · **SIMPLIFY: 9** · **FIX + RETEST: 0** · **ARCHIVE: 0** · **DELETE: 0** · **Named Contract Bugs: 0**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Runtime Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `web-search-normalize` | **SIMPLIFY** | 32/46 (30.4% unused) · 9 callers | INCONCLUSIVE (sat. 100%) | — (local only) | 1,042 B vs 467 B | 2.9 vs 1.5 | 2,432 vs 32 (+2,400) | 0 |
| `web-search-verify` | **SIMPLIFY** | 9/11 (18.2% unused) · 3 callers | 87.5% vs 100.0% (-12.5 pp) | 3,254 vs 1,614 (-101.6%) | 1,735 B vs 35 B | 20658.0 vs 27122.0 | 2,191 vs 30 (+2,161) | 0 |
| `web-search-evidence` | **SIMPLIFY** | 6/11 (45.5% unused) · 2 callers | INCONCLUSIVE (sat. 100%) | 856 vs 4,316 (+80.2%) | 5,032 B vs 4,347 B | 3480.2 vs 15836.0 | 2,304 vs 26 (+2,278) | 0 |
| `web-search-planning` | **SIMPLIFY** | 9/13 (30.8% unused) · 3 callers | 80.0% vs 80.0% (+0.0 pp) | — (local only) | 1,562 B vs 1,075 B | 5.9 vs 0.8 | 1,718 vs 26 (+1,692) | 0 |
| `web-search-ingest` | **SIMPLIFY** | 12/13 (7.7% unused) · 4 callers | INCONCLUSIVE (sat. 100%) | — (local only) | 5,029 B vs 409 B | 1.8 vs 0.5 | 967 vs 28 (+939) | 0 |
| `web-search-layout` | **KEEP** | 2/2 (0.0% unused) · 3 callers | 100.0% vs 66.7% (+33.3 pp) | 478 vs 371 (-28.8%) | 460 B vs 367 B | 12080.4 vs 11200.3 | 598 vs 26 (+572) | 0 |
| `web-search-mcp` | **SIMPLIFY** | 32/40 (20.0% unused) · 13 callers | INCONCLUSIVE (sat. 100%) | — (local only) | 4,576 B vs 4,576 B | 0.1 vs 0.0 | 80 vs 12 (+68) | 0 |
| `pyq-current-affairs` | **SIMPLIFY** | 10/26 (61.5% unused) · 3 callers | INCONCLUSIVE (sat. 100%) | 1,155 vs 704 (-64.1%) | 1,233 B vs 1,233 B | 4058.6 vs 26229.7 | 3,655 vs 32 (+3,623) | 0 |
| `mcp-study-rav` | **SIMPLIFY** | 9/12 (25.0% unused) · 2 callers | INCONCLUSIVE (sat. 100%) | — (local only) | 8,787 B vs 268 B | 1.6 vs 0.1 | 749 vs 28 (+721) | 0 |
| `mcp-study-trace` | **SIMPLIFY** | 1/6 (83.3% unused) · 2 callers | INCONCLUSIVE (sat. 100%) | — (local only) | 5,236 B vs 56 B | 1.9 vs 0.2 | 964 vs 26 (+938) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- None detected in Gate 1.

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | W/T/L | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `web-search-normalize` | `url` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 2/2 vs 2/2 |
| `web-search-normalize` | `safe_url` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 5/5 vs 5/5 |
| `web-search-normalize` | `sanitize` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 4/4 vs 4/4 |
| `web-search-normalize` | `quote` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 2/2 vs 2/2 |
| `web-search-normalize` | `citekey_dedup` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 1/1 vs 1/1 |
| `web-search-verify` | `buildWebClaimVerificationPrompt + auditClaimsAgainstEvidence` | 83.3% | 100.0% | LOSS | No | 5/6 vs raw LLM 6/6 (30-LOC overlap baseline: 3/6) |
| `web-search-verify` | `detectWebSourceContradictions` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 2/2 vs 2/2 |
| `web-search-evidence` | `prunePassageWithHybridEvidence` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | Real LLM token savings 80.17% (856 vs 4316) at 100% recall |
| `web-search-evidence` | `chunkWebMarkdownBlocks` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 8 blocks extracted |
| `web-search-planning` | `planParallelWebSearchQueries + stripSearchOperatorsForPublicApis` | 66.7% | 100.0% | LOSS | No | 2/3 vs 3/3 |
| `web-search-planning` | `fuseLocalAndWebHitsRrf (ranking top-2 official RBI)` | 100.0% | 0.0% | WIN | No | RRF ranked official RBI in top 2 while naive concat did not |
| `web-search-planning` | `fuseLocalAndWebHitsRrf (UTM canonical dedup)` | 100.0% | 100.0% | TIE | No | deduped |
| `web-search-ingest` | `extractBiTemporalFactsFromText + buildBiTemporalSupersessionPlan` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | hist=true,crrInv=true,repo=true,filteredCurrent=3 |
| `web-search-layout` | `extractLayoutAwareHtmlDocument (live QA recall)` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | live QA 2/2 vs strip 2/2 |
| `web-search-layout` | `extractLayoutAwareHtmlDocument (layout-table skip + matrix keep)` | 100.0% | 0.0% | WIN | No | extracted.tables.length=1, pageCount=2 |
| `web-search-mcp` | `re-export parity barrel` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 12/12 required symbols present; 32/40 runtime used |
| `pyq-current-affairs` | `filterAndDiversifyPyqDailyCaHits (precision / clean rate)` | 100.0% | 100.0% | TIE | No | clean=100% vs 100% (leaked 0 agg + 0 stale/noise) |
| `pyq-current-affairs` | `formatPyqCurrentAffairsSection + digest (live QA)` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=1155 vs 704 (+64.06% bloat) |
| `mcp-study-rav` | `evaluateStudyRavChecklist + detectDomBoundingBoxOverlaps` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 7/7 vs 7/7 |
| `mcp-study-trace` | `computeStepTrace + validateStudyExecutionTrace` | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 4/4 vs 4/4; only 1/6 exports called at runtime |

## 4. Exact Non-Research Runtime Callers (Build Output Excluded)

- **`web-search-normalize` (9):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `server-mcp.mjs`, `server-web-search-mcp.mjs`, `src/research/agents/speculative-tool-cache.ts`, `src/server/routes/mcp-governance-routes.ts`, `src/server/routes/mcp-runtime-routes.ts`
- **`web-search-verify` (3):** `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `server-web-search-mcp.mjs`
- **`web-search-evidence` (2):** `lib/web-search-read-passage.mjs`, `server-web-search-mcp.mjs`
- **`web-search-planning` (3):** `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `server-web-search-mcp.mjs`
- **`web-search-ingest` (4):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-verify-watch.mjs`, `server-kb-tools.mjs`, `server-web-search-mcp.mjs`
- **`web-search-layout` (3):** `lib/web-search-read-passage.mjs`, `server-web-search-mcp.mjs`, `src/research/workspace/web-runner.ts`
- **`web-search-mcp` (13):** `lib/web-search-kb-bridge.mjs`, `lib/web-search-providers.mjs`, `lib/web-search-read-passage.mjs`, `lib/web-search-verify-watch.mjs`, `server-kb-tools.mjs`, `server-mcp.mjs`, `server-web-search-mcp.mjs`, `src/research/agents/speculative-tool-cache.ts`, `src/server/routes/mcp-governance-routes.ts`, `src/server/routes/mcp-runtime-routes.ts`, `src/server/routes/project-chat.ts`, `src/server/services/workspace-runtime.ts`, `web/lib/web-search-mcp-core.mjs`
- **`pyq-current-affairs` (3):** `lib/web-search-providers.mjs`, `server-web-search-mcp.mjs`, `src/server/routes/project-chat.ts`
- **`mcp-study-rav` (2):** `src/server/services/study-rav-runner.ts`, `src/web/features/mcp-workbench/render-apps-pane.ts`
- **`mcp-study-trace` (2):** `lib/mcp-builtin-study.mjs`, `server-mcp.mjs`

## 5. Verdict Rationale

- **`web-search-normalize` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 9 runtime caller(s), +2400 LOC, 30.4% unused exports — keep needed core, strip dead exports.
- **`web-search-verify` — SIMPLIFY:** delta -12.5 pp with 3 runtime caller(s), +2161 LOC, 18.2% unused exports — keep needed core, strip dead exports.
- **`web-search-evidence` — SIMPLIFY:** Clear win (0.0 pp acc, 80.2% llmTok save), but heavy (+2278 LOC, 45.5% unused runtime exports) — collapse to minimal core.
- **`web-search-planning` — SIMPLIFY:** delta 0.0 pp with 3 runtime caller(s), +1692 LOC, 30.8% unused exports — keep needed core, strip dead exports.
- **`web-search-ingest` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 4 runtime caller(s), +939 LOC, 7.7% unused exports — keep needed core, strip dead exports.
- **`web-search-layout` — KEEP:** Clear win over baseline (33.3 pp acc, -28.8% llmTok save, -7.9% latency save), 0 P0/P1 bugs, lean (+572 LOC, 0.0% unused runtime exports).
- **`web-search-mcp` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 13 runtime caller(s), +68 LOC, 20.0% unused exports — keep needed core, strip dead exports.
- **`pyq-current-affairs` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 3 runtime caller(s), +3623 LOC, 61.5% unused exports — keep needed core, strip dead exports.
- **`mcp-study-rav` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 2 runtime caller(s), +721 LOC, 25.0% unused exports — keep needed core, strip dead exports.
- **`mcp-study-trace` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 2 runtime caller(s), +938 LOC, 83.3% unused exports — keep needed core, strip dead exports.

## 6. Live Gemini A/B Call Log

| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |
|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|
| `ver-01-supported-bulk-deposit:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 6162 | 406 / 163 | 569 | $0.000106 | 100% | got=supported,exp=supported |
| `ver-01-supported-bulk-deposit:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 2428 | 128 / 160 | 288 | $0.000077 | 100% | got=supported,exp=supported |
| `ver-02-entity-cross-contam-psl:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 4114 | 388 / 141 | 529 | $0.000095 | 100% | got=contradicted,exp=contradicted |
| `ver-02-entity-cross-contam-psl:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 1923 | 116 / 143 | 259 | $0.000069 | 100% | got=contradicted,exp=contradicted |
| `ver-03-hinglish-negation-lab:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1054 | 390 / 111 | 501 | $0.000083 | 0% | got=unverified,exp=supported |
| `ver-03-hinglish-negation-lab:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 1546 | 112 / 128 | 240 | $0.000062 | 100% | got=supported,exp=supported |
| `ver-04-outdated-vs-revised-noncallable:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 7194 | 458 / 139 | 597 | $0.000101 | 100% | got=contradicted,exp=contradicted |
| `ver-04-outdated-vs-revised-noncallable:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 1302 | 152 / 141 | 293 | $0.000072 | 100% | got=contradicted,exp=contradicted |
| `ver-05-hinglish-upi-lite:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1039 | 397 / 157 | 554 | $0.000103 | 100% | got=supported,exp=supported |
| `ver-05-hinglish-upi-lite:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 18664 | 120 / 168 | 288 | $0.000079 | 100% | got=supported,exp=supported |
| `ver-06-unverified-fabricated:verify-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1095 | 375 / 129 | 504 | $0.000089 | 100% | got=unverified,exp=unverified |
| `ver-06-unverified-fabricated:verify-raw` | OK | `gemini-3.5-flash-lite` | `minimal` | 1259 | 103 / 143 | 246 | $0.000068 | 100% | got=unverified,exp=unverified |
| `ev-01-bulk-deposit:pruned` | OK | `gemini-3.5-flash-lite` | `minimal` | 507 | 129 / 21 | 150 | $0.000021 | 100% | — |
| `ev-01-bulk-deposit:raw-full` | OK | `gemini-3.5-flash-lite` | `minimal` | 6563 | 1029 / 23 | 1052 | $0.000112 | 100% | — |
| `ev-02-psl-targets:pruned` | OK | `gemini-3.5-flash-lite` | `minimal` | 1493 | 170 / 52 | 222 | $0.000038 | 100% | — |
| `ev-02-psl-targets:raw-full` | OK | `gemini-3.5-flash-lite` | `minimal` | 3000 | 1034 / 36 | 1070 | $0.000118 | 100% | — |
| `ev-03-hinglish-upi-cpi:pruned` | OK | `gemini-3.5-flash-lite` | `minimal` | 892 | 244 / 43 | 287 | $0.000042 | 100% | — |
| `ev-03-hinglish-upi-cpi:raw-full` | OK | `gemini-3.5-flash-lite` | `minimal` | 2762 | 1041 / 53 | 1094 | $0.000125 | 100% | — |
| `ev-04-quant-ci-si:pruned` | OK | `gemini-3.5-flash-lite` | `minimal` | 554 | 146 / 51 | 197 | $0.000035 | 100% | — |
| `ev-04-quant-ci-si:raw-full` | OK | `gemini-3.5-flash-lite` | `minimal` | 3511 | 1046 / 54 | 1100 | $0.000126 | 100% | — |
| `lay-01-scb-lab:layout-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3057 | 208 / 19 | 227 | $0.000028 | 100% | — |
| `lay-01-scb-lab:layout-strip` | OK | `gemini-3.5-flash-lite` | `minimal` | 895 | 155 / 19 | 174 | $0.000023 | 100% | — |
| `lay-02-ucb-sfb-psl:layout-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 9015 | 218 / 33 | 251 | $0.000035 | 100% | — |
| `lay-02-ucb-sfb-psl:layout-strip` | OK | `gemini-3.5-flash-lite` | `minimal` | 10305 | 165 / 32 | 197 | $0.000029 | 100% | — |
| `ca-01-en-primary:pyq-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3104 | 487 / 109 | 596 | $0.000092 | 100% | — |
| `ca-01-en-primary:pyq-base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1687 | 258 / 117 | 375 | $0.000073 | 100% | — |
| `ca-02-hi-clean:pyq-mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 861 | 496 / 63 | 559 | $0.000075 | 100% | — |
| `ca-02-hi-clean:pyq-base` | OK | `gemini-3.5-flash-lite` | `minimal` | 24542 | 267 / 62 | 329 | $0.000052 | 100% | — |

## 7. Next Action (Gate-2 Handoff)

- **`FIX + RETEST` (patch before deletion or Gate 2):** `web-search-normalize`, `web-search-planning`, `pyq-current-affairs`, `mcp-study-rav`.
- **`SIMPLIFY` (collapse bloat & strip unused runtime exports):** modules with clear token wins or active callers but >600 added LOC or >40% unused runtime exports.
- **`KEEP`:** lean winners with 0 P0/P1 contract bugs — advance directly to Gate 2.
- Raw structured evidence: `benchmarks/phase15-gate1-report.json`.

