# Phase 9 Gate-3 Audit Report — Real Subtraction & Dogfooding

- **Status:** **`PENDING_DOGFOOD`** (`dependable: false`)
- **Report JSON:** `benchmarks/phase9-gate3-report.json`
- **Why not passed:** No multi-session real AI-KB study/research dogfood logs exist yet. Scripted unit assertions and same-hour synthetic checks do NOT qualify as dogfooding.

---

## 1. LOC Subtraction Ledger

| Module | `gate1Loc` | `gate2Loc` | `gate3Loc` | `netDelta` | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `project-core.ts` | 156 | 156 | 156 | `0` | Barrel |
| `project-helpers.ts` | 445 | 445 | 445 | `0` | `KEEP` |
| `artifacts-memory.ts` | 1,817 | 1,817 | 1,817 | `0` | `SIMPLIFY_DEFERRED` |
| `library-edge.ts` | 1,211 | 1,211 | 1,211 | `0` | `SIMPLIFY_DEFERRED` |
| `retrieval-grounding.ts` | 966 | 966 | 966 | `0` | `SIMPLIFY_DEFERRED` (1/14 runtime exports wired) |
| `routing-tools.ts` | 568 | 573 | 573 | **`+5`** | `P9-B02` (`gemini-helium` `XHIGH` alignment) |
| `thread-dag.ts` | 1,980 | 1,980 | 1,980 | `0` | `SIMPLIFY_DEFERRED` |
| `threads-synthesis.ts` | 4 | 4 | 4 | `0` | Barrel |
| `chat-attachments.ts` | 361 | 379 | 379 | **`+18`** | `P9-B04` (`droppedAttachments` observability) |
| **Total** | **7,508** | **7,531** | **7,531** | **`+23`** | Plus 4 stale compiled `web/research/studio/project/context-artifacts.*` files removed |

**Why `netDelta >= 0`:** Both additions were mandatory Gate-1 bug fixes (`P9-B02` +5 LOC, `P9-B04` +18 LOC). The broader `SIMPLIFY` deletion pass across `artifacts-memory.ts`, `library-edge.ts`, `retrieval-grounding.ts`, and `thread-dag.ts` is deferred until the coupled test assertions in `tests/project-core.test.mjs`, `tests/qbat-core.test.mjs`, and `tests/contextpilot-core.test.mjs` are scoped/decoupled.

---

## 2. Next Required Steps to Exit Gate 3
1. Run ≥3 real multi-session AI-KB study/research sessions covering attachments, mentor profile edits, thread branching, and edge sync; log date, prompt/query, friction observed, and outcome here.
2. Execute the deferred `SIMPLIFY` pass targeting `retrieval-grounding.ts` (`966 LOC` → `~100 LOC` index helper or merge into `project-core`), plus unused test-only exports in `library-edge.ts`, `artifacts-memory.ts`, and `thread-dag.ts`.
3. Investigate whether `src/server/routes/project-chat.ts` needs passage text alongside `buildCoordinatorRetrievalGrounding`'s index-only output.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`phase9-gate1-report.json` untouched).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P9-B01`–`P9-B05`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (and stale compiled `context-artifacts.*` removed).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% body LOC cut** (`SIMPLIFY_DEFERRED`).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no blind A/B judge executed).
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
