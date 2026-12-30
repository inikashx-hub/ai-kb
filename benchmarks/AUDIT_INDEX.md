# AI-KB Unified 20-Phase 3-Gate Audit Index

*Legacy TRL/ROI audits do NOT count as Gate-passed until re-run under the `aikb-3gate-audit-v1` schema.*

| Phase | Focus Area | Gate 1 | Gate 2 | Gate 3 | Legacy Report (Non-Counting) |
| ---: | --- | :---: | :---: | :---: | --- |
| 1 | Security Enforcement & Vault Boundaries | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 2 | Information Flow, Policy & RAC Lineage | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 3 | Auth, Crypto, Isolation & Duet Identity | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 4 | Edge Storage, SQL Adapters & Sandboxes | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 5 | Core Workspace Runtime & Coding Sessions | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 6 | MCP Protocol, Identity & Trust Gateways | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | `benchmarks/PHASE6_AUDIT.md` |
| 7 | Agent Harness, Loop & Escalation Runtime | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | `benchmarks/PHASE7_AUDIT.md` |
| 8 | Agent Compaction, Caching & Context Control | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | `benchmarks/PHASE8_TRL{1,2,3}_AUDIT.md` |
| **9** | **Project Core, Memory & Thread DAG** | **`COMPLETE`** *(retest 0 bugs; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(5/5 G1 bugs fixed; 15/15 safety checks pass)* | **`PENDING_DOGFOOD`** *(netDelta +23 LOC)* | `benchmarks/PHASE9_GATE{1,2,3}_AUDIT.md` |
| **10** | **Studio Core, Study Chats & Domain Packs** | **`COMPLETE`** *(retest OK; 6 G1 bugs; 3W/3T live; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(6/6 G1 + 1 G2 fixed/archived; 17/17 safety pass; `b2-urls` archived)* | **`PENDING_DOGFOOD`** *(netDelta -148 LOC)* | `benchmarks/PHASE10_GATE{1,2,3}_AUDIT.md` |
| **11** | **MCP Routing, Discovery & Directory** | **`COMPLETE`** *(retest 18/18, 0 bugs; -34.7% to -52.0% live tokens; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(7/7 G1 bugs fixed; 19/19 safety pass; ratchet OK)* | **`PENDING_DOGFOOD`** *(netDelta +27 LOC)* | `benchmarks/PHASE11_GATE{1,2,3}_AUDIT.md` |
| **12** | **Search Pipeline & Ranking Core** | **`COMPLETE`** *(retest 16/16, 0 bugs; -29.9%/-31.2% filter tokens & +100 pp CDU recall; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(8/8 G1 bugs fixed; 16/16 safety pass; ratchet OK)* | **`PENDING_DOGFOOD`** *(netDelta +84 LOC)* | `benchmarks/PHASE12_GATE{1,2,3}_AUDIT.md` |
| 13 | Knowledge Graph & Storage Primitives | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 14 | MCP Study Security, Schema & UI Store | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| **15** | **Web Search MCP Pipeline** | **`COMPLETE`** *(retest 15/15, 0 bugs; 15/16 live OK, 1 timeout; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(9/9 v1-retest bugs fixed; 52/52 tests pass; ratchet zero new drift)* | **`PENDING_DOGFOOD`** *(netDelta +57 LOC vs pre-turn)* | `benchmarks/PHASE15_GATE{1,2,3}_AUDIT.md` |
| **16** | **Workspace Memory, Verification & Evidence** | **`COMPLETE`** *(retest 22/22, 0 bugs; stratum +84.6% tok save, RETRACE -232.4%; 19/20 live OK, 1 timeout; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(12/12 G1 + 1 G2 fixed; 68/68 tests pass; ratchet zero new drift)* | **`PENDING_DOGFOOD`** *(netDelta +36 LOC)* | `benchmarks/PHASE16_GATE{1,2,3}_AUDIT.md` |
| **17** | **Workspace Scaling, Eval & Packaging** | **`COMPLETE`** *(retest 24/24, 0 bugs; loc +33 pp; SIFT -26.2% / RTV -28.9% tok; 16/16 live OK; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(19/19 G1 bugs fixed; `code-pack-connectors` deleted -353 LOC; 63/63 tests pass; `PRE-05` resolved; ratchet 0 new drift)* | **`PENDING_DOGFOOD`** *(netDelta -206 `wc -l` LOC)* | `benchmarks/PHASE17_GATE{1,2,3}_AUDIT.md` |
| **18** | **Agent Routing & Proactivity Subsystems** | **`COMPLETE`** *(retest 18/18 det., 0 bugs; wake +25 pp; ProCut safety 3/3; live triage 4/6 vs 6/6, +93.5% tok; 12/12 live OK; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(18/18 G1 bugs fixed; 63/63 tests pass; `P18-G2-01` open; ratchet 0 new drift)* | **`PENDING_DOGFOOD`** *(netDelta +96 `wc -l` LOC)* | `benchmarks/PHASE18_GATE{1,2,3}_AUDIT.md` |
| **19** | **Playground & Study Pedagogy Modules** | **`COMPLETE`** *(retest 18/18 det., 0 bugs; conformal 5/6 vs 5/6, -48.8% live tok; 12/12 live OK; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(18/18 G1 bugs fixed; 80/80 tests pass; `P19-G2-01` open P2; ratchet 0 new drift)* | **`PENDING_DOGFOOD`** *(netDelta +117 `wc -l` LOC)* | `benchmarks/PHASE19_GATE{1,2,3}_AUDIT.md` |
| **20** | **Leaf Data Structures & Graph Search Utilities** | **`COMPLETE`** *(retest 18/18 det., 0 bugs; PPR standalone 0/6 vs lex 3/6, -12.3% tok; 12/12 live OK; SHA-256 preserved)* | **`SIMPLIFY_DEFERRED`** *(18/18 G1 bugs incl. 2 P0 fixed; 22/22 tests pass; `P20-G2-01` open P2; ratchet 0 new drift)* | **`PENDING_DOGFOOD`** *(netDelta +101 `wc -l` LOC)* | `benchmarks/PHASE20_GATE{1,2,3}_AUDIT.md` |

## Pre-Existing Unrelated Failures
Tracked in `benchmarks/PREEXISTING_FAILURES.md` (`PRE-01`–`PRE-05` resolved; `PRE-06`–`PRE-07` open `tests/server-mcp.test.mjs` strict-contract test mismatches, `PRE-08`–`PRE-09` open orphaned Phase 12 search `.test.ts` suites).
