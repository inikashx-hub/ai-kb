# Phase 19, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 5 real AI-KB & wired Express sessions — Dependable: **YES**
- **Subtraction Pass:** Total LOC dropped from `9,372` post-Gate-2 (`8,881` at Gate-1 baseline) → `7,902` post-Gate-3 (**-1,470 LOC vs. Gate 2**, **-15.7%**; **-979 LOC vs. Gate-1 baseline**, **-11.0%**).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **1,166 tokens**, est. **$0.000207**

## 1. Real AI-KB Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-conformal-cacheweaver-retire-patch` | 0 | 0 | 0 | 0 | `conformal=3/8, prefixDiff=true, sseOk=true, retireBlocked=true, atomicRollback=true` |
| `dogfood-02-dimsteer-citeguard-peem-mcpweb` | 0 | 0 | 0 | 0 | `directives=4, cite=accept, peem=4.06, mcpGapErr=true, closingTags=1, duetMods=3` |
| `dogfood-03-drive-bridge-sync-and-merge` | 0 | 0 | 0 | 0 | `safeFile=evil.md, nestedPromptOk=true, conflicts=prompt, dupFound=true` |
| `dogfood-04-study-pedagogy-and-malleable` | 0 | 0 | 0 | 0 | `ledgerLen=5, coverage=100%, misTag=additive_cancellation_fallacy, withheld=true, mOps=2` |
| `dogfood-05-curriculum-and-knowledge-tracing` | 0 | 0 | 0 | 0 | `stageOk=true, curItems=true, ktMode=deep, boostRel=1.2829, boostTrap=1, queue=5` |

## 2. Subtraction Pass Breakdown

- src/research/mcp/mcp-study-pedagogy.ts: consolidated 4 duplicated domain ledger blocks into LEDGER_DOMAIN_SPECS and factored checkBoundEntity/pushIssue
- src/research/studio/playground-core.ts: removed orphaned 45-line JSDoc block and compacted model specs, stop-words, GroundedCache, CiteGuard, and PEEM helpers
- src/research/studio/playground-patch.ts: removed orphaned 38-line JSDoc block and unified branch thinkingLevel validation plus writeArrayFieldOp
- src/research/studio/playground-mcp-web.ts: removed orphaned JSDoc banner and extracted shared normalizeDuetSignalEntry helper
- src/research/studio/playground-dimsteer.ts: removed orphaned JSDoc banner and compacted TRAP_LEXICON/cue arrays
- src/research/studio/playground-retire.ts: removed orphaned 35-line duplicate JSDoc banner
- src/research/mcp/mcp-study-malleable.ts: compacted enum/label tables and unified sanitizeMalleableControls/validateMalleableControls helpers
- src/research/data/search/curriculum.ts: compacted stage/exam tables and factored matchesDimension predicate helper
- src/research/data/search/knowledge-tracing.ts: removed orphaned JSDoc banner, compacted edge/alias tables into row tuples, removed redundant track_tag max check, and unified candidate topic mapping
- Gate-2 prior narrowing: unexported **10** internal-only exports across 6 Phase-19 modules.

### Post-Gate-3 Module LOC

| Module | Gate-1 Baseline | Post-Gate-2 | Post-Gate-3 | Delta vs. Gate-2 | Delta vs. Gate-1 |
|---|---:|---:|---:|---:|---:|
| `playground-core` | 1519 | 1519 | 1199 | -320 | -320 |
| `playground-mcp-web` | 1021 | 1021 | 967 | -54 | -54 |
| `playground-patch` | 1085 | 1086 | 985 | -101 | -100 |
| `playground-dimsteer` | 521 | 521 | 439 | -82 | -82 |
| `playground-drive-bridge` | 296 | 786 | 786 | +0 | +490 |
| `playground-retire` | 301 | 301 | 266 | -35 | -35 |
| `mcp-study-pedagogy` | 1191 | 1191 | 887 | -304 | -304 |
| `mcp-study-malleable` | 590 | 590 | 497 | -93 | -93 |
| `curriculum` | 499 | 499 | 471 | -28 | -28 |
| `knowledge-tracing` | 1858 | 1858 | 1405 | -453 | -453 |
| **Total** | **8,881** | **9,372** | **7,902** | **-1,470** | **-979** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-dimsteer-hinglish-hint` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 4/4/4 | Response X includes structured calibration tags ensuring pedagogical constraints and trap focus, making it superior for an AI tutor workspace. |
| `ab-02-pedagogy-socratic-scaffold` | `X=baseline,Y=module_on` | **OK** | **module_on** | 4/5/5 · 3/4/1 | Response Y uses effective Socratic questioning without leaking answers. Response X is too vague and basically just tells them the formula. |
| `ab-03-malleable-analogy-adaptation` | `X=module_on,Y=baseline` | **OK** | **module_on** | 3/2/4 · 1/3/1 | Response X attempts the requested analogy and base-shift framing despite some hallucinated geometry text. Response Y is merely a repetition of the prompt. |

## 4. Gate-3 Takeaway

- All 5 end-to-end Phase-19 sessions completed with **0 total friction** while shrinking codebase size strictly below both Gate-2 (**-1,470 LOC**) and Gate-1 (**-979 LOC**) with zero test regressions.
- Raw structured evidence: `benchmarks/phase19-gate3-report.json`.
