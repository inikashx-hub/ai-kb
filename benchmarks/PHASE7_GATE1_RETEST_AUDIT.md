# Phase 7 — Gate 1 Retest Audit Report (Agent Harness, Loop & Escalation Runtime)

- **Generated:** 2026-12-29T12:16:15.296Z
- **Corpus:** `benchmarks/golden-corpus-phase7.json` (SHA-256: `2244d309cc90653698497e1c17431adc6bd8c5723da784758d4e02a131017538`)
- **Original Gate-1 Baseline SHA-256:** `1d489b11a3a6e55a1a97ffcbe84a1940daae42224ecdce6b461b7db827ff277e`
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 6/6 OK, 3187 total tokens, $0.000484 — `self-healing` **3/3** vs baseline **3/3** (1017 vs 2170 tokens)
- **Verdict Counts:** `{"SIMPLIFY":10}`
- **Bugs Found:** **0**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `managed-agent-harness` | `SIMPLIFY` | 2328 | 8 | 0% | 100.0% | 100.0% | 0 |
| `agent-loop` | `SIMPLIFY` | 1636 | 15 | 20% | 100.0% | 100.0% | 0 |
| `agent-runtime` | `SIMPLIFY` | 15 | 17 | 0% | 100.0% | 100.0% | 0 |
| `harness-wrappers` | `SIMPLIFY` | 1205 | 8 | 100% | 100.0% | 100.0% | 0 |
| `run-state` | `SIMPLIFY` | 353 | 13 | 26.1% | 100.0% | 100.0% | 0 |
| `gemini-cascade` | `SIMPLIFY` | 1209 | 16 | 38.5% | 100.0% | 100.0% | 0 |
| `provider-escalation` | `SIMPLIFY` | 723 | 2 | 56.3% | 100.0% | 100.0% | 0 |
| `cascade-routers` | `SIMPLIFY` | 1984 | 3 | 59.1% | 100.0% | 100.0% | 0 |
| `self-healing` | `SIMPLIFY` | 1096 | 4 | 92.3% | 100.0% | 100.0% | 0 |
| `agent-loop-compaction` | `SIMPLIFY` | 5 | 2 | 0% | 100.0% | 100.0% | 0 |

## Contract Bugs
- **0 contract bugs remaining.**

## Live Gemini Calls (`self-healing.buildSchemaFirstDiagnosticEnvelope` vs raw full tool error dump)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `sh-01-rbi-repo-tool-error:module` | OK | true | 420 | 1284ms | identified defect cleanly |
| `sh-01-rbi-repo-tool-error:baseline` | OK | true | 864 | 1101ms | identified defect cleanly |
| `sh-02-sbi-mock-hinglish-error:module` | OK | true | 288 | 702ms | identified defect cleanly |
| `sh-02-sbi-mock-hinglish-error:baseline` | OK | true | 622 | 706ms | identified defect cleanly |
| `sh-03-utm-duplicate-injection-error:module` | OK | true | 309 | 1126ms | identified defect cleanly |
| `sh-03-utm-duplicate-injection-error:baseline` | OK | true | 684 | 1159ms | identified defect cleanly |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 7)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
