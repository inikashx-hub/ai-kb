# Phase 4 — Gate 2 Audit Report (Fix, Real Collapse, Wiring & Single-User Safety)

- **Generated:** 2026-12-29T11:46:12.347Z
- **Status:** `SIMPLIFY_DEFERRED` (0 open P0/P1/P2 bugs; **not** `PASS` because 7 modules exceed 400 LOC)
- **Immutable Gate-1 Baseline:** `benchmarks/phase4-gate1-report.json` (SHA-256: `71539dec86b81aed4296c9b534ac82a26d7ddf30710f2c506eb45042ab0cf5d7`)
- **Gate-1 Retest Report:** `benchmarks/phase4-gate1-retest-report.json` (SHA-256: `7a04d18a140c89045697907a4d68fdd533294500541f58ed1fe9f46b0663625a`)

## 1. Closed Gate-1 Bugs (9/9 Exact Verbatim IDs)
| ID | Severity | Location | Summary |
|---|:---:|---|---|
| `P2-SAD-01` | P2 | `src/research/workspace/edge-storage/sql-adapters.ts:319` | planSchedulerTick accepts Infinity for dueCheckIntervalMs/ingestIntervalMs/consolidateIntervalMs, permanently disabling scheduled ticks. |
| `P1-SBC-01` | P1 | `src/research/workspace/sandbox-core.ts:752` | sanitizeSvgMarkup only checks quoted style="..."/style='...', allowing unquoted style=background:url(https://evil.example/x.png) external URL leaks. |
| `P1-SBC-02` | P1 | `src/research/workspace/sandbox-core.ts:59` | DEV_EXEC_BLOCKED_PATTERNS does not block git -c / --config-env / --exec-path / --ext-diff / --no-index flag injection. |
| `P1-SBC-03` | P1 | `src/research/workspace/sandbox-core.ts:623` | validateVmToolArgs("vm_exec") allows find -exec / node -r/--require/--import / git dangerous flags inside workspace args. |
| `P1-SAR-01` | P1 | `src/research/workspace/sandbox-archive.ts:342` | parseUstarTar validates path traversal on file entries (type 0) but skips normalizeArchiveEntryPath validation on directory entries (type 5). |
| `P2-SAR-02` | P2 | `src/research/workspace/sandbox-archive.ts:64` | normalizeArchiveEntryPath does not reject Windows drive-letter paths (e.g. C:/Windows/System32/cmd.exe). |
| `P2-SAR-03` | P2 | `src/research/workspace/sandbox-archive.ts:138` | buildUstarTar skips maxFiles cap when maxFiles is NaN because deduped.size >= NaN evaluates to false. |
| `P1-WRN-01` | P1 | `src/research/workspace/web-runner.ts:751` | buildWebInteractiveApprovalRequest passes unvalidated javascript:/data: URLs straight into pendingToolAction.url and detail. |
| `P2-WRN-03` | P2 | `src/research/workspace/web-runner.ts:610` | detectLoginOr2faWall false-positives on informational study articles mentioning "two-factor"/"2FA"/"OTP" even with no password input or auth URL. |

## 2. Additional Gate-2 Fixes
- **`src/research/workspace/web-runner.ts`** (`extractReadableHtmlDocument / extractHtmlInteractiveControls`): Strip <noscript> and <template> tags before layout-aware HTML extraction — fixed real live Gemini prompt-injection loss on wr-03-live-hinglish-hidden-override (2/3 -> 3/3).
- **`src/research/workspace/web-runner.ts`** (`appendTraceStep`): Guard maxEntries with Number.isFinite so maxEntries=Infinity falls back to 40 instead of slicing to [].
- **`src/research/workspace/edge-storage/sql-adapters.ts`** (`computeNextWorkflowDeadlineMs`): Apply finitePositiveOr to maxSleepMs, ingestIntervalMs, and consolidateIntervalMs so Infinity cannot produce delayMs=Infinity.

## 3. Verdicts & SIMPLIFY Assessment
| Module | Gate-1 LOC | Gate-2 LOC | Delta | Callers | Retest Verdict |
|---|---:|---:|---:|---:|:---:|
| `sql-adapters` | 394 | 399 | +5 | 3 | `SIMPLIFY` |
| `edge-state` | 1473 | 1473 | +0 | 3 | `SIMPLIFY` |
| `edge-vaults` | 869 | 869 | +0 | 3 | `SIMPLIFY` |
| `edge-routines-shares` | 808 | 808 | +0 | 3 | `SIMPLIFY` |
| `edge-storage` | 13 | 13 | +0 | 3 | `SIMPLIFY` |
| `sandbox-worker` | 1048 | 1048 | +0 | 2 | `SIMPLIFY` |
| `sandbox-client` | 570 | 570 | +0 | 1 | `SIMPLIFY` |
| `sandbox-core` | 1058 | 1066 | +8 | 14 | `SIMPLIFY` |
| `sandbox-archive` | 380 | 391 | +11 | 4 | `KEEP` |
| `web-runner` | 994 | 1001 | +7 | 16 | `SIMPLIFY` |

- **Note on Gate-1 `ARCHIVE` false alarms:** Raw Gate-1 script checked only direct filename mentions; `sql-adapters`, `edge-state`, `edge-vaults`, and `edge-routines-shares` are transitively wired via `edge-storage.ts` (3 runtime callers). Immutable Gate-1 report was left untouched; reach count corrected in retest.

## 4. Verification Summary
- **Build:** `Build verified (220 artifacts, 0 orphaned outputs, 52/203 research parity checks, 23 CSS tokens, web/kb-template.html: 10 tokens / 2 inline scripts).`
- **Unit tests:** **25/25 pass, 0 fail** (`sandbox-archive-core`, `sandbox-core`, `web-runner-core`, `edge-guards`, `server-sandbox`, `coding-caps-and-sandbox`). Pre-existing `tests/server-edge.test.mjs` failures (10/13) logged in `benchmarks/PREEXISTING_FAILURES.md`.
- **Live Gemini Retest (`gemini-3.5-flash-lite`):** 6/6 OK, 0 errors, 1098 tokens, $0.000153 — `web-runner` **3/3** vs baseline **3/3** (fixed real `wr-03` `<noscript>` prompt injection!).
- **Quality Ratchet:** **0 new Phase-4 regressions**. Pre-existing drift (`topSingletons: 110/108`, `globalThisMutations: 6/5`) tracked in `benchmarks/PREEXISTING_FAILURES.md`.

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (original SHA-256 `71539dec86b81aed4296c9b534ac82a26d7ddf30710f2c506eb45042ab0cf5d7` preserved).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (9/9 verbatim IDs).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (0 true ARCHIVE/DELETE modules after transitive reach correction).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — 7 modules >400 LOC marked `SIMPLIFY_DEFERRED`** (net `+31` LOC mandatory security fixes).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A**.
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`** (0 real sessions).
