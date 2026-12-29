# AI-KB 20-Phase Research Core Audit Index

Unified tracking index across all 20 phases (200 modules). Per Global Integrity Rules, legacy `TRL`/`ROI` audits do **not** count as Gate-passed until re-run under the strict 3-Gate schema, and immutable Gate-1 baselines are never overwritten (re-runs are saved as `*-retest-report.json` with SHA-256 hash links).

## Status Summary

| Phase | Focus Area | Gate 1 | Gate 2 | Gate 3 | Notes |
|:---:|---|:---:|:---:|:---:|---|
| 1 | Security Enforcement & Vault Boundaries | `POSTFIX_VERIFIED` (`P2-SG-02` closed; `security-guard` inbound 10/10; `coma-budget` 3/3 live OK, +100 pp) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase1-gate1-report.json` (`e2229fc1...`) & retest `phase1-gate1-retest-report.json` untouched. All 10/10 Gate-1 bugs + 3/3 Gate-2 fixes closed; 61/61 tests & 4/4 live Gate-2 checks pass. Gate-3 DRY subtraction cut `-19` LOC (`6,963 -> 5,817`, `-1,146` net), while 5 `>400 LOC` modules stay `SIMPLIFY_DEFERRED` (0 dead exports) and Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`, `0` logged real study/agent sessions). |
| 2 | Information Flow, Policy & RAC Lineage | `PRIOR_G1` (8 live calls, 10 bugs) | `PRIOR_PASS` | `PRIOR_PASS` | Pre-strict schema — verify `n>=3` paired live floor, body-LOC collapse, and real dogfood logs. |
| 3 | Auth, Crypto, Isolation & Duet Identity | `RETEST_VERIFIED` (19/19 bugs closed; `duet-routines` 3/3 live OK vs 2/3 baseline, +33.3 pp) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase3-gate1-report.json` (`42fd71c4...`) & retest `phase3-gate1-retest-report.json` untouched. Dead duplicate `workspace-token-helpers.ts` (-92 LOC) deleted; 63/63 tests & 6/6 live retest calls pass; 0 Phase-3 ratchet drift (`silentReturnCatch` 55/55). Net `7,006 -> 7,002` (-4 LOC); 6 `>400 LOC` modules stay `SIMPLIFY_DEFERRED`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`, 0 SQLite sessions). |
| 4 | Edge Storage, SQL Adapters & Sandboxes | `RETEST_VERIFIED` (9/9 bugs + live `wr-03` `<noscript>` injection closed; `web-runner` 2/3→3/3; `sandbox-archive` `KEEP`) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase4-gate1-report.json` (`71539dec...`) & retest `phase4-gate1-retest-report.json` untouched. 25/25 unit tests & 6/6 live retest calls pass; 0 Phase-4 ratchet drift. Net `7607 -> 7638` (+31 mandatory security LOC); 7 `>400 LOC` modules stay `SIMPLIFY_DEFERRED`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`). |
| 5 | Core Workspace Runtime & Coding Sessions | `RETEST_VERIFIED` (5/5 Gate-1 bugs + `P1-BST-01` closed; `shadow-api` 3/3 live OK, 824 vs 980 tokens; 3 `KEEP`) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase5-gate1-report.json` (`c7e73394...`) & retest `phase5-gate1-retest-report.json` untouched. 83/83 unit tests (73 MJS + 10 TS) & 6/6 live retest calls pass; 0 Phase-5 ratchet drift (`silentReturnCatch` 55/55). Net `8,016 -> 8,039` (+23 mandatory safety LOC); 7 `>400 LOC` modules stay `SIMPLIFY_DEFERRED`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`). |
| 6 | MCP Protocol, Identity & Trust Gateways | `RETEST_VERIFIED` (4/4 bugs closed; `mcp-shared-context` 3/3 live OK, 510 vs 1,123 tokens, -54.6%) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase6-gate1-report.json` (`a23613bc...`) & retest `phase6-gate1-retest-report.json` untouched. 66/66 fast unit tests (19 MJS + 47 TS) & 6/6 live retest calls pass; 0 Phase-6 ratchet drift (`silentReturnCatch` 55/55). Net `6,617 -> 6,634` (+17 mandatory safety LOC); 7 `>400 LOC` modules stay `SIMPLIFY_DEFERRED`; 2 pre-existing `tests/server-mcp.test.mjs` failures logged in `PREEXISTING_FAILURES.md`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`). |
| 7 | Agent Harness, Loop & Escalation Runtime | `RETEST_VERIFIED` (6/6 Gate-1 bugs closed; `self-healing` 3/3 live OK, 1,017 vs 2,170 tokens, -53.1%) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase7-gate1-report.json` (`1d489b11...`) & retest `phase7-gate1-retest-report.json` untouched. 90/90 Phase-7 tests (71 TS + 6 Gate-2 safety + 13 MJS) & 6/6 live retest calls pass; 0 Phase-7 ratchet drift (`topSingletons: 110/108`, `globalThisMutations: 6/5`). Deleted duplicate `isPrivateOrLocalHost` in `provider-escalation.ts` (-19 LOC); net `10,540 -> 10,554` (+14 mandatory safety LOC); 7 `>400 LOC` modules stay `SIMPLIFY_DEFERRED`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`). |
| 8 | Agent Compaction, Caching & Context Control | `RETEST_VERIFIED` (6/6 Gate-1 bugs closed; `observation-masking` 4/4 live OK vs 4/4 baseline, 4,049 vs 4,187 tokens) | `SIMPLIFY_DEFERRED` | `PENDING_DOGFOOD` | Immutable baseline `phase8-gate1-report.json` (`f8cf5bab...`) & retest `phase8-gate1-retest-report.json` untouched. 111/111 Phase-8 tests (71 TS + 7 Gate-2 safety + 33 MJS) & 8/8 live retest calls pass; 0 Phase-8 ratchet drift (`topSingletons: 110/108`, `globalThisMutations: 6/5`). Pre-existing `tests/agent-loop-core.test.mjs` failures logged in `PREEXISTING_FAILURES.md`. Net `12,992 -> 13,029` (+37 mandatory safety LOC); 10 `>400 LOC` active modules stay `SIMPLIFY_DEFERRED`; Gate 3 stays `PENDING_DOGFOOD` (`dependable: false`). |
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

## Phase 3 Artifacts

- Immutable Original Baseline: `benchmarks/phase3-gate1-report.json` (`42fd71c427271e11da509e5cf8b3e031354ebe3a4af82e01c20b98ad1047e043`), `benchmarks/golden-corpus-phase3.json`, `benchmarks/PHASE3_GATE1_AUDIT.md`
- Strict Retest: `benchmarks/phase3-gate1-retest-report.json` (`7046a9baa4b976f2afa0c2cdf4a3402db4fdb11e2e48046233c2a181218fa85c`), `benchmarks/PHASE3_GATE1_RETEST_AUDIT.md`, `scripts/audit-phase3-gate1.ts`, `scripts/audit-phase3-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase3-gate2-report.json` (`09d3d24fbe0caf87078932586930d5769046d4abf717d782169fedc1f28ecac5`), `benchmarks/PHASE3_GATE2_AUDIT.md`
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase3-gate3-report.json`, `benchmarks/PHASE3_GATE3_AUDIT.md` (requires real multi-session AI-KB study logs before `PASS`)

## Phase 4 Artifacts

- Immutable Original Baseline: `benchmarks/phase4-gate1-report.json` (`71539dec86b81aed4296c9b534ac82a26d7ddf30710f2c506eb45042ab0cf5d7`), `benchmarks/golden-corpus-phase4.json`, `benchmarks/PHASE4_GATE1_AUDIT.md`
- Strict Retest: `benchmarks/phase4-gate1-retest-report.json` (`7a04d18a140c89045697907a4d68fdd533294500541f58ed1fe9f46b0663625a`), `benchmarks/PHASE4_GATE1_RETEST_AUDIT.md`, `scripts/audit-phase4-gate1.ts`, `scripts/audit-phase4-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase4-gate2-report.json` (`5250233b5e4d92f304f3152ae68bdd2d887cfe2b1925915f36bab0915e4a3e0e`), `benchmarks/PHASE4_GATE2_AUDIT.md`
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase4-gate3-report.json` (`c1eca47926cf6be1db88b87d8f0b8f9c6b7d1ec5f967686738eb1f161e6ccefb`), `benchmarks/PHASE4_GATE3_AUDIT.md` (requires real multi-session AI-KB study logs before `PASS`)

## Phase 5 Artifacts

- Immutable Original Baseline: `benchmarks/phase5-gate1-report.json` (`c7e73394f3a810f1484de27d0c02dbc2181acefbad925b55368fbacb8f0ecd5d`), `benchmarks/golden-corpus-phase5.json` (`1d78545ab2a4b0b469b3dce534158971f5f892207ea2cfdac02fd77c3ea19bf8`), `benchmarks/PHASE5_GATE1_AUDIT.md` (`d2a5bafa643a8117f2a9c93e299831413bc8c8abaf462decac5aa6d611d16c6b`)
- Strict Retest: `benchmarks/phase5-gate1-retest-report.json` (`413384429600c10cc41ea5d06ef386aed4140de0b39f87b44ba19cb21dba549c`), `benchmarks/PHASE5_GATE1_RETEST_AUDIT.md` (`6b22603be133bbb855d51ab5af72b48f0adfaaab10d91f0eabcac709cb1a4e33`), `scripts/audit-phase5-gate1.ts`, `scripts/audit-phase5-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase5-gate2-report.json` (`95002349851b16bc7e0c6a12e5bcfb4812e748526fa189be4a21e5a252fb6890`), `benchmarks/PHASE5_GATE2_AUDIT.md` (`de974f68e32ef24dae6ab270cdaccbbb54d7a255d93c058d01bea3bf12dc98fc`)
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase5-gate3-report.json` (`81c02be99ddad43ff7a64a81b9b70dedc81222607e13905f3821c52878c0b5a4`), `benchmarks/PHASE5_GATE3_AUDIT.md` (`0601b3848645da39376cc809c5a57427834cd6ead091076160797b3e6e6395cc`) (requires real multi-session AI-KB study logs before `PASS`)

## Phase 6 Artifacts

- Immutable Original Baseline: `benchmarks/phase6-gate1-report.json` (`a23613bcc73e4f461e1cbc3930ddcfcc15666cc5f97c60a4268925159001da3e`), `benchmarks/golden-corpus-phase6.json` (`1afe25b9935affac30b92f1eeb8afc65783f4e44b214179b57b2392b753754a8`), `benchmarks/PHASE6_GATE1_AUDIT.md` (`3c07ac1e3a058812d264872f8371626e87e63019a9d5470dfbf06f36ab796b63`)
- Strict Retest: `benchmarks/phase6-gate1-retest-report.json` (`ffb0b36e67915d2fcb13844bd7f38fe575c7c56698262606fb7ebccdf44d16f1`), `benchmarks/PHASE6_GATE1_RETEST_AUDIT.md` (`d9186bc44df1235c3d0c1e20f9daa080fae3ef4935634bc37422dc04acdb06d2`), `scripts/audit-phase6-gate1.ts`, `scripts/audit-phase6-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase6-gate2-report.json` (`775ef3a192831cc64b12f0cea963bb0253579d629f9d86a16c71315173782e7a`), `benchmarks/PHASE6_GATE2_AUDIT.md` (`b5bda6933fff219caad656918fe06ed8082fb51df3b7274eb5d46bbd187b25bf`)
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase6-gate3-report.json` (`74fe7b289384b34a7f47d396927c068fdd41f3f2315dd5cfa4fd0a5e35dc4da3`), `benchmarks/PHASE6_GATE3_AUDIT.md` (`17f0fc2483a72ab8c41be6032840bf850468c1537ae6870c5d8e313123c34e4a`) (requires real multi-session AI-KB study logs before `PASS`)

## Phase 7 Artifacts

- Immutable Original Baseline: `benchmarks/phase7-gate1-report.json` (`1d489b11a3a6e55a1a97ffcbe84a1940daae42224ecdce6b461b7db827ff277e`), `benchmarks/golden-corpus-phase7.json` (`2244d309cc90653698497e1c17431adc6bd8c5723da784758d4e02a131017538`), `benchmarks/PHASE7_GATE1_AUDIT.md` (`4d00621c372c86a39f1534921b6c803485a0213261fa59ef101f93c00367c21d`)
- Strict Retest: `benchmarks/phase7-gate1-retest-report.json` (`336a524dfb0c8211c933b328a97406a84c6348c40f5199f6f72fa9a4a7fd5577`), `benchmarks/PHASE7_GATE1_RETEST_AUDIT.md` (`1717d417617ced20da5019bdb5069c4821cf59e941bf35eedfde665551d7af97`), `scripts/audit-phase7-gate1.ts`, `scripts/audit-phase7-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase7-gate2-report.json` (`829f1b466394c311f5a23ba9c62e978d4a1a70f3d7fe65b205e5dd16bcecf682`), `benchmarks/PHASE7_GATE2_AUDIT.md` (`c41c5e8f29053580b00d8792be09f92f500fb0f319c78218e1087e81544f343c`), `tests/phase7-gate2-safety.test.ts`
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase7-gate3-report.json` (`379fef7f41c663068bd49b0abe44cfebde7f7ca615b5e0bee5846e74d0e365cc`), `benchmarks/PHASE7_GATE3_AUDIT.md` (`f650206f34f4e58e9a690d63085214519d5c8b50847201d559ca630822a4021b`) (requires real multi-session AI-KB study logs before `PASS`)

## Phase 8 Artifacts

- Immutable Original Baseline: `benchmarks/phase8-gate1-report.json` (`f8cf5bab47fbaf0ca32009875a173983c833dd2ad722a388994ab1eae4d78c5b`), `benchmarks/golden-corpus-phase8.json` (`dc84483e68aad12268f55117da9943fc4ff4ff6f6dcc7bffaa118a7389c5d924`), `benchmarks/PHASE8_GATE1_AUDIT.md` (`77bfe65199f69939c0bb0b7330d73929d09f151b0def1d8741b556d0f725764c`)
- Strict Retest: `benchmarks/phase8-gate1-retest-report.json` (`74c34072a6f658e6b4ff169a3e43e9459ea7aa45fde33e067152c5decb7271f7`), `benchmarks/PHASE8_GATE1_RETEST_AUDIT.md` (`c6430e4c15c6e65cf5795f3121382746375cb154b6e333ec411e1baaa4e94222`), `scripts/audit-phase8-gate1.ts`, `scripts/audit-phase8-gate1-lib.ts`
- Gate 2 (`SIMPLIFY_DEFERRED`): `benchmarks/phase8-gate2-report.json` (`91e9ff6b8c6b43db87ac815f2e344e0a17ed58a84233611525d2e7c31f7ac1af`), `benchmarks/PHASE8_GATE2_AUDIT.md` (`c9595a3dc93e8760a9747400d22f1d470c93139897908cb77c2995bcbbd9e2a5`), `tests/phase8-gate2-safety.test.ts`
- Gate 3 (`PENDING_DOGFOOD`): `benchmarks/phase8-gate3-report.json` (`a46d84f78bcf254a6acf9f468afabda7ed2e4fbbc34027d2eaef5b8009258605`), `benchmarks/PHASE8_GATE3_AUDIT.md` (`0e38791be7a26a76f33994ba9abfc7103b9ee8ee839580fc6321a90d51c76f5c`) (requires real multi-session AI-KB study logs before `PASS`)
