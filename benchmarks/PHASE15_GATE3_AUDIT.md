# Phase 15, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 4 real AI-KB sessions — Dependable: **YES**
- **Subtraction Pass:** Gate-3 trimmed **27 lines** (3 hardcoded person-name regexes, 2 zero-caller barrel re-exports, and internal telemetry lines in `formatPyqCurrentAffairsSection`) and narrowed **7 exports** across Gates 2–3 (`15,658` LOC at Gate-1 baseline → `15,652` LOC post-Gate-3; net `-6` includes Gate-1/2 bugfix guards + UN/UNSC acronym & snippet/URL lines).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **1,537 tokens**, est. **$0.000166**

## 1. Real Study & Research Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-rbi-bulk-deposit-read-verify` | 0 | 0 | 0 | 0 | `injSafe=true, verdict=supported, entail=entailed` |
| `dogfood-02-bitemporal-policy-update` | 0 | 0 | 0 | 0 | `activeRepoCount=1, activeRepo=6.25%, invalidated=3` |
| `dogfood-03-daily-ca-study-session` | 0 | 0 | 0 | 0 | `kept=2/4, aggBlocked=true, staleBlocked=true, generalizedNameDedup=true` |
| `dogfood-04-study-rav-trace-sandbox` | 0 | 0 | 0 | 0 | `traceOk=true, ravPassed=true, sandboxOk=true` |

## 2. Subtraction Pass Breakdown

| File | Change | Lines Delta |
|---|---|---:|
| `src/research/mcp/pyq-current-affairs.ts` | Deleted 3 hardcoded person-name regexes (generalized UN/UNSC + rare-token dedup) and removed internal telemetry bloat (`Authority Feeds`, `Source Quality`, `Weighted Index`, `Sub-weights`, weight decimals) from `formatPyqCurrentAffairsSection`. | -25 trimmed (+10 added -> -15 net) |
| `src/research/mcp/web-search-mcp.ts` | Removed 2 zero-caller barrel re-exports (`computeRecencyDaysSinceIso`, `BANKING_AUTHORITY_DOMAIN_ALLOWLIST`). | -2 |
| `src/research/mcp/web-search-normalize.ts` | Unexported `computeRecencyDaysSinceIso` and `BANKING_AUTHORITY_DOMAIN_ALLOWLIST`. | 0 (API narrowed) |
| Gate-2 prior narrowing | Unexported `normalizeUnitVec`, `detectHitPyqArchetypes`, `extractHitHost`, `buildPyqEventClusterKey`, `STUDY_RAV_CHECKLIST_LABELS`. | 0 (API narrowed) |

### Post-Gate-3 Module LOC

| Module | LOC |
|---|---:|
| `web-search-normalize` | 2,432 |
| `web-search-verify` | 2,195 |
| `web-search-evidence` | 2,304 |
| `web-search-planning` | 1,718 |
| `web-search-ingest` | 981 |
| `web-search-layout` | 598 |
| `web-search-mcp` | 78 |
| `pyq-current-affairs` | 3,633 |
| `mcp-study-rav` | 749 |
| `mcp-study-trace` | 964 |
| **Total** | **15,652** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-daily-ca-digest` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 4/4/2 | Response Y provides a superior study digest specifically tailored for SBI PO aspirants, incorporating exam-priority tags, target sections, potential examiner traps, and explicit figures which are essential for effective revision. |
| `ab-02-layout-table-readability` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 1/5/1 | Response Y formats the data as a clean, structured Markdown table with headers, making it vastly superior for revision compared to Response X's unformatted text blob. |
| `ab-03-hinglish-verify-rationale` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 1/1/1 | Response X provides a clear verdict, high confidence, and specific verbatim evidence explaining the banking distinction, whereas Response Y provides almost no useful feedback. |

## 4. Gate-3 Takeaway

- All 4 end-to-end Phase-15 study/research workflows completed with **0 friction** (0 wrong answers, 0 retries, 0 confusion, 0 unexpected fallbacks).
- Removed hardcoded one-off regexes and zero-caller barrel re-exports while preserving every active runtime contract.
- Raw structured evidence: `benchmarks/phase15-gate3-report.json`.
