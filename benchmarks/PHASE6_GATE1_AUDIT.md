# Phase 6 — Gate 1 Audit Report (MCP Protocol, Identity & Trust Gateways)

- **Generated:** 2026-12-29T12:08:48.197Z
- **Corpus:** `benchmarks/golden-corpus-phase6.json` (SHA-256: `1afe25b9935affac30b92f1eeb8afc65783f4e44b214179b57b2392b753754a8`)
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 6/6 OK, 1625 total tokens, $0.000231 — `mcp-shared-context` **3/3** vs baseline **3/3** (510 vs 1115 tokens)
- **Verdict Counts:** `{"SIMPLIFY":8,"ARCHIVE":1,"FIX + RETEST":1}`
- **Bugs Found:** **4**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `mcp-protocol` | `SIMPLIFY` | 658 | 31 | 31.6% | 100.0% | 100.0% | 0 |
| `mcp-identity-gateway` | `SIMPLIFY` | 549 | 7 | 50% | 100.0% | 50.0% | 0 |
| `mcp-oauth-dcr` | `SIMPLIFY` | 3 | 2 | 0% | 100.0% | 100.0% | 0 |
| `mcp-cross-site-trust` | `SIMPLIFY` | 898 | 6 | 33.3% | 100.0% | 50.0% | 0 |
| `mcp-streamable-proxy` | `SIMPLIFY` | 764 | 6 | 14.3% | 100.0% | 50.0% | 0 |
| `mcp-connector-core` | `ARCHIVE` | 1540 | 0 | 36.4% | 0.0% | 100.0% | 2 |
| `mcp-bidirectional-bridge` | `SIMPLIFY` | 816 | 6 | 38.9% | 100.0% | 100.0% | 0 |
| `mcp-shared-context` | `FIX + RETEST` | 1357 | 5 | 66.7% | 60.0% | 100.0% | 2 |
| `mcp-core` | `SIMPLIFY` | 7 | 31 | 0% | 100.0% | 100.0% | 0 |
| `mcp` | `SIMPLIFY` | 25 | 33 | 0% | 100.0% | 100.0% | 0 |

## Contract Bugs
- **`P1-MCC-01`** (P1) `src/research/mcp/mcp-connector-core.ts:205` — SHELL_META_RE omits NUL (\0), allowing NUL-injected stdio command or argument strings past validateStdioCommand. *Evidence:* validateStdioCommand('node', ['server.js\\0--inspect']) => ok=true.
- **`P1-MCC-02`** (P1) `src/research/mcp/mcp-connector-core.ts:793` — PREFERENCE_MANIPULATION_RE and TDP_HIDDEN_EXEC_RE run on raw text without stripping zero-width/bidi characters, allowing stealth directives split with \u200B to evade detection. *Evidence:* quarantined=false, findings=["tdp_injection"].
- **`P2-SCS-01`** (P2) `src/research/mcp/mcp-shared-context.ts:275` — parseScsUri clamps @v0 to revision 1 via Math.max(1, Number(match[4])) instead of rejecting invalid non-positive revision @v0. *Evidence:* parseScsUri('scs://ws/context/key@v0') => ok=true, revision=1.
- **`P2-SCS-02`** (P2) `src/research/mcp/mcp-shared-context.ts:275` — parseScsUri accepts non-safe integer revisions (> Number.MAX_SAFE_INTEGER), risking silent precision loss during version lookup. *Evidence:* parseScsUri('...@v999999999999999999999') => ok=true, revision=1e+21.

## Live Gemini Calls (`mcp-shared-context.computeScsPayloadDelta` vs raw full JSON poll)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `scs-01-live-rbi-poll-delta:module` | OK | true | 202 | 790ms | preserved updated value |
| `scs-01-live-rbi-poll-delta:baseline` | OK | true | 563 | 1647ms | preserved updated value |
| `scs-02-live-sbi-mock-delta:module` | OK | true | 154 | 768ms | preserved updated value |
| `scs-02-live-sbi-mock-delta:baseline` | OK | true | 377 | 872ms | preserved updated value |
| `scs-03-live-hinglish-norm-delta:module` | OK | true | 154 | 656ms | preserved updated value |
| `scs-03-live-hinglish-norm-delta:baseline` | OK | true | 175 | 673ms | preserved updated value |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 6)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
