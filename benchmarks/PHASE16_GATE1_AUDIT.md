# Phase 16 — Gate 1 Audit (Workspace Memory, Verification & Evidence)

- **Schema:** `aikb-3gate-audit-v1`
- **Immutable Baseline Report:** `benchmarks/phase16-gate1-report.json`
  - **SHA-256:** `5453f2bfee26cf6f8bfe9aba3a26da8da94d6ed802ee6e3dbd49191c82b19681`
- **Golden Corpus:** `benchmarks/golden-corpus-phase16.json` (22 deterministic checks + 8 live paired Gemini tasks)
- **Model:** `gemini-3.5-flash-lite` (`store: false`, `thinking_level: "minimal"`, 25s hard timeout)

## Pre-Fix Baseline Summary
- **Deterministic Checks:** `3/22` passed (`12` verified bugs: `P16-B01`..`P16-B12`).
- **Live Gemini Trials:** `20/20` OK (`11,441` total tokens, `$0.001175` est. cost).
  - **Stratum pruning** (`stratum-memory` + `ace-playbook` + `episodic-commit-memory`): **`4/4` vs `3/4` hits (+25 pp)**, **`934` vs `6,092` `llmTokens` (`+84.7%` token saving)**, `858` vs `6,608` avg `payloadBytes`.
  - **RETRACE verification** (`patch-verification`): **`4/4` vs `4/4` (saturated tie)**, **`3,418` vs `997` `llmTokens` (`-242.8%` token bloat)**, p50 latency `8,285 ms` vs `3,225 ms`. Marked `INCONCLUSIVE (saturated)` with heavy token overhead.

## Reach & Bloat Axis (All 10 Modules Active)
| Module | Used / Total | Unused % | Callers | Gate-1 LOC | Initial Hint |
| --- | :---: | :---: | :---: | :---: | --- |
| `repo-memory` | 16/17 | 6% | 21 | 765 | `SIMPLIFY` |
| `episodic-commit-memory` | 5/13 | 62% | 2 | 752 | `SIMPLIFY` |
| `stratum-memory` | 12/12 | 0% | 4 | 704 | `SIMPLIFY` |
| `ace-playbook` | 5/6 | 17% | 4 | 491 | `FIX + RETEST` |
| `delta-residue` | 2/4 | 50% | 6 | 719 | `SIMPLIFY` |
| `deltabox-checkpoints` | 7/7 | 0% | 2 | 277 | `KEEP` |
| `checkpoint-elision` | 11/14 | 21% | 5 | 680 | `SIMPLIFY` |
| `patch-verification` | 9/9 | 0% | 1 | 527 | `FIX + RETEST` |
| `mutation-verify` | 8/8 | 0% | 2 | 608 | `SIMPLIFY` |
| `assay-evidence` | 6/8 | 25% | 4 | 422 | `KEEP` |

## Canonical Gate-1 Bug Ledger
- `P16-B01` (P1, `ace-playbook`): tag-strip-before-`INJECTION_RE` bypass on `add`/`refine`.
- `P16-B02` (P1, `ace-playbook`): `normalizeAcePlaybook` admitted persisted injection bullets as active.
- `P16-B03` (P2, `ace-playbook`): `dedupThreshold <= 0` collapsed unrelated bullets.
- `P16-B04` (P1, `episodic-commit-memory`): tag-strip-before-`INJECTION_SIGNAL_RE` bypass (plus missing `<task>` tag).
- `P16-B05` (P1, `stratum-memory`): `upsertStratumL1Note` / `reverifyStaleStratumL1Notes` defaulted `gate = { allowed: true }`.
- `P16-B06` (P2, `stratum-memory`): `computeGitCoChangeEdges` lacked backslash normalization and non-finite weight guards.
- `P16-B07` (P1, `mutation-verify`): `minKillScore: NaN` failed all runs; `baseExitCode: NaN` falsely returned `baseRed: true`.
- `P16-B08` (P1, `patch-verification`): `diag.errorCount: NaN` coerced to `0` (false pass); failed reconstruction + null reconciliation received free `0.7` score.
- `P16-B09` (P1, `repo-memory`): `diagnostics.errorCount: NaN` false pass; `nodeCount: NaN` wiped rewind preview to `[]`; uncapped `parseLoopIntervalMs`.
- `P16-B10` (P1, `delta-residue`): `revertHunksFromFileContent` mutated a single content string with mixed `filePath` hunks.
- `P16-B11` (P2, `assay-evidence`): `recordAssayEvidence` accepted invalid check kinds silently dropped on normalize.
- `P16-B12` (P2, `checkpoint-elision`): `controlDigest` only hashed `capabilityVars` key count, missing same-count value mutations.

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`phase16-gate1-report.json` untouched; SHA-256 `5453f2bfee26cf6f8bfe9aba3a26da8da94d6ed802ee6e3dbd49191c82b19681`).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (canonical IDs `P16-B01`..`P16-B12`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (0 archived/deleted; all 10 have 1–21 active runtime callers).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — 0% cut** (deferred explicitly as `SIMPLIFY_DEFERRED` in Gate 2).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM-judge calls).
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
