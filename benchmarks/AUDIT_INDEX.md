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
| 15 | Web Search MCP Pipeline | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 16 | Workspace Memory, Verification & Evidence | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 17 | Workspace Scaling, Eval & Packaging | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 18 | Agent Routing & Proactivity Subsystems | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 19 | Playground & Study Pedagogy Modules | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |
| 20 | Leaf Data Structures & Graph Search Utilities | `NOT_RUN` | `NOT_RUN` | `NOT_RUN` | — |

## Pre-Existing Unrelated Failures
Tracked in `benchmarks/PREEXISTING_FAILURES.md` (`PRE-01`–`PRE-04` resolved; `PRE-05` open Phase 17 `catalog.ts`, `PRE-06`–`PRE-07` open `tests/server-mcp.test.mjs` strict-contract test mismatches, `PRE-08`–`PRE-09` open orphaned Phase 12 search `.test.ts` suites).
