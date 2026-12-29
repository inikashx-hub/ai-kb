# Phase 17, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 4 real AI-KB sessions — Dependable: **YES**
- **Subtraction Pass:** Gate-3 deleted dead `ALL_REPO_EDGE_KINDS` (`repo-localization.ts` **-10 lines**) after narrowing **15** unused internal-only exports in Gate 2. Total LOC: `7,762` at Gate-1 baseline → `7,859` post-Gate-3 (**+97**, reflecting Gate-1/2 security, CRLF, OOXML `notesSlides`, and contract-bug guards).
- **Archived (0 Gate 2/3 spend):** `workspace-barrel` (`src/research/workspace/index.ts`, 29 LOC, 0 runtime callers).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **1,307 tokens**, est. **$0.000142**

## 1. Real AI-KB Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-eval-and-safety-triage` | 0 | 0 | 0 | 0 | `execFlagged=true, commentIgnored=true, off=2, costRegressed=true, shipBlocked=true` |
| `dogfood-02-connectors-and-ppr-localization` | 0 | 0 | 0 | 0 | `credUrlBlocked=true, tokenMasked=true, pprHits=4, staleRejected=true, zeroBm25=0` |
| `dogfood-03-harness-lego-and-ultracode` | 0 | 0 | 0 | 0 | `corruptRefused=true, injBlocked=true, timeoutExplicit=true, pemRedacted=true, costRegressed=true, crlfOk=true, verifyErrStatus=error` |
| `dogfood-04-make-studio-catalog-and-ooxml` | 0 | 0 | 0 | 0 | `deepSearch=1, routineCount=1, illegalCtrl=false, notesIsolated=true, xlsxStrFormula=true, uiWired=true` |

## 2. Subtraction Pass Breakdown

- repo-localization.ts: deleted dead zero-ref ALL_REPO_EDGE_KINDS array (-10 lines)
- Gate-2 prior narrowing: unexported 15 internal-only constants/helpers across coding-eval-suite.ts, repo-localization.ts, harness-evolution.ts, lego-rl-trajectory.ts, ultracode-scaling.ts
- workspace-barrel (src/research/workspace/index.ts): kept archived with zero Gate 2/3 spend

### Post-Gate-3 Module LOC

| Module | Status | Gate-1 Baseline | Post-Gate-3 | Delta |
|---|:---:|---:|---:|---:|
| `coding-eval-suite` | ACTIVE | 1587 | 1592 | +5 |
| `code-intelligence` | ACTIVE | 534 | 582 | +48 |
| `code-pack-connectors` | ACTIVE | 352 | 355 | +3 |
| `repo-localization` | ACTIVE | 1252 | 1247 | -5 |
| `harness-evolution` | ACTIVE | 937 | 939 | +2 |
| `lego-rl-trajectory` | ACTIVE | 1096 | 1106 | +10 |
| `ultracode-scaling` | ACTIVE | 1166 | 1169 | +3 |
| `workspace-barrel` | ARCHIVED | 29 | 29 | +0 |
| `catalog` | ACTIVE | 426 | 426 | +0 |
| `ooxml-zip` | ACTIVE | 383 | 414 | +31 |
| **Total** | — | **7,762** | **7,859** | **+97** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-ship-checklist-briefing` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 1/1/1 | Response X provides a well-structured, actionable audit JSON format, whereas Response Y is a disjointed diff fragment lacking proper security evaluation or ship decision. |
| `ab-02-ppr-localization-context` | `X=module_on,Y=baseline` | **OK** | **module_on** | 4/4/4 · 2/2/2 | Response X provides multiple relevant multi-hop files with scores and paths, whereas Response Y only provides a single file. |
| `ab-03-sift-pairwise-judge-rubric` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 1/1/1 | Response Y provides a complete, rigorous prompt framework with structured JSON output, whereas Response X is merely a placeholder prompt. |

## 4. Gate-3 Takeaway

- All 4 end-to-end Phase-17 sessions completed with **0 total friction** (explicit archive-corruption refusal, 429/timeout fallback transparency, and Make Studio `item` wiring all behaved as designed).
- Deleted dead `ALL_REPO_EDGE_KINDS` and kept all 15 Gate-2 narrowed exports unexported with zero runtime regressions.
- Raw structured evidence: `benchmarks/phase17-gate3-report.json`.
