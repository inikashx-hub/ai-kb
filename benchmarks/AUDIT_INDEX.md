# AI-KB 20-Phase Research Core Audit Index

Unified tracking index across all 20 phases (200 modules). Per Global Integrity Rules, legacy `TRL`/`ROI` audits do **not** count as Gate-passed until re-run under the strict 3-Gate schema, and immutable Gate-1 baselines are never overwritten (re-runs are saved as `*-retest-report.json` with SHA-256 hash links).

## Status Summary

| Phase | Focus Area | Gate 1 | Gate 2 | Gate 3 | Notes |
|:---:|---|:---:|:---:|:---:|---|
| 1 | Security Enforcement & Vault Boundaries | `POSTFIX_VERIFIED` (`P2-SG-02` closed; `security-guard` inbound 10/10; `coma-budget` 3/3 live OK, +100 pp) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase1-gate1-report.json` (`e2229fc1...`) & retest `phase1-gate1-retest-report.json` untouched. All 10/10 Gate-1 bugs + 3/3 Gate-2 fixes closed; 61/61 tests & 4/4 live Gate-2 checks pass. Gate-3 DRY subtraction cut `-19` LOC (`6,963 -> 5,817`, `-1,146` net), while 5 `>400 LOC` modules stay `SIMPLIFY_DEFERRED` (0 dead exports) and Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`, `0` logged real study/agent sessions). |
| 2 | Information Flow, Policy & RAC Lineage | `PRIOR_G1` (8 live calls, 10 bugs) | `PRIOR_PASS` | `PRIOR_PASS` | Pre-strict schema — verify `n>=3` paired live floor, body-LOC collapse, and real dogfood logs. |
| 3 | Auth, Crypto, Isolation & Duet Identity | `NOT_STARTED` | `NOT_STARTED` | `NOT_STARTED` | No Gate artifacts on disk. |
| 4 | Edge Storage, SQL Adapters & Sandboxes | `NOT_STARTED` | `NOT_STARTED` | `NOT_STARTED` | No Gate artifacts on disk. |
| 5 | Core Workspace Runtime & Coding Sessions | `NOT_STARTED` | `NOT_STARTED` | `NOT_STARTED` | No Gate artifacts on disk. |
| 6 | MCP Protocol, Identity & Trust Gateways | `LEGACY_ROI_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase6-audit-report.json` does not count as Gate-passed. |
| 7 | Agent Harness, Loop & Escalation Runtime | `LEGACY_ROI_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase7-audit-report.json` does not count as Gate-passed. |
| 8 | Agent Compaction, Caching & Context Control | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase8-trl*-report.json` does not count as Gate-passed. |
| 9 | Project Core, Memory & Thread DAG | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase9-trl*-report.json` does not count as Gate-passed. |
| 10 | Studio Core, Study Chats & Domain Packs | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase10-trl*-report.json` does not count as Gate-passed. |
| 11 | MCP Routing, Discovery & Directory | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase11-trl*-report.json` does not count as Gate-passed. |
| 12 | Search Pipeline & Ranking Core | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase12-trl*-report.json` does not count as Gate-passed. |
| 13 | Knowledge Graph & Storage Primitives | `LEGACY_TRL_ONLY` | `NOT_STARTED` | `NOT_STARTED` | Legacy `phase13-trl*-report.json` does not count as Gate-passed. |
| 14 | MCP Study Security, Schema & UI Store | `PRIOR_G1` (14 live calls) | `PRIOR_G2` | `PRIOR_G3` | Re-verify under strict schema (canonical `verdictCounts` / `bugs[]`). |
| 15 | Web Search MCP Pipeline | `PRIOR_G1` (28 live calls) | `PRIOR_G2` | `PRIOR_G3` | Re-verify under strict schema (canonical `verdictCounts` / `bugs[]`). |
| 16 | Workspace Memory, Verification & Evidence | `PRIOR_G1` (28 live calls, 12 bugs) | `PRIOR_PASS` | `PRIOR_DEPENDABLE` | Re-verify Gate-3 dogfood logs & subtraction delta under strict rules. |
| 17 | Workspace Scaling, Eval & Packaging | `PRIOR_G1` (22 live calls, 0 bugs) | `PRIOR_PASS` | `PRIOR_DEPENDABLE` | Re-verify Gate-3 dogfood logs & subtraction delta under strict rules. |
| 18 | Agent Routing & Proactivity Subsystems | `PRIOR_G1` (12 live calls) | `PRIOR_G2` | `PRIOR_G3` | Re-verify under strict schema. |
| 19 | Playground & Study Pedagogy Modules | `PRIOR_G1` (12 live calls) | `PRIOR_G2` | `PRIOR_G3` | Re-verify under strict schema. |
| 20 | Leaf Data Structures & Graph Search Utilities | `PRIOR_G1` (15 live calls) | `PRIOR_PASS` | `PRIOR_DEPENDABLE` | Re-verify Gate-3 dogfood logs & subtraction delta under strict rules. |

## Phase 1 Artifacts

- Immutable Original Baseline: `benchmarks/phase1-gate1-report.json` (`e2229fc1c767283a78ffcc70e2017859de19be045be8b035e9c9b898f0239c0c`), `benchmarks/golden-corpus-phase1.json` (`fd3392a48b8e873cccb2941fe3d8acc58917ccd50431c677e8c4c7a9832dc543`), `benchmarks/PHASE1_GATE1_AUDIT.md` (`6210e8c6c0b2701c0ae5e5133c59a4721819d4659a0ad3ad627826d4a42461b3`)
- Strict Retest: `benchmarks/golden-corpus-phase1-retest.json`, `benchmarks/phase1-gate1-retest-report.json`, `benchmarks/PHASE1_GATE1_RETEST_AUDIT.md`, `scripts/audit-phase1-gate1-retest.ts`
- Post-Fix Verification: `benchmarks/phase1-gate1-postfix-report.json` (`P2-SG-02` closed, `coma-budget` 3/3 live OK, `SIMPLIFY_DEFERRED` caller proof)
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase1-gate2-report.json`, `benchmarks/PHASE1_GATE2_AUDIT.md`, `scripts/audit-phase1-gate2.ts`, `benchmarks/PREEXISTING_FAILURES.md`
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase1-gate3-report.json`, `benchmarks/PHASE1_GATE3_AUDIT.md`, `scripts/audit-phase1-gate3.ts` (requires real multi-session AI-KB study logs before `PASS`)
