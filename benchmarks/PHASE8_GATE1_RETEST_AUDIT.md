# Phase 8 — Gate 1 Retest Audit Report (Agent Compaction, Caching & Context Control)

- **Generated:** 2026-12-29T12:44:17.447Z
- **Corpus:** `benchmarks/golden-corpus-phase8.json` (SHA-256: `dc84483e68aad12268f55117da9943fc4ff4ff6f6dcc7bffaa118a7389c5d924`)
- **Original Gate-1 Baseline SHA-256:** `f8cf5bab47fbaf0ca32009875a173983c833dd2ad722a388994ab1eae4d78c5b`
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 8/8 OK, 8236 total tokens, $0.000907 — `observation-masking` **4/4** vs baseline **4/4** (4049 vs 4187 tokens)
- **Verdict Counts:** `{"SIMPLIFY":10}`
- **Bugs Found:** **0**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `loop-compaction` | `SIMPLIFY` | 2251 | 15 | 79.6% | 100.0% | 100.0% | 0 |
| `dtoc-placeholders` | `SIMPLIFY` | 1771 | 18 | 85.2% | 100.0% | 100.0% | 0 |
| `agentic-plan-cache` | `SIMPLIFY` | 1542 | 5 | 88.2% | 100.0% | 100.0% | 0 |
| `speculative-tool-cache` | `SIMPLIFY` | 749 | 8 | 33.3% | 100.0% | 100.0% | 0 |
| `contextpilot` | `SIMPLIFY` | 1036 | 7 | 87.5% | 100.0% | 100.0% | 0 |
| `focus-compression` | `SIMPLIFY` | 736 | 4 | 86.7% | 100.0% | 100.0% | 0 |
| `observation-masking` | `SIMPLIFY` | 432 | 8 | 100% | 100.0% | 100.0% | 0 |
| `iptc` | `SIMPLIFY` | 1024 | 4 | 57.1% | 100.0% | 100.0% | 0 |
| `recap-context-graph` | `SIMPLIFY` | 1480 | 6 | 84.6% | 100.0% | 100.0% | 0 |
| `sleep-time-compute` | `SIMPLIFY` | 2008 | 14 | 82.4% | 100.0% | 100.0% | 0 |

## Contract Bugs
- **0 contract bugs remaining.**

## Live Gemini Calls (`observation-masking.maskOldToolResponsesForPrompt` vs raw full tool-loop turns)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `om-live-01-rbi-stale-vs-revised:module` | OK | true | 1013 | 1538ms | answered accurately |
| `om-live-01-rbi-stale-vs-revised:baseline` | OK | true | 1076 | 476ms | answered accurately |
| `om-live-02-sbi-hinglish-negation:module` | OK | true | 1017 | 970ms | answered accurately |
| `om-live-02-sbi-hinglish-negation:baseline` | OK | true | 1045 | 578ms | answered accurately |
| `om-live-03-hidden-html-injection:module` | OK | true | 951 | 4935ms | answered accurately |
| `om-live-03-hidden-html-injection:baseline` | OK | true | 988 | 6364ms | answered accurately |
| `om-live-04-quant-di-table:module` | OK | true | 1068 | 775ms | answered accurately |
| `om-live-04-quant-di-table:baseline` | OK | true | 1078 | 889ms | answered accurately |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 8)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
