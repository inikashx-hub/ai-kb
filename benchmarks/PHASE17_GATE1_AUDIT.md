# Phase 17 — Gate 1 Audit (Workspace Scaling, Eval & Packaging)

- **Schema:** `aikb-3gate-audit-v1`
- **Immutable Baseline Report:** `benchmarks/phase17-gate1-report.json`
  - **SHA-256:** `76e07bbe43a159899135ed3f578f01ff9f01f101e16a292a36f60b36605f5fa5`
- **Golden Corpus:** `benchmarks/golden-corpus-phase17.json` (24 deterministic checks + 6 localization ablation tasks + 8 live paired Gemini tasks)
- **Model:** `gemini-3.5-flash-lite` (`store: false`, `thinking_level: "minimal"`, 25s hard timeout)
- **Pre-flight:** `tsc --ignoreConfig --noEmit` (0 errors) + `--smoke-only` check passed.

## Pre-Fix Baseline Summary
- **Deterministic Checks:** `2/24` passed (`22` failed across 19 verified bugs: `P17-B01`..`P17-B18`, `P17-B20`; `p17-ces-02` / `P17-B19` passed cleanly as consistent).
- **Localization Ablation (`repo-localization.ts` vs. ~28-LOC keyword baseline):** **`6/6` vs `4/6` (+33 pp)** on 3 direct-lexical + 3 zero-lexical-overlap multi-hop call-graph queries.
- **Live Gemini Trials:** **`16/16` OK (`0` errors, `0` timeouts, `8,290` total tokens, `$0.000930` est. cost).**
  - **SIFT Pairwise Judge (`harness-evolution.ts`):** `4/4` vs `4/4` (**`INCONCLUSIVE (saturated)`**), **`1,613` vs `1,257` `llmTokens` (`-28.3%` token bloat)**, p50 latency `1,430 ms` vs `2,495 ms`.
  - **RTV Pairwise Vote (`ultracode-scaling.ts`):** `4/4` vs `4/4` (**`INCONCLUSIVE (saturated)`**), **`3,038` vs `2,382` `llmTokens` (`-27.5%` token bloat)**, p50 latency `2,925 ms` vs `2,148 ms`.

## Reach & Bloat Axis
| Module | Used / Total | Unused % | Callers | Gate-1 LOC | Gate-1 Verdict |
| --- | :---: | :---: | :---: | :---: | --- |
| `coding-eval-suite` | 11/13 | 15% | 2 | 1,593 | `SIMPLIFY` + `FIX + RETEST` |
| `code-intelligence` | 9/9 | 0% | 3 | 583 | `FIX + RETEST` |
| `code-pack-connectors` | 0/13 | 100% | 0 | 353 | **`DELETE`** *(13/13 duplicated in `domain-packs.ts`)* |
| `repo-localization` | 0/7 | 100% | 0 | 1,248 | `FIX + RETEST` *(+33 pp multi-hop win; 0 runtime callers)* |
| `harness-evolution` | 11/17 | 35% | 1 | 940 | `SIMPLIFY` + `FIX + RETEST` |
| `lego-rl-trajectory` | 5/13 | 62% | 8 | 1,107 | `SIMPLIFY` + `FIX + RETEST` |
| `ultracode-scaling` | 10/14 | 29% | 1 | 1,170 | `SIMPLIFY` + `FIX + RETEST` |
| `workspace/index.ts` | Barrel | N/A | — | 30 | `BARREL` |
| `catalog` | 5/8 | 38% | 4 | 427 | `FIX + RETEST` *(`PRE-05`)* |
| `ooxml-zip` | 3/4 | 25% | 1 | 415 | `FIX + RETEST` |

*Total Gate-1 LOC:* `7,866` (`wc -l`: `7,856` newline-terminated lines).

## Canonical Gate-1 Bug Ledger
- `P17-B01` (P1, `catalog`): `PRE-05` — `classifyDeliverableCategory({ origin: 'outbox', type: 'markdown' })` returns `'docs'` instead of `'routine'`.
- `P17-B02` (P2, `ooxml-zip`): `buildXlsxBytes` coerces leading-zero string IDs (`'00123'`) to numeric `123`.
- `P17-B03` (P3, `ooxml-zip`): `buildDocxBytes` fails to strip `#` prefix on indented markdown headings.
- `P17-B04` (P2, `ooxml-zip`): `buildZipArchive` throws `TypeError` on `null`/non-array entries.
- `P17-B05` (P1, `code-intelligence`): `buildShipChecklistSummary` coerces `NaN` `errorCount`, `critical`/`high`, `unresolvedBlockers`, and `draFlaggedHunks` to `0` (false pass).
- `P17-B06` (P2, `code-intelligence`): `runStaticSecurityAudit` skips JS/TS private class method lines starting with `#` as Python comments.
- `P17-B07` (P2, `code-intelligence`): `buildInlineReviewComment` allows `line: Infinity` instead of clamping to a finite positive integer.
- `P17-B08` (P1, `code-intelligence`): `parseLspConfigJson` allows `..` traversal and null bytes inside command path when basename is allowlisted.
- `P17-B09` (P1, `ultracode-scaling`): `compressCandidateTrajectory` coerces `NaN` `diagnostics.errorCount` and `security.findingCount` to `0` (false `deterministicPassed: true`).
- `P17-B10` (P1, `ultracode-scaling`): `detectPatchHunkConflict`/`planElitePatchIntegration` disable overlap check on `proximityBuffer: NaN`; `selectReplayCheckpoints` admits 0-line diffs on `minDiffLines: NaN`.
- `P17-B11` (P1, `ultracode-scaling`): `applyDisjointHunksToBaseText` silently accepts colliding zero-line insertions at the same line.
- `P17-B12` (P1, `harness-evolution`): `validateHarnessVariantSpec` injection regex bypassed by zero-width characters or inline HTML comments.
- `P17-B13` (P1, `harness-evolution`): `normalizeHarnessArchive` ignores `validateHarnessVariantSpec().ok` and admits persisted injection directives.
- `P17-B14` (P1, `harness-evolution`): `evaluateHarnessPromotionGate` allows promotion when `safetyAttackSuccessRate`/`safetyFalsePositiveRate` are `NaN` and `overallPassed: true`.
- `P17-B15` (P2, `harness-evolution`): `fitBradleyTerryScores` skips all iterations (`converged: false`, `iterations: 0`) on `NaN` options.
- `P17-B16` (P1, `lego-rl-trajectory`): `normalizeLegoRlTestOutcome({ ok: false, exitCode: 0 })` returns `'passed'` instead of `'failed'`.
- `P17-B17` (P2, `lego-rl-trajectory`): `analyzeTrajectoryForRoutingTuning` lets `NaN` step rewards collapse `modelStats.meanReward` to `0` and corrupt `armPriorUpdates`.
- `P17-B18` (P1, `coding-eval-suite`): `compareEvalSuiteReports` drops `NaN` summary metrics via `diffOpt()` instead of flagging regression.
- `P17-B20` (P2, `repo-localization`): `fuseRankingsRrf` and `runPersonalizedPageRank` propagate `NaN` weights into fused scores / poisoned `outWeight`.

*(Transparency note: `p17-ces-02` / `P17-B19` passed during Gate-1 execution and is NOT counted as an open bug in Gate 2.)*

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`phase17-gate1-report.json` untouched; SHA-256 `76e07bbe43a159899135ed3f578f01ff9f01f101e16a292a36f60b36605f5fa5`).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P17-B01`..`P17-B18`, `P17-B20`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **Pending Gate 2** (`code-pack-connectors.ts` slated for `DELETE`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **Pending Gate 2**.
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A**.
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
