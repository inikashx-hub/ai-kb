# Phase 6 — Gate 1 Retest Audit Report (MCP Protocol, Identity & Trust Gateways)

- **Generated:** 2026-12-29T12:09:28.999Z
- **Corpus:** `benchmarks/golden-corpus-phase6.json` (SHA-256: `1afe25b9935affac30b92f1eeb8afc65783f4e44b214179b57b2392b753754a8`)
- **Original Gate-1 Baseline SHA-256:** `a23613bcc73e4f461e1cbc3930ddcfcc15666cc5f97c60a4268925159001da3e`
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 6/6 OK, 1633 total tokens, $0.000234 — `mcp-shared-context` **3/3** vs baseline **3/3** (510 vs 1123 tokens)
- **Verdict Counts:** `{"SIMPLIFY":10}`
- **Bugs Found:** **0**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `mcp-protocol` | `SIMPLIFY` | 658 | 31 | 31.6% | 100.0% | 100.0% | 0 |
| `mcp-identity-gateway` | `SIMPLIFY` | 549 | 7 | 50% | 100.0% | 50.0% | 0 |
| `mcp-oauth-dcr` | `SIMPLIFY` | 3 | 2 | 0% | 100.0% | 100.0% | 0 |
| `mcp-cross-site-trust` | `SIMPLIFY` | 898 | 6 | 33.3% | 100.0% | 50.0% | 0 |
| `mcp-streamable-proxy` | `SIMPLIFY` | 764 | 6 | 14.3% | 100.0% | 50.0% | 0 |
| `mcp-connector-core` | `SIMPLIFY` | 1541 | 31 | 36.4% | 100.0% | 100.0% | 0 |
| `mcp-bidirectional-bridge` | `SIMPLIFY` | 816 | 6 | 38.9% | 100.0% | 100.0% | 0 |
| `mcp-shared-context` | `SIMPLIFY` | 1373 | 5 | 66.7% | 100.0% | 100.0% | 0 |
| `mcp-core` | `SIMPLIFY` | 7 | 31 | 0% | 100.0% | 100.0% | 0 |
| `mcp` | `SIMPLIFY` | 25 | 33 | 0% | 100.0% | 100.0% | 0 |

## Contract Bugs
- **0 contract bugs remaining.**

## Live Gemini Calls (`mcp-shared-context.computeScsPayloadDelta` vs raw full JSON poll)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `scs-01-live-rbi-poll-delta:module` | OK | true | 202 | 1009ms | preserved updated value |
| `scs-01-live-rbi-poll-delta:baseline` | OK | true | 582 | 671ms | preserved updated value |
| `scs-02-live-sbi-mock-delta:module` | OK | true | 154 | 1843ms | preserved updated value |
| `scs-02-live-sbi-mock-delta:baseline` | OK | true | 366 | 4268ms | preserved updated value |
| `scs-03-live-hinglish-norm-delta:module` | OK | true | 154 | 846ms | preserved updated value |
| `scs-03-live-hinglish-norm-delta:baseline` | OK | true | 175 | 682ms | preserved updated value |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 6)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
