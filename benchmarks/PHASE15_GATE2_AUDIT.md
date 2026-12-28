# Phase 15, Gate 2 Audit — Fix, Shrink, Real Wiring & Single-User Safety

- **Scope:** 10 Phase-15 Web Search MCP Pipeline modules + wired runtime paths (`server-web-search-mcp.mjs`, `lib/web-search-*.mjs`, `lib/mcp-builtin-study.mjs`, `src/server/services/study-rav-runner.ts`)
- **Status:** **PASS** — **0 P0 / 0 P1 / 0 P2 open** (1 pre-existing `.quality-baseline.json` ratchet note unrelated to these edits)
- **Verification:** **52/52 tests passed** across 5 suites · **22/22 smoke checks passed** · Live `ver-03` re-check passed (`supported` / `entailed`, `488` tokens, `1112ms`)
- **Structured Artifact:** `benchmarks/phase15-gate2-report.json`

## 1. Gate-2 Fixes Closed

| ID | Severity | Location | Root Cause | Fix & Verification |
|---|:---:|---|---|---|
| `G2-P0-1` | P0 | `src/research/mcp/web-search-normalize.ts` (`sanitizeWebEvidenceField`) | Stripped `<script>` tags returned `risk: "medium"` without a directive line match. | Escalated `htmlStripped > 0` with `/<script\b/i` to `risk: "high"`. Verified by Gate-2 `P0-2`. |
| `G2-P1-1` | P1 | `src/research/mcp/web-search-verify.ts` (`evaluateSpanEntailment`) | Compact currency tokens (`₹3cr`) broke `\b...\b` negation regex; `predicateCoverage >= 0.48` downgraded valid Hinglish negation (`ver-03`). | Currency/whitespace-tolerant negation matcher + `0.38` predicate threshold when all positive scalars match with zero conflict and `spanCoverage >= 0.56`. Live `ver-03`: **`supported` / `entailed`**. |
| `G2-P1-2` | P1 | `src/server/services/study-rav-runner.ts` (`runGeminiVlmCritic`) | Checked `if (!parsedReview)` though `parseRavVlmCriticResponse` returns `{ used: false, verdict: 'pass' }` on malformed JSON, causing false circuit-breaker success. | Changed guard to `if (!parsedReview || !parsedReview.used)`. Verified by Gate-2 `P1-3`. |
| `G2-P1-3` | P1 | `src/research/mcp/web-search-ingest.ts` (`buildBiTemporalSupersessionPlan`) | Same-value restatement with a newer `valid_from` left the previous `factId` orphaned with `is_current: true` even after a later revision superseded the newer one. | Roll the previous active record to `is_current: false` with `valid_to` and `superseded_by_id` when replaced by a newer `factId` for the same `factKey`. Verified by Gate-2 `P1-5`. |
| `G2-P1-4` | P1 | `lib/web-search-verify-watch.mjs` (`executeVerifyClaims`) | Silent fallback to deterministic overlap when LLM verification hit 429/503/timeout/bad JSON. | Passed `onError` into `runGeminiFilterPass` and surfaced `structuredContent.llmAuditError` + `usedDeterministicFallback: true`. Verified by Gate-2 `P1-2`. |
| `G2-P2-1` | P2 | `lib/web-search-providers.mjs` (`runGeminiGroundedSearch`, `runGeminiFilterPass`) | No hard timeout when caller `AbortSignal` was null; no abort listener cleanup in `finally`. | Added bounded `AbortController` timeouts (`25s` grounded search, `18s` filter pass), cleanup in `finally`, and optional `onError` hook. Verified by Gate-2 `P2-1`. |

## 2. `SIMPLIFY` Surface Cleanup & Reach Findings

- **Truly dead exports deleted:** `0` — full repo-wide scan across `src/`, `lib/`, `server-*.mjs`, and `web/lib/` confirmed every previously flagged symbol is used internally, by sibling research modules, or by unit tests.
- **Public API narrowed (5 `export` keywords removed from internal-only helpers):**
  - `src/research/mcp/web-search-evidence.ts`: `normalizeUnitVec`
  - `src/research/mcp/pyq-current-affairs.ts`: `detectHitPyqArchetypes`, `extractHitHost`, `buildPyqEventClusterKey`
  - `src/research/mcp/mcp-study-rav.ts`: `STUDY_RAV_CHECKLIST_LABELS`
- **Comment aligned:** `src/research/mcp/pyq-current-affairs.ts:3245` (`atomicPool.length > 0`).
- **Stale test assertions updated (`mcp-study-rav.test.ts` lines 308 & 371):** `lib/mcp-builtin-study.mjs` wraps rendered study HTML inside `buildDoubleIsolatedIframeSrcdoc`, intentionally escaping inner attributes (`data-rav-wrap=&quot;1&quot;`, `id=&quot;contrastPanel&quot;`). Tests now assert both the outer sandboxed iframe shell and the escaped inner DOM — **8/8 passing**.

## 3. Single-User Safety Test Coverage (`scripts/audit-phase15-gate2.test.ts`)

- **P0 (Data loss / local compromise):** SSRF blocking on `web_read_passage`, prompt-injection/script stripping (`flagged: true`, `risk: "high"`), double-isolated MCP iframe `srcdoc` + poisoned HTML blocking, canonical UTM citeKey deduplication.
- **P1 (Silent wrong answer / broken core flow):** Hinglish negated scalar entailment, explicit `429`/`503`/malformed-JSON fallback reporting on `web_verify_claims`, VLM malformed JSON rejection, RaV `clippedElements` failing `layout_clarity`, bi-temporal stale-fact invalidation, `pyq-current-affairs` noise/stale/aggregator filtering.
- **P2 (Quota / latency blowups):** Bounded `runGeminiFilterPass` timeout, `prunePassageWithHybridEvidence` `maxChars` budget & boilerplate reduction, `createTimedLruCache` eviction cap.

## 4. Open Pre-Existing Note

- `npm run lint` passes all 3 `tsc --noEmit` configs, syntax checks, and boundary checks; it flags the pre-existing `.quality-baseline.json` ratchet (`topSingletons: 111 > baseline 108 (+3)`), untouched by this pass.
