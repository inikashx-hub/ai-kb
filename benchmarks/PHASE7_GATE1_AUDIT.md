# Phase 7 — Gate 1 Audit Report (Agent Harness, Loop & Escalation Runtime)

- **Generated:** 2026-12-29T12:15:38.264Z
- **Corpus:** `benchmarks/golden-corpus-phase7.json` (SHA-256: `2244d309cc90653698497e1c17431adc6bd8c5723da784758d4e02a131017538`)
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 6/6 OK, 3152 total tokens, $0.000470 — `self-healing` **3/3** vs baseline **3/3** (989 vs 2163 tokens)
- **Verdict Counts:** `{"SIMPLIFY":5,"FIX + RETEST":5}`
- **Bugs Found:** **6**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `managed-agent-harness` | `SIMPLIFY` | 2328 | 8 | 0% | 100.0% | 100.0% | 0 |
| `agent-loop` | `SIMPLIFY` | 1636 | 15 | 20% | 100.0% | 100.0% | 0 |
| `agent-runtime` | `SIMPLIFY` | 15 | 17 | 0% | 100.0% | 100.0% | 0 |
| `harness-wrappers` | `SIMPLIFY` | 1205 | 8 | 100% | 100.0% | 100.0% | 0 |
| `run-state` | `FIX + RETEST` | 352 | 13 | 26.1% | 66.7% | 100.0% | 1 |
| `gemini-cascade` | `FIX + RETEST` | 1205 | 16 | 38.5% | 25.0% | 100.0% | 1 |
| `provider-escalation` | `FIX + RETEST` | 729 | 2 | 53.3% | 0.0% | 100.0% | 2 |
| `cascade-routers` | `FIX + RETEST` | 1973 | 3 | 59.1% | 0.0% | 100.0% | 1 |
| `self-healing` | `FIX + RETEST` | 1092 | 4 | 92.3% | 75.0% | 100.0% | 1 |
| `agent-loop-compaction` | `SIMPLIFY` | 5 | 2 | 0% | 100.0% | 100.0% | 0 |

## Contract Bugs
- **`P2-RS-01`** (P2) `src/research/agents/run-state.ts:154` — Non-finite nowMs (e.g. NaN) evaluates NaN - lastBeat >= threshold to false, silently keeping orphaned running jobs stuck instead of falling back to Date.now(). *Evidence:* isRunStaleHeartbeat({status:'running', heartbeatMs: now-120s}, {nowMs: NaN}) => false.
- **`P1-GC-01`** (P1) `src/research/agents/gemini-cascade.ts:56` — XHIGH_CAPABLE_MODELS omits gemini-4-neon and gemini-helium, and MINIMAL is only upgraded to LOW for XHIGH_CAPABLE_MODELS instead of all gemini-4-* models (returns HTTP 400 on neon/argon/carbon). *Evidence:* minimal/neon=>MINIMAL, minimal/argon=>MINIMAL, xhigh/helium=>HIGH.
- **`P1-PE-01`** (P1) `src/research/agents/provider-escalation.ts:62` — Duplicate isPrivateOrLocalHost omits trailing-dot normalization, letting http://localhost.:8080 bypass SSRF rejection instead of reusing canonical isPrivateOrLocalHostname from security/primitives.ts. *Evidence:* validateExternalBaseUrl('http://localhost.:8080', fallback) => 'http://localhost.:8080'.
- **`P2-PE-02`** (P2) `src/research/agents/provider-escalation.ts:480` — invokeExternalProvider forwards opts.signal directly with no fallback hard timeout when callers omit signal, risking indefinite hangs on stalled external endpoints. *Evidence:* hasDefaultTimeout=false in invokeExternalProvider.
- **`P2-CR-01`** (P2) `src/research/agents/cascade-routers.ts:1315` — cosineSimilarity computes raw dot product without dividing by vector norms and coerces NaN via Number(x)||0, returning 1.0 on [NaN,1]·[1,1] and 0.25 on [0.5,0]·[0.5,0]. *Evidence:* cosineSimilarity([NaN,1],[1,1])=1, cosineSimilarity([0.5,0],[0.5,0])=0.25.
- **`P2-SH-01`** (P2) `src/research/agents/self-healing.ts:558` — Non-object array args (e.g. ["a","b"]) are silently replaced with {} and reported valid:true, repaired:true when no fields are required. *Evidence:* repairToolArgumentsFromSchema({args:["a","b"]}) => valid=true, repaired=true, args={}.

## Live Gemini Calls (`self-healing.buildSchemaFirstDiagnosticEnvelope` vs raw full tool error dump)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `sh-01-rbi-repo-tool-error:module` | OK | true | 403 | 10879ms | identified defect cleanly |
| `sh-01-rbi-repo-tool-error:baseline` | OK | true | 874 | 1211ms | identified defect cleanly |
| `sh-02-sbi-mock-hinglish-error:module` | OK | true | 288 | 877ms | identified defect cleanly |
| `sh-02-sbi-mock-hinglish-error:baseline` | OK | true | 622 | 484ms | identified defect cleanly |
| `sh-03-utm-duplicate-injection-error:module` | OK | true | 298 | 839ms | identified defect cleanly |
| `sh-03-utm-duplicate-injection-error:baseline` | OK | true | 667 | 1496ms | identified defect cleanly |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 7)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
