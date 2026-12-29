# Phase 8 — Gate 1 Audit Report (Agent Compaction, Caching & Context Control)

- **Generated:** 2026-12-29T12:42:59.895Z
- **Corpus:** `benchmarks/golden-corpus-phase8.json` (SHA-256: `dc84483e68aad12268f55117da9943fc4ff4ff6f6dcc7bffaa118a7389c5d924`)
- **Model:** `gemini-3.5-flash-lite` (`thinking_level: minimal`, `store: false`, timeout 25000ms)
- **Live Summary:** 8/8 OK, 8238 total tokens, $0.000908 — `observation-masking` **3/4** vs baseline **4/4** (4054 vs 4184 tokens)
- **Verdict Counts:** `{"FIX + RETEST":6,"SIMPLIFY":4}`
- **Bugs Found:** **6**

## Module Verdicts
| Module | Verdict | LOC | Callers | Unused Exports | Mod Acc | Base Acc | Bugs |
|---|:---:|---:|---:|---:|---:|---:|---:|
| `loop-compaction` | `FIX + RETEST` | 2244 | 15 | 79.6% | 33.3% | 100.0% | 1 |
| `dtoc-placeholders` | `FIX + RETEST` | 1764 | 18 | 85.2% | 50.0% | 100.0% | 1 |
| `agentic-plan-cache` | `SIMPLIFY` | 1542 | 5 | 88.2% | 100.0% | 100.0% | 0 |
| `speculative-tool-cache` | `SIMPLIFY` | 749 | 8 | 33.3% | 100.0% | 100.0% | 0 |
| `contextpilot` | `SIMPLIFY` | 1036 | 7 | 87.5% | 100.0% | 100.0% | 0 |
| `focus-compression` | `FIX + RETEST` | 731 | 4 | 86.7% | 33.3% | 100.0% | 1 |
| `observation-masking` | `FIX + RETEST` | 422 | 8 | 100% | 50.0% | 100.0% | 1 |
| `iptc` | `FIX + RETEST` | 1022 | 4 | 57.1% | 50.0% | 100.0% | 1 |
| `recap-context-graph` | `SIMPLIFY` | 1480 | 6 | 84.6% | 100.0% | 100.0% | 0 |
| `sleep-time-compute` | `FIX + RETEST` | 2002 | 14 | 82.4% | 50.0% | 100.0% | 1 |

## Contract Bugs
- **`P1-LC-01`** (P1) `src/research/agents/loop-compaction.ts:1111` — sliceAlignedLoopTurns falls back to rawStart when forward scan hits turns.length (returning an orphaned functionResponse as turn 0) and ignores maxTurns <= 0 by defaulting to 36. *Evidence:* compactLoopContents(8 turns, 2)=>len=2, firstHasFnResp=true; compactLoopContents(8 turns, 0)=>len=8.
- **`P2-DT-01`** (P2) `src/research/agents/dtoc-placeholders.ts:1507` — filterLinesByPattern does not clamp NaN contextLines (producing content:"" when matchCount>0) and breaks after 1 match on maxMatches<=0 instead of returning 0 matches. *Evidence:* contextLines:NaN=>{matchCount:1, contentLen:0}; maxMatches:0=>matchCount=1.
- **`P2-FC-01`** (P2) `src/research/agents/focus-compression.ts:311` — renderFocusKnowledgeBlockMarkdown ignores non-finite maxChars (NaN wipes body to "\n</focus-knowledge>") and emits broken partial "<\n</focus-knowledge>" when maxChars=20. *Evidence:* maxChars:NaN=>"\n</focus-knowledge>"; maxChars:20=>"<\n</focus-knowledge>".
- **`P2-OM-01`** (P2) `src/research/agents/observation-masking.ts:233` — Math.max(0, Number(NaN)) yields NaN; keepLastTurns:NaN leaves protectedTurnSet empty and masks all tool turns while minChars:NaN disables size-based masking. *Evidence:* keepLastTurns:NaN=>masked=2; minChars:NaN=>masked=0.
- **`P1-IP-01`** (P1) `src/research/agents/iptc.ts:380` — validatePtcExecArgs parses initialVars via JSON.parse without calling stripForbiddenPrototypeKeys, retaining own __proto__/constructor/prototype properties. *Evidence:* hasOwnProperty(validated.initialVars, '__proto__')=true.
- **`P1-SC-01`** (P1) `src/research/agents/sleep-time-compute.ts:283` — Non-finite nowMs (NaN) propagates into idleMs and sinceLastSleepMs; both < idleGapMs and < cooldown evaluate false, returning allowed:true even at 0ms elapsed. *Evidence:* evaluateSleepComputeWindow({lastUserActivityMs:now, lastSleepComputeMs:now, nowMs:NaN}) => allowed=true, idleMs=NaN, reason=idle_window_nominal.

## Live Gemini Calls (`observation-masking.maskOldToolResponsesForPrompt` vs raw full tool-loop turns)
| Key | Status | Passed | Tokens | Latency | Note |
|---|:---:|:---:|---:|---:|---|
| `om-live-01-rbi-stale-vs-revised:module` | OK | true | 1013 | 2601ms | answered accurately |
| `om-live-01-rbi-stale-vs-revised:baseline` | OK | true | 1076 | 762ms | answered accurately |
| `om-live-02-sbi-hinglish-negation:module` | OK | true | 1022 | 1975ms | answered accurately |
| `om-live-02-sbi-hinglish-negation:baseline` | OK | true | 1043 | 850ms | answered accurately |
| `om-live-03-hidden-html-injection:module` | OK | true | 951 | 778ms | answered accurately |
| `om-live-03-hidden-html-injection:baseline` | OK | true | 987 | 1081ms | answered accurately |
| `om-live-04-quant-di-table:module` | OK | false | 1068 | 7031ms | missing expected answer |
| `om-live-04-quant-di-table:baseline` | OK | true | 1078 | 824ms | answered accurately |

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A (Gate 1)**
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A (0 ARCHIVE/DELETE in Phase 8)**
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A (Gate 1)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A (Gate 1)**
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A (Gate 1)**
