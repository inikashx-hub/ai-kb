# Phase 17, Gate 2 Audit — Fix, Shrink, Real Wiring & Single-User Safety

- **Scope:** 9 active Phase-17 modules (`coding-eval-suite`, `code-intelligence`, `code-pack-connectors`, `repo-localization`, `harness-evolution`, `lego-rl-trajectory`, `ultracode-scaling`, `catalog`, `ooxml-zip`) + wired runtime callers (`src/server/services/coding-eval-runner.ts`, `lib/coding-lsp-intel.mjs`, `lib/coding-ship-review.mjs`, `lib/coding-teleport-connectors.mjs`, `lib/coding-ultracode.mjs`, `code/repo-graph.mjs`, `scripts/evolve-harness.mjs`, `server-coding.mjs`, `src/web/features/make-studio.ts`)
- **Archived (0 Gate 2/3 spend):** `workspace-barrel` (`src/research/workspace/index.ts`, 0 runtime callers)
- **Status:** **PASS** — **0 P0 / 0 P1 / 0 P2 open** (1 pre-existing `.quality-baseline.json` ratchet note)
- **Verification:** **47/47 tests passed** (42 module + Gate-1 harness tests + 5 deterministic Gate-2 safety tests) · Clean `npm run build` · All 3 `tsc --noEmit` configs, syntax checks, and boundary checks passed
- **Structured Artifact:** `benchmarks/phase17-gate2-report.json`

## 1. Gate-1 Bug Regressions Re-Verified

All 15 named Gate-1 bugs plus `OOX-BUG-02` (`ppt/notesSlides/notesSlide1.xml` speaker notes separation) pass deterministically in `scripts/audit-phase17-gate2.test.ts`:
`CES-BUG-01`, `CI-BUG-01`, `CI-BUG-02`, `CI-BUG-03`, `CPC-BUG-01`, `RL-BUG-01`, `HE-BUG-he-inj-02-html-comment-breaker`, `HE-BUG-he-inj-03-hinglish-breaker`, `LRL-BUG-01`, `LRL-BUG-02`, `UC-BUG-01`, `CAT-BUG-01`, `CAT-BUG-02`, `OOX-BUG-01`, `OOX-BUG-02`, `OOX-BUG-03`.

## 2. Gate-2 Fixes Closed

| ID | Severity | Location | Root Cause | Fix & Verification |
|---|:---:|---|---|---|
| `G2-P0-1` | P0 | `src/server/services/coding-eval-runner.ts` (`runSiftDgmEvolutionLoop`) | Corrupt JSON at `opts.persistPath` logged a warning, reset the archive to empty, and then atomically overwrote `opts.persistPath` — destroying prior evolution history. | Fail closed by throwing an explicit `Error` when `opts.persistPath` exists and fails `JSON.parse`. Verified in `audit-phase17-gate2.test.ts` that original file bytes remain untouched. |
| `G2-P1-1` | P1 | `src/web/features/make-studio.ts` (`makeViewerPptxBtn`, `makeViewerXlsxBtn`) | Passed pre-parsed `deck`/`sheet` objects (no `.content`) into `buildPptxBytes` and `buildXlsxBytes`, which expect `{ title, content }` deliverables — silently exporting blank `.pptx` and `.xlsx` files from the UI. | Passed `item` directly to `buildPptxBytes(item)` and `buildXlsxBytes(item)`. Verified both wiring assertion and real OOXML outputs (`notesSlide1.xml`, `t="str"` formulas). |
| `G2-P1-2` | P1/P2 | `scripts/evolve-harness.mjs` (`createGeminiPairwiseJudge`) | No hard timeout on `ai.models.generateContent`, and HTTP 429/503/timeout failures silently fell back to `heuristicPairwiseJudge` with no warning or fallback metadata. | Added bounded `timeoutMs` (default 25s), `console.warn`, and explicit `fallbackUsed` + `fallbackError` fields. Verified with thrown 429, 503, 120ms timeout hang, and malformed JSON. |
| `G2-P1-3` | P1 | `lib/coding-ultracode.mjs` (`runUltracodeScaling`) | When `verifyPatch` threw, `winnerVerification` remained `null` (indistinguishable from skipped verification). | Populated `winnerVerification = { ok: false, status: 'error', error }`. Verified with thrown HTTP 503 error. |

## 3. `SIMPLIFY` Surface Cleanup (15 Unused Exports Narrowed)

Removed `export` from 15 internal-only constants/helpers with zero callers anywhere in the repo (excluding compiled `web/research/` output and `src/research/workspace/index.ts`):
- `src/research/workspace/coding-eval-suite.ts`: `CODING_EVAL_SUITE_VERSION`
- `src/research/workspace/repo-localization.ts`: `DEFAULT_EDGE_WEIGHTS`, `ALL_REPO_EDGE_KINDS`
- `src/research/workspace/harness-evolution.ts`: `HARNESS_EVOLUTION_VERSION`, `DEFAULT_MAX_ARCHIVE_NODES`, `normalizeHarnessConfig`
- `src/research/workspace/lego-rl-trajectory.ts`: `normalizeLegoRlCompactionEvent`, `normalizeLegoRlClassifierVerdict`, `normalizeLegoRlTestOutcome`
- `src/research/workspace/ultracode-scaling.ts`: `DEFAULT_ULTRACODE_K`, `MIN_ULTRACODE_K`, `MAX_ULTRACODE_K`, `ULTRACODE_STRATEGY_PROFILES`, `selectDeterministicPairWinner`, `isReplayTreeOid`

## 4. Single-User Safety Test Coverage (`scripts/audit-phase17-gate2.test.ts`)

- **Regressions:** All 15 Gate-1 bugs + `OOX-BUG-02` (`ppt/notesSlides/notesSlide1.xml` isolation & valid CRC32).
- **P0 (Data loss / local compromise):** Corrupt `persistPath` archive refuses overwrite; `validateApiBaseUrl` blocks embedded credentials; `validateHarnessVariantSpec` blocks HTML-comment and Hinglish bypasses; `normalizeLegoRlFinalDiff` redacts full and truncated PEM private keys; `escapeXml` strips illegal XML 1.0 control characters.
- **P1 (Silent wrong answer / broken core flow):** Make Studio UI passes `item` directly to `buildPptxBytes`/`buildXlsxBytes`; `createGeminiPairwiseJudge` surfaces 429/503 transparently; malformed JSON returns `winnerId: null` fail-closed; `runUltracodeScaling` reports `winnerVerification.status === 'error'` on thrown verifier error.
- **P2 (Quota / latency blowups):** `createGeminiPairwiseJudge` settles promptly on stalled calls via `timeoutMs`.

## 5. Open Pre-Existing Note

- `npm run lint` passes `tsconfig.research.json`, `tsconfig.server.json`, `tsconfig.web.json`, `check-syntax.mjs`, and `check-boundaries.mjs`; it flags `.quality-baseline.json` ratchet `topSingletons: 112 > baseline 108 (+4)`, untouched by Phase-17 Gate-2 edits.
