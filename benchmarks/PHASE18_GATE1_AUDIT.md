# Phase 18 — Gate 1 Audit Report (`Agent Routing & Proactivity Subsystems`)

- **Schema:** `aikb-3gate-audit-v1`
- **Immutable Baseline Artifact:** `benchmarks/phase18-gate1-report.json`
- **Baseline SHA-256:** `130969f2a335397f295b8143803f1bc9b46ec953177dd7ddd5cbb04aa6d3b7bd`
- **Golden Corpus:** `benchmarks/golden-corpus-phase18.json`
- **Live Model Config:** `gemini-3.5-flash-lite`, `thinking_level: "minimal"`, `store: false`, `timeoutMs: 25000`
- **Generated:** `2026-12-30T02:48:34.290Z`

## 1. Reach, Exports & Code Size (Gate-1 Baseline)

| Module | `wc -l` | Report LOC | Used / Total Exports | Unused % | Non-Research Runtime Callers | Verdict |
| --- | ---: | ---: | :---: | :---: | --- | :---: |
| `src/research/agents/pilot-bandit-router.ts` | 1,057 | 1,058 | 11/11 | 0% | indirect via `cascade-routers.ts` | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/router-r1-cscr.ts` | 676 | 677 | 11/11 | 0% | indirect via `cascade-routers.ts` | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/proactivity.ts` | 19 | 20 | Barrel | N/A | 19 callers (`lib/edge-webhooks-routes.mjs`, `server-edge.mjs`, `src/server/services/chat-loop*.ts`, `tool-approval.ts`, `src/web/features/tutor-chat*.ts`, `tasks.ts`, `workers/worker-workspace/**`) | `KEEP` *(barrel)* |
| `src/research/agents/proactivity-triage.ts` | 1,005 | 1,006 | 10/13 | 23% | via `proactivity.ts` barrel | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/proactivity-signals.ts` | 658 | 659 | 15/15 | 0% | via `proactivity.ts` barrel | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/proactivity-friction-queues.ts` | 961 | 962 | 3/4 | 25% | via `proactivity.ts` barrel | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/proactivity-evpi.ts` | 648 | 649 | 5/6 | 17% | via `proactivity.ts` barrel | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/agents/procut-pruning.ts` | 672 | 673 | 3/8 | **63%** | `bin/procut-prune.mjs` (offline CLI) | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/studio/make-studio/prompts-diff.ts` | 713 | 714 | 12/12 | 0% | via `make-studio.ts` | `FIX + RETEST` / `SIMPLIFY` |
| `src/research/mcp/mcp-study-memory.ts` | 1,079 | 1,080 | 8/10 | 20% | `scripts/bench-study-artifacts.ts` + `mcp-study-*` | `FIX + RETEST` / `SIMPLIFY` |

*Total Gate-1 baseline LOC:* `7,488` `wc -l` (`7,498` newline-split). None of the 9 non-barrel modules have 0 callers, so none qualify for `ARCHIVE`/`DELETE`. Every non-barrel module exceeds 600 LOC, triggering `SIMPLIFY` requirements in Gate 2 (or honest `SIMPLIFY_DEFERRED`).

## 2. Ablations & Live Gemini Trials (Immutable Baseline)

### A. Deterministic Ablations (Local-Only)
- **Zero-LLM Wake Gate (`evaluateZeroLlmWakeGate` vs ~26-LOC keyword baseline):** `7/8` (87.5%) vs `5/8` (62.5%) — **+25.0 pp win** (note: `p18-wake-02`, `03`, `04` only stayed `wakeLlm: false` due to missing anchor, while `triggerCleared` leaked erroneously; `p18-wake-08` cleared `contextAnchorCleared` on `salience: NaN`!).
- **ProCut Safety-Aware Pruning (`pruneStaticSystemPrompt` vs ~24-LOC line trimmer):** Safety retention `2/3` vs `3/3` (baseline accidentally preserved the top unclosed `<standing-rules>` lines, while ProCut dropped them!). Payload bytes: `1,364` → `337` (module) vs `522` (baseline).
- **LECTOR Study Memory (`buildAdaptiveMemorySnapshot` vs ~20-LOC wrong-count baseline):** Module detects `rise<->drop (interference=1)` confusion pair; baseline only returns `net` (zero confusion-pair awareness).

### B. Live Gemini Trials (`tier1Triage`, 12/12 OK, 0 errors, `$0.000372`)
- **Module (`buildTier1EventTriagePayload` + `parseTier1EventTriageResult`):** `4/6` hits, `1,585` tokens, p50 `2,927 ms`
- **Baseline (~24-LOC plain prompt + JSON parse):** `6/6` hits, `1,126` tokens, p50 `2,594 ms`
- **Token delta:** `-40.8%` (module used more tokens)
- **Audit harness note (recorded honestly without overwriting baseline):** Inspection of `phase18-gate1-report.json` showed `payloadBytes: 759` on every module call because `scripts/audit-phase18-gate1.ts` wrapped the event as `{ event, focusState }` instead of calling `buildTier1EventTriagePayload(event, intentions)` directly. Consequently, the baseline live comparison for `tier1Triage` is `INCONCLUSIVE (harness_arg_mismatch)` and will be executed cleanly in `benchmarks/phase18-gate1-retest-report.json` while keeping this baseline immutable.

## 3. Canonical Bug Ledger (`0/18` Passing in Gate-1 Baseline)

| ID | Module | Severity | Status | Summary |
| --- | --- | :---: | :---: | --- |
| `P18-B01` | `pilot-bandit-router` | P1 | `open` | `loadState` propagates `NaN`/`Infinity` into `pulls`, `ewmaLatencyMs`, `last429AtMs`, and `lastUsedAtMs`. |
| `P18-B02` | `pilot-bandit-router` | P1 | `open` | `shermanMorrisonRankOneUpdate`, `solveLinearSystem`, and `computeQuotaPressureSnapshot` fail to guard `NaN`/`Infinity` inputs (`smClean=false`, `NaN` matrix). |
| `P18-B03` | `router-r1-cscr` | P1 | `open` | `roleDistribution`, experience `atMs`, `quotaPressure`, and `contrastiveTemp` propagate `NaN`/`Infinity`. |
| `P18-B04` | `proactivity-triage` | P1 | `open` | `evaluateZeroLlmWakeGate` sets `triggerCleared=true` on English/Hinglish negated notices (`"no exam update"`, `"admit card nahi aaya"`). |
| `P18-B05` | `proactivity-triage` | P1 | `open` | `evaluateZeroLlmWakeGate` does not strip HTML comments before matching urgent exam keywords (`triggerCleared=true`). |
| `P18-B06` | `proactivity-triage` | P1 | `open` | KG salience filter checks `salience < 0.45` without `Number.isFinite`, letting `NaN` clear `contextAnchorCleared=true`. |
| `P18-B07` | `proactivity-signals` | P1 | `open` | `normalizeAuditDecisionEntry` and `evaluateProactiveIntervention` propagate `NaN`/`Infinity` into `netValue` and `expectedUtility`. |
| `P18-B08` | `proactivity-signals` | P1 | `open` | `evaluateCueMatch` future-date check missing (`ageMs < 0`) and `normalizeStudyTelemetrySnapshot` leaks `mockAcc=NaN`. |
| `P18-B09` | `proactivity-friction-queues` | P1 | `open` | Hinglish negation bypass (`"sirf hint do, direct answer nahi chahiye"`), `NaN` accuracy dropped from state hash, cross-subject `clusterKey` collision (`distinctClusters=0`). |
| `P18-B10` | `proactivity-evpi` | P1 | `open` | `summarizeTelemetryForAeroSketch`, `computeAdaptiveNudgeDelayMs`, and `buildLocalStudyStateSnapshot` propagate `NaN`/`Infinity`. |
| `P18-B11` | `procut-pruning` | P1 | `open` | Unclosed `<standing-rules>` falls through to line-by-line mode and loses `hardProtected` status (`keptInPruned=false`). |
| `P18-B12` | `procut-pruning` | P1 | `open` | `computeOfflineBlockAttribution` coerces `NaN` ablation reward to `0`, risking pruning of critical blocks. |
| `P18-B13` | `procut-pruning` | P1 | `open` | `runProCutOfflineSuite` reports `safetyInvariantsPreserved=true` even when `persona.workerPrompt` and `tagline` safety rules are truncated. |
| `P18-B14` | `prompts-diff` | P1 | `open` | `csvEscapeCell` formula-injection guard bypassed by leading whitespace before `=`, `+`, `-`, or `@`. |
| `P18-B15` | `prompts-diff` | P1 | `open` | `buildPrintableDeliverableHtml` misses `<svg onload>`, `javascript:` hrefs, `<meta refresh>`, `<base>`, and `<form>` tags. |
| `P18-B16` | `prompts-diff` | P2 | `open` | `normalizeMakeAttachment` allows `maxChars=Infinity` (`attLen=50000`) and `extractStreamingDeliverablePreview` breaks on quoted `>` in title. |
| `P18-B17` | `mcp-study-memory` | P1 | `open` | `computeConceptEmbedding` throws `RangeError: Invalid array length` when `dims` is `NaN`. |
| `P18-B18` | `mcp-study-memory` | P1 | `open` | `normalizeMemoryEvent` lets `hintTier=NaN` pass; `buildJitRecallCallouts` returns unbounded callouts when `maxCallouts=NaN`. |

---

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase18-gate1-report.json` SHA-256 `130969f2a335397f295b8143803f1bc9b46ec953177dd7ddd5cbb04aa6d3b7bd` preserved untouched)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (Gate 2 not yet run; canonical IDs `P18-B01`–`P18-B18` frozen above)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (0 `ARCHIVE`/`DELETE` verdicts in Phase 18)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% in Gate 1** (Gate 1 is baseline measurement only)
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 1 only)
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 1 only)
