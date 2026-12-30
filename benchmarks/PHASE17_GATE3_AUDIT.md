# Phase 17 — Gate 3 Audit (Subtraction & Dogfooding)

- **Status:** **`PENDING_DOGFOOD`** (`dependable: false`)
- **Dogfood Sessions Logged:** `0` (scripted unit/retest checks do NOT satisfy dogfooding).

## Subtraction & LOC Ledger
| Module | Gate-1 LOC | Gate-2 LOC | Gate-3 LOC | Net Delta |
| --- | ---: | ---: | ---: | ---: |
| `coding-eval-suite.ts` | 1,593 | 1,606 | 1,606 | +13 |
| `code-intelligence.ts` | 583 | 617 | 617 | +34 |
| `code-pack-connectors.ts` | 353 | **0 (DELETED)** | **0** | **-353** |
| `repo-localization.ts` | 1,248 | 1,256 | 1,256 | +8 |
| `harness-evolution.ts` | 940 | 966 | 966 | +26 |
| `lego-rl-trajectory.ts` | 1,107 | 1,112 | 1,112 | +5 |
| `ultracode-scaling.ts` | 1,170 | 1,218 | 1,218 | +48 |
| `workspace/index.ts` | 30 | 29 | 29 | -1 |
| `catalog.ts` | 427 | 426 | 426 | -1 |
| `ooxml-zip.ts` | 415 | 420 | 420 | +5 |
| **Total** | **7,866** *(7,856 `wc -l`)* | **7,650** | **7,650** | **-216** *(-206 `wc -l`)* |

Deleting `code-pack-connectors.ts` removed **353 lines** of verbatim dead duplicate code (and reduced `topSingletons` by 1). The remaining `+137` to `+147` lines across the 8 patched modules are fail-closed validation and injection-hardening guards (`P17-B01`..`P17-B18`, `P17-B20`). A dedicated subtraction pass remains open for the 6 `SIMPLIFY_DEFERRED` modules (`>600` LOC) and the two live-trial prompts with token bloat (`sift_judge`: `-26.2%`, `rtv_vote`: `-28.9%`).

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**.
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P17-B01`..`P17-B18`, `P17-B20`; `P17-B19` excluded as already passing).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`code-pack-connectors.ts` deleted; `ZERO_REFS`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO for remaining 6 modules** (`-353` LOC removed via `DELETE`, net `-206` `wc -l` LOC, hence `SIMPLIFY_DEFERRED`).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM-judge calls).
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
