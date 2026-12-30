# Phase 20 — Gate 3 Audit: Real Subtraction & Dogfooding

- **Schema:** `aikb-3gate-audit-v1`
- **Status:** **`PENDING_DOGFOOD`** (`dependable: false`)
- **Reason:** No real multi-session AI-KB study/research dogfood logs exist yet for Phase 20 modules. Synthetic unit checks do not satisfy Gate 3 dogfooding.

## 1. Exact LOC Subtraction Table

| Module | `gate1Loc` | `gate2Loc` | `gate3Loc` | `netDelta` |
| --- | ---: | ---: | ---: | ---: |
| `src/research/data/aerosketch.ts` | 530 | 540 | 540 | +10 |
| `src/research/data/cav-skiplist.ts` | 672 | 682 | 682 | +10 |
| `src/research/data/permart-contree.ts` | 368 | 377 | 377 | +9 |
| `src/research/data/persistent-thunk.ts` | 217 | 223 | 223 | +6 |
| `src/research/data/qbat.ts` | 1,296 | 1,305 | 1,305 | +9 |
| `src/research/data/tiger-graph.ts` | 518 | 537 | 537 | +19 |
| `src/research/data/transient-seq.ts` | 316 | 329 | 329 | +13 |
| `src/research/data/search/hierarchy.ts` | 196 | 206 | 206 | +10 |
| `src/research/data/search/hipporag-ppr.ts` | 580 | 589 | 589 | +9 |
| `src/research/data/search/misconception-hypergraph.ts` | 709 | 715 | 715 | +6 |
| **Total** | **5,402** | **5,503** | **5,503** | **+101** |

**Justification for `netDelta > 0`:** All `+101` lines were mandatory security and correctness fixes closing `P20-B01`–`P20-B18` (2 P0 Merkle verification defects + 16 P1 finite/prototype/epoch/immutability/negation bugs). No dead-code subtraction pass has been executed yet.

## 2. Dogfooding & Open Gate-2 Follow-Up

- **Logged Sessions:** `0` (`dogfoodSessions: []`).
- **Open Item:** Investigate `P20-G2-01` (standalone `hipporag-ppr` 1-hop dead-end degree bias: `0/6` vs `3/6` accurate against lexical top-2 baseline) and collapse unused exports in `aerosketch`, `cav-skiplist`, `permart-contree`, `qbat`, and `misconception-hypergraph`.

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`0` `ARCHIVE`/`DELETE` modules)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% — deferred (`SIMPLIFY_DEFERRED`)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (`blindAbJudge: null`)
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**
