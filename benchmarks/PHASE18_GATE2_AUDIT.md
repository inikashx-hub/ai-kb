# Phase 18, Gate 2 Audit — Fix, Shrink, Real Wiring & Single-User Safety

- **Scope:** 8 active Phase-18 modules (`proactivity`, `proactivity-triage`, `proactivity-signals`, `proactivity-friction-queues`, `proactivity-evpi`, `procut-pruning`, `prompts-diff`, `mcp-study-memory`) + canonical runtime paths (`src/research/agents/index.ts`, `src/research/agents/cascade-routers.ts`, `src/research/agents/quota-pressure.ts`)
- **Deleted Duplicates (Gate 1 `DELETE`):** `pilot-bandit-router.ts` (1,057 LOC) and `router-r1-cscr.ts` (676 LOC) — **1,733 LOC removed**; `src/research/agents/index.ts` rewired to canonical `cascade-routers.ts`.
- **Status:** **PASS** — **0 P0 / 0 P1 / 0 P2 open** (2 pre-existing out-of-scope repo notes below)
- **Verification:** **34/34 tests passed** (5 Gate-2 safety tests + 4 `mcp-study-memory` tests + 25 `.mjs` core tests across proactivity, procut, pilot-bandit-router, and router-r1-cscr) · Clean `npm run build` · All 3 `tsc --noEmit` configs, syntax checks, and boundary checks passed.
- **Structured Artifact:** `benchmarks/phase18-gate2-report.json`

## 1. Gate-1 Bug Regressions Re-Verified (16/16 Closed)

All 16 named Gate-1 bugs pass deterministically in `scripts/audit-phase18-gate2.test.ts`:
`PBR-BUG-01`, `R1-BUG-01`, `R1-BUG-02`, `PT-BUG-02`, `PT-BUG-03`, `PS-BUG-01`, `PS-BUG-02`, `PS-BUG-03`, `PFQ-BUG-01`, `PFQ-BUG-02`, `PFQ-BUG-03`, `PEVPI-BUG-01`, `PRO-BUG-01`, `PRO-BUG-02`, `PD-BUG-01`, `PD-BUG-02`.

- `src/research/mcp/mcp-study-memory.test.ts:333` updated from `id="contrastPanel"` to `id=&quot;contrastPanel&quot;` to match Phase 14's `srcdoc` CSP sandbox wrapper (consistent with `mcp-study-rav.test.ts:376`).

## 2. Additional Gate-2 Safety Fixes Closed

| ID | Severity | Location | Root Cause | Fix & Verification |
|---|:---:|---|---|---|
| `G2-P0-1` | P0 | `src/research/studio/make-studio/prompts-diff.ts` (`buildPrintableDeliverableHtml`) | Printable HTML rendered `renderedHtml` without a CSP meta tag or stripping of active tags/inline handlers. | Stripped `<script>`, `<iframe>`, `<object>`, `<embed>`, and `on*=` attributes and added strict `Content-Security-Policy` meta tag. Verified in `audit-phase18-gate2.test.ts`. |
| `G2-P1-1` | P1 | `src/research/agents/proactivity-triage.ts` (`encodeEventSignalAtom`) | HTML comments were not stripped before urgency/verb detection, and unguarded `exam date` cleared `isNoiseLike` on Hinglish-negated promo newsletters (`"exam date nahi badla - sirf discount sale hai"`), waking the LLM when an active KG anchor existed. | Stripped HTML comments and added Hinglish exam-update negation guard. Verified both HTML-comment injection and Hinglish promo stay `wakeLlm: false` even with an active `SBI PO` anchor. |
| `G2-P2-1` | P2 | `src/research/agents/proactivity-triage.ts` (`runTier1TriageWithCascade`) | No `timeoutMs` or `AbortSignal` on `defaultCallGemini` / caller invocations, risking hung Tier-1 requests. | Added bounded `timeoutMs` (default 25,000ms), `AbortController`, and caller `signal` propagation with timer cleanup. Verified stalled call settles in ~80ms and pre-aborted signal performs 0 attempts. |

## 3. `SIMPLIFY` Surface Cleanup (8 Unused Exports Narrowed)

Removed `export` from 8 zero-external-caller constants/helpers (plus **1,733 LOC** removed by deleting duplicate routers):
- `src/research/agents/proactivity-triage.ts`: `TIER1_TRIAGE_FALLBACK_MODELS`
- `src/research/mcp/mcp-study-memory.ts`: `STUDY_MEMORY_EMBEDDING_DIMS`, `STUDY_MEMORY_INTERFERENCE_THRESHOLD`, `DEFAULT_STUDY_MEMORY_POLICY`, `sanitizeMemorySlug`, `conceptToEmbeddingText`, `findSharedConceptTokens`, `canonicalPairKey`

## 4. Single-User Safety Test Coverage (`scripts/audit-phase18-gate2.test.ts`)

- **P0 (Data loss / local compromise):** XML attribute escaping in `<kb-artifact title="...">`; printable HTML active-content stripping + CSP; real SHA-256 `manifestDigestSha256` + tamper rejection; HTML-comment injection stripped in wake-gate; `mcp-study-memory` SQLite restart round-trip inside double-iframe CSP `srcdoc`.
- **P1 (Silent wrong answer / broken core flow):** Lowercase JSON Schema payload; Hinglish-negated promo blocked even with active KG anchor; explicit `fallbackUsed`, `failedAttempts`, and `triageError` on HTTP 429, 503, and malformed JSON; Progent block stays `error_recovery`; `DEFER_WAIT`, `active -> proactive`, string `expectedUtility`, negated Socratic bypasses, plural SM-2 flashcards, and CSV overflow column preservation all verified.
- **P2 (Quota / latency blowups):** Bounded `timeoutMs` and caller `AbortSignal` short-circuit on `runTier1TriageWithCascade`; `targetReductionRatio: 0` disables ProCut pruning.

## 5. Open Pre-Existing Out-of-Scope Notes

- `npm run lint` passes all 3 `tsc --noEmit` configs, `check-syntax.mjs`, and `check-boundaries.mjs`; it flags `.quality-baseline.json` ratchet `topSingletons: 113 > baseline 108 (+5)` from pre-existing audit scripts (untouched by Phase-18 production edits).
- `tests/make-studio-core.test.mjs` test 1 fails on `catalog.ts` (Phase 10): expects `'routine'` instead of `'docs'`.
