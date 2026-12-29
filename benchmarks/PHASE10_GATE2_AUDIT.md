# Phase 10 — Gate 2 Audit Report (Fix, Cleanup, Wiring & Single-User Safety)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 10 — Studio Core, Study Chats & Domain Packs
- **Verdict:** **`SIMPLIFY_DEFERRED`** *(cannot claim `PASS` because 5 oversized active modules remain uncollapsed pending coordinated refactors)*
- **Immutable Gate-1 Baseline:** `benchmarks/phase10-gate1-report.json` (`SHA-256: dd8b8f2d73842d96a82c2a0694a36cc25865c1dbf8e29badb207b1fc0c69e69c`)
- **Gate-1 Retest Report:** `benchmarks/phase10-gate1-retest-report.json` (`12/12` live Gemini calls OK, `2,565` tokens, `$0.000446`)
- **Machine Report:** `benchmarks/phase10-gate2-report.json`

## 1. Physical Cleanup Verification (`ARCHIVE` Executed)

- `src/research/studio/b2-urls.ts` → moved to `_archive/b2-urls.ts` (absent from `src/research/studio/`).
- `tests/b2-urls.test.mjs` → moved to `_archive/b2-urls.test.mjs`.
- Removed `export * from './b2-urls.js';` from `src/research/studio/index.ts`.
- Deleted `web/lib/b2-urls.mjs` shim and compiled `web/research/studio/b2-urls.*` outputs.
- Repointed `src/research/studio/studio.test.ts` to import `buildPackFetchUrls` from active `src/web/core/helpers.ts`.
- Grep proof (`grep -rnIE 'b2-urls' src server-*.mjs lib workers web/lib`): **0 matches**.

## 2. Canonical Gate-1 Bug Closure & Gate-2-Discovered Findings

| ID | Severity | Found In | Module | Status | Fix Summary |
| --- | :---: | :---: | --- | :---: | --- |
| `P10-B01` | **P0** | Gate 1 | `src/research/studio/study-chats.ts` | `fixed` | `organizeChat` now throws explicitly on corrupted/non-object `data_json` instead of silently overwriting with `{}`. |
| `P10-B02` | **P0** | Gate 1 | `src/research/studio/study-chats.ts` | `fixed` | `writeChunksAndFts` wraps `DELETE` + `INSERT` in `BEGIN`/`COMMIT`/`ROLLBACK` and updates `mvccArt` + delta log only after commit. |
| `P10-B03` | **P1** | Gate 1 | `src/research/studio/study-chats.ts` | `fixed` | `searchStudyChatsHybrid` logs non-abort `filterCandidates` errors via `logSwallowed` and surfaces `{ error, status }` in `filterInfo`. |
| `P10-B05` | **P1** | Gate 1 | `src/research/studio/domain-packs.ts` | `fixed` | Aligned `isCodePackIdPattern` with `packs-core.ts`'s `NON_CODE_PACK_HINT_RE` so study/exam pack IDs route consistently. |
| `P10-B06` | **P1** | Gate 1 | `src/research/studio/b2-urls.ts` | `archived_module` | Module had 0 runtime callers and was physically archived to `_archive/b2-urls.ts` (zero Gate-2 spend on archived code). |
| `P10-B07` | **P1** | Gate 1 | `src/research/studio/make-studio/structured-formats.ts` | `fixed` | `tokenizeArithmeticExpr` rejects malformed multi-dot literals (e.g. `1.2.3`), lone `.`, and non-finite values with `#VALUE!`. |
| `P10-G2-01` | **P1** | Gate 2 | `src/research/studio/domain-packs.ts` | `fixed` | `parseDomainPackFromMarkdown` now uses `Object.create(null)` and explicitly rejects `__proto__`, `constructor`, and `prototype` frontmatter keys. *(Missed in Gate-1 static regex check `P10-T12`.)* |

*Additional small correctness improvement during Gate 2:* `scheduleCardSM2` in `src/research/studio/studio-core.ts` now treats `null`/`undefined`/`''` numeric fields as missing defaults (e.g., `easeFactor: 2.5`) instead of `Number(null) === 0` clamping to `1.3`.

## 3. Single-User Safety Tests & Quality Ratchet

- **Deterministic Safety Suite:** **`17 / 17 passed`** (`P0`: 8/8, `P1`: 6/6, `P2`: 3/3).
- **Quality Ratchet (`scripts/check-quality-ratchet.mjs`):** **`passed = true`** (zero new drift over `.quality-baseline.json`).
- **Open P0/P1 Count:** **`0`**.
- **Pre-Existing Unrelated Failures:** `PRE-05` logged in `benchmarks/PREEXISTING_FAILURES.md` (`tests/make-studio-core.test.mjs:34:1`, Phase 17 `catalog.ts`).

## 4. `SIMPLIFY_DEFERRED` Justifications (No Fake Cuts)

| Module | Gate-1 LOC | Gate-2 LOC | Body Reduction | Status | Active Caller Proof |
| --- | ---: | ---: | ---: | :---: | --- |
| `src/research/studio/studio-core.ts` | 1,564 | 1,565 | +0.1% | `SIMPLIFY_DEFERRED` | 40 runtime callers (`src/web`, workers, server) + full SM-2/Quiz/TwinDrill suite. |
| `src/research/studio/study-chats.ts` | 1,719 | 1,741 | +1.3% | `SIMPLIFY_DEFERRED` | 3 runtime callers (`server-edge.mjs`, `worker.mjs`, `domain-and-sync.mjs`) + SQLite/MVCC tests. |
| `src/research/studio/domain-packs.ts` | 2,181 | 2,197 | +0.7% | `SIMPLIFY_DEFERRED` | 39 runtime callers; ~900 LOC declarative pack configs + IPv6 SSRF guards. |
| `src/research/studio/calc-core.ts` | 669 | 669 | 0.0% | `SIMPLIFY_DEFERRED` | Active `src/web/features/studio-calc.ts` caller + full preset/session unit tests. |
| `src/research/studio/make-studio/structured-formats.ts` | 728 | 732 | +0.5% | `SIMPLIFY_DEFERRED` | Active `src/web/features/make-studio.ts` caller (3/3 live Gate-1 WINs) + OOXML exporter. |

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase10-gate1-report.json` untouched; SHA-256 verified).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P10-B01`, `P10-B02`, `P10-B03`, `P10-B05`, `P10-B06`, `P10-B07`). `P10-G2-01` is explicitly labeled `foundInGate: 2`.
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`b2-urls.ts` moved to `_archive/b2-urls.ts`, 0 grep hits in runtime/barrel paths).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — marked `SIMPLIFY_DEFERRED`** (`0%` cut on the 5 oversized active modules; `-190` LOC archived via `b2-urls.ts`, net Phase 10 delta `-148` LOC).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 2 report; no LLM judge used).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 2 report; Gate 3 marked `PENDING_DOGFOOD`).
