# Phase 16, Gate 2 Audit — Fix, Shrink, Real Wiring & Single-User Safety

- **Scope:** 10 Phase-16 Workspace Memory, Verification & Evidence modules + wired runtime paths (`lib/coding-verify.mjs`, `lib/coding-mutation-runner.mjs`, `lib/coding-stratum-memory.mjs`, `lib/coding-telemetry-assay.mjs`, `lib/coding-ship-review.mjs`, `lib/coding-history-checkpoints.mjs`, `server-coding.mjs`, `server-sandbox.mjs`, `server-microvm-worker.mjs`, `src/server/services/chat-loop.ts`, `src/server/services/chat-loop-managed-loop.ts`)
- **Status:** **PASS** — **0 P0 / 0 P1 / 0 P2 open** (1 pre-existing `.quality-baseline.json` ratchet note unrelated to these edits)
- **Verification:** **58/58 tests passed** (53 unit/Gate-1 harness tests across all 10 modules + 5 deterministic Gate-2 safety tests) · **47/47 smoke checks passed** · Clean rebuild & `verify-build.mjs` passed (**220 artifacts**, 0 orphaned)
- **Structured Artifact:** `benchmarks/phase16-gate2-report.json`

## 1. Gate-1 Bug Regressions Re-Verified

All 12 named Gate-1 bugs (`RM-BUG-01`, `RM-BUG-02`, `EP-BUG-01`, `EP-BUG-02`, `STR-BUG-prov-05-mcp-web-source`, `ACE-BUG-01`, `DRA-BUG-01`, `EL-BUG-el-04-echo-redirect-breaker`, `EL-BUG-el-05-ls-semicolon-breaker`, `MUT-BUG-01`, `ASY-BUG-01`, `ASY-BUG-02`) plus `dra-05-out-of-scope-file` pass deterministically in `scripts/audit-phase16-gate2.test.ts`.

## 2. Gate-2 Fixes Closed

| ID | Severity | Location | Root Cause | Fix & Verification |
|---|:---:|---|---|---|
| `G2-P1-1` | P1 | `lib/coding-mutation-runner.mjs` (`TEST_FILE_RE`) | Duplicate `tests?\/spec` typo left unfixed in the wired runner, so `overlayTestFiles` skipped `tests/helper.js` during Red->Green base reproduction. | Changed to `tests?` matching `mutation-verify.ts`. Verified on a real temp git repo with `runReproTestRedGreen`. |
| `G2-P1-2` | P1 | `src/research/workspace/delta-residue.ts` (`classifyHunkResidue`) | Out-of-scope overlap matched generic directory prefixes like `src`, so `src/unrelated-theme.css` escaped flagging when `targetFiles` was `['src/calc.ts']`. | Added `PATH_STOPWORDS` (`src`, `lib`, `app`, `pkg`, `web`, `server`, `dist`, `internal`, `index`, `main`) during out-of-scope keyword overlap. Verified `dra-05-out-of-scope-file` now flags `1/1`. |
| `G2-P1-3` | P1 | `lib/coding-verify.mjs` & `src/research/workspace/patch-verification.ts` (`verifyPatch`, `computePatchVerificationReport`) | Exceptions from `blindVerifierFn` (HTTP 429/503/timeout/crash) were stored in `blindSkippedReason`, masquerading as intentional skips (`retrace.status = 'skipped'`). | Added `blindError` input and `retrace.status = 'error'`, `retrace.error`, and `blindVerifierFailed: true` on the report. Verified with thrown 429 and 503 cases. |
| `G2-P1-4` | P1 | `src/server/services/chat-loop.ts` & `src/server/services/chat-loop-managed-loop.ts` (`summarizeExpressLoopHistory`, `runBlindVerifier`) | `summarizeExpressLoopHistory` swallowed errors with bare `catch {}` and returned `null`, causing `runBlindVerifier` to feed `''` silently into JSON parsers. | Added optional `onError` hook to `summarizeExpressLoopHistory` and threw a descriptive `Error` from `runBlindVerifier` when the model call fails. |

## 3. `SIMPLIFY` Surface Cleanup & Reach Findings

- **Dead functions deleted:** `0` — full repo-wide scan confirmed every exported function across all 10 modules is used in production, sibling research modules, or direct unit tests.
- **Public API narrowed (5 `export` keywords removed from internal-only constants/helpers with zero external callers):**
  - `src/research/workspace/ace-playbook.ts`: `DEFAULT_MAX_PLAYBOOK_BULLETS`, `DEFAULT_MAX_PLAYBOOK_HISTORY`
  - `src/research/workspace/assay-evidence.ts`: `DEFAULT_MAX_ASSAY_RECORDS`
  - `src/research/workspace/checkpoint-elision.ts`: `computeStableDigestHex`
  - `src/research/workspace/delta-residue.ts`: `groupHunksByFileAndFunction`

## 4. Single-User Safety Test Coverage (`scripts/audit-phase16-gate2.test.ts`)

- **Regressions:** All 12 Gate-1 contract bugs + `dra-05-out-of-scope-file`.
- **P0 (Data loss / local compromise):** Wired `recordSubtaskEpisode` rejects `external_mcp` sources and HTML-comment `ws_gmail_send_draft` injection payloads; wired `applyPlaybookDeltas` blocks poisoned delta ops.
- **P1 (Silent wrong answer / broken core flow):** Wired `verifyPatch` surfaces HTTP 429/503/timeout failures via `retrace.status = 'error'` + `blindVerifierFailed: true`; malformed JSON from blind verifier fails closed across reconstruction, reconciliation, and aspect parsers; wired `runReproTestRedGreen` overlays `tests/helper.js` and detects Red->Green accurately.
- **P2 (Quota / latency blowups):** `createMicroVmWorkerAdapter` opens circuit on HTTP 503, propagates `AbortSignal` and surfaces timeout rejections, and `createOverlappedSyncScheduler` preserves ordering and settles rejected tasks cleanly without hanging `flush()`.

## 5. Open Pre-Existing Note

- `npm run lint` passes all 3 `tsc --noEmit` configs, syntax checks, and boundary checks; it flags the pre-existing `.quality-baseline.json` ratchet (`topSingletons: 111 > baseline 108 (+3)`), untouched by Phase-16 Gate-2 edits.
