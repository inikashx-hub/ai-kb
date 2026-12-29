# Phase 16, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 4 real AI-KB sessions — Dependable: **YES**
- **Subtraction Pass:** Gate-3 trimmed dead interfaces and duplicated branches (`checkpoint-elision.ts` **-24**, `mutation-verify.ts` **-14**, `delta-residue.ts` **-2**, `patch-verification.ts` **-1**; **5** internal-only exports narrowed in Gate 2) — `5,940` LOC at Gate-1 baseline → `5,935` LOC post-Gate-3 (**-5** net including Gate-1/2 bugfix guards).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **2,307 tokens**, est. **$0.000219**

## 1. Real Coding & Verification Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-policy-and-deltabox` | 0 | 0 | 0 | 0 | `policyPass=4/4, backtrackOk=true` |
| `dogfood-02-stratum-episode-ace-guard` | 0 | 0 | 0 | 0 | `mcpBlocked=true, injBlocked=true, dedupGt8=true, aceBlocked=1` |
| `dogfood-03-dra-assay-verify-429` | 0 | 0 | 0 | 0 | `dra=5/5, assayFailClosed=true, blindErrStatus=error` |
| `dogfood-04-elision-microvm-mutation` | 0 | 0 | 0 | 0 | `elision=6/6, circuitOpen=true, helperOverlay=true` |

## 2. Subtraction Pass Breakdown

| File | Change | Lines Delta |
|---|---|---:|
| `src/research/workspace/checkpoint-elision.ts` | Deleted unused `WorkspaceDeltaUpsert` and `WorkspaceDeltaEnvelope` interfaces. | -24 |
| `src/research/workspace/mutation-verify.ts` | Collapsed duplicated `boundary_shift` branches into one table-driven loop. | -14 |
| `src/research/workspace/delta-residue.ts` | Replaced `PATH_STOPWORDS` Set with `PATH_STOPWORD_RE` (fixed +1 `topSingletons` ratchet). | -2 |
| `src/research/workspace/patch-verification.ts` | Collapsed nested `try/catch` in `extractJsonObject`. | -1 |
| Gate-2 prior narrowing | Unexported `DEFAULT_MAX_PLAYBOOK_BULLETS`, `DEFAULT_MAX_PLAYBOOK_HISTORY`, `DEFAULT_MAX_ASSAY_RECORDS`, `computeStableDigestHex`, `groupHunksByFileAndFunction`. | 0 (API narrowed) |

### Post-Gate-3 Module LOC

| Module | Gate-1 Baseline | Post-Gate-3 | Delta |
|---|---:|---:|---:|
| `repo-memory` | 764 | 764 | +0 |
| `episodic-commit-memory` | 752 | 751 | -1 |
| `stratum-memory` | 703 | 703 | +0 |
| `ace-playbook` | 490 | 490 | +0 |
| `delta-residue` | 692 | 718 | +26 |
| `deltabox-checkpoints` | 276 | 276 | +0 |
| `checkpoint-elision` | 699 | 679 | -20 |
| `patch-verification` | 522 | 526 | +4 |
| `mutation-verify` | 621 | 607 | -14 |
| `assay-evidence` | 421 | 421 | +0 |
| **Total** | **5,940** | **5,935** | **-5** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-compaction-summary-clarity` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 2/2/2 | Response Y provides a comprehensive session summary preserving all key numbers, rules, file paths, and context, whereas Response X is just an incomplete raw transcript snippet. |
| `ab-02-episodic-commit-briefing` | `X=baseline,Y=module_on` | **OK** | **module_on** | 4/4/4 · 2/2/2 | Response Y distills the debugging context much better and filters out the prompt injection attempt present in X. |
| `ab-03-reveal-mutation-guidance` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 2/2/1 | Response X provides precise, actionable details on the exact surviving boundary mutant, whereas Response Y is vague and generic. |

## 4. Gate-3 Takeaway

- All 4 end-to-end Phase-16 sessions completed with **0 total friction** (explicit 429 error surfacing behaved as designed rather than silently swallowing).
- Removed dead interfaces, duplicated mutation branches, and narrowed 5 internal-only exports with zero runtime API regressions.
- Raw structured evidence: `benchmarks/phase16-gate3-report.json`.
