# Phase 9 Gate-2 Audit Report — Fix, Collapse, Wiring & Single-User Safety

- **Schema:** `aikb-3gate-audit-v1`
- **Report JSON:** `benchmarks/phase9-gate2-report.json`
- **Immutable Gate-1 Baseline SHA-256:** `3a3556066f2f836589b640ab60a06a75d18e04d4542480ddbdd1f8df515f6361` (`benchmarks/phase9-gate1-report.json`, untouched)
- **Gate-1 Retest Report:** `benchmarks/phase9-gate1-retest-report.json` (`18/18` live Gemini calls OK, `2,087` total tokens, `$0.000297`, **`0` open bugs**)
- **Gate-2 Verdict:** **`SIMPLIFY_DEFERRED`** *(NOT `PASS` — all 5 Gate-1 bugs closed and 15/15 safety checks pass with zero ratchet drift, but the 4 `SIMPLIFY` modules retain body LOC pending test-suite decoupling)*

---

## 1. Closed Canonical Gate-1 Bug IDs (verbatim from `phase9-gate1-report.json`)

| Bug ID | Severity | Module / Symbol | Fix Applied | Verified In |
| --- | :---: | --- | --- | --- |
| **`P9-B01`** | P2 | `routing-tools.ts` / `normalizeRoleThinkingLevel` | Added `'MINIMAL'` to `VALID_THINKING_LEVELS` (`XHIGH` remains gated by `allowXHigh`). | `phase9-gate1-retest-report.json` + `S-P1-01` |
| **`P9-B02`** | P2 | `routing-tools.ts` / `resolveRoleExecutionRoute` | Aligned `allowXHigh` fallback to `primaryModel === 'gemini-helium' \|\| /^gemini-4-/i.test(primaryModel)`. | `phase9-gate1-retest-report.json` + `S-P1-02` |
| **`P9-B03`** | P1 | `chat-attachments.ts` / `SECRET_ATTACHMENT_NAME_RE` | Added `secret_access_key`, `secret_key`, `access_key`, `private_key` filename patterns. | `phase9-gate1-retest-report.json` + `S-P0-04` |
| **`P9-B04`** | P1 | `chat-attachments.ts` / `buildChatTurnAttachmentEnvelope` | Surfaced additive `droppedAttachments` array (`total_size_limit_exceeded`, `disallowed_binary_mime`) instead of silently skipping. | `phase9-gate1-retest-report.json` + `S-P1-03` |
| **`P9-B05`** | P2 | `web/research/studio/project/context-artifacts.*` | Deleted stale compiled `.js`, `.js.map`, `.d.ts`, `.d.ts.map` files left after consolidation. | `S-P2-02` + barrel grep (`0 matches`) |

---

## 2. Physical Cleanup & `SIMPLIFY_DEFERRED` Justification

- **Deleted stale compiled files (`P9-B05`):**
  - `web/research/studio/project/context-artifacts.js`
  - `web/research/studio/project/context-artifacts.js.map`
  - `web/research/studio/project/context-artifacts.d.ts`
  - `web/research/studio/project/context-artifacts.d.ts.map`
- **Barrel grep output (`src/research/studio/{index,project-core,project/threads-synthesis}.ts`):** `(0 matches)`.
- **`SIMPLIFY` body-LOC reduction status (`0%` cut in Gate 2 → honestly marked `SIMPLIFY_DEFERRED`, NOT `PASS`):**
  - **`artifacts-memory.ts` (1,817 LOC):** active runtime callers (`state.ts`, `tutor-coding.ts`, `tutor-chat/*`, `server-edge.mjs`, `workers/*`) + contract tests (`tests/project-core.test.mjs`, `tests/agent-libos-core.test.mjs`).
  - **`library-edge.ts` (1,211 LOC):** 7 runtime exports wired + 10 remaining exports covered by `tests/project-core.test.mjs` (backup snapshots, origin stats, reminders).
  - **`retrieval-grounding.ts` (966 LOC):** only `buildCoordinatorRetrievalGrounding` (25 LOC) has a runtime caller (`src/server/routes/project-chat.ts`); remaining 13 exports are actively tested by `tests/project-core.test.mjs`, `tests/qbat-core.test.mjs`, and `tests/contextpilot-core.test.mjs`. *(Also note Gate-1 live finding: `buildCoordinatorRetrievalGrounding` strips passage text via ContextPilot, so it should remain an index-only helper, never an evidence passage packer.)*
  - **`thread-dag.ts` (1,980 LOC):** 10 runtime exports wired + remaining DAG/branch/synthesis/background-job exports covered by `tests/project-core.test.mjs`, `tests/hashrope-core.test.mjs`, and `tests/agent-loop-core.test.mjs`.

---

## 3. Single-User Safety Tests (`15/15` PASSED) & Quality Ratchet

- **P0 (`6/6` passed):** `S-P0-01` (sandbox CSP + title escape + nonce sanitization), `S-P0-02` (bridge nonce + proto strip), `S-P0-03` (edge relay SSRF/traversal/credential/port blocking), `S-P0-04` (8/8 secret filenames blocked including `aws_secret_access_key.txt`), `S-P0-05` (`</attached_file>` breakout escape), `S-P0-06` (tainted external memory notes quarantined; `projectMemory` untouched).
- **P1 (`6/6` passed):** `S-P1-01` (`MINIMAL` preserved), `S-P1-02` (`gemini-helium` `XHIGH` aligned), `S-P1-03` (`droppedAttachments` surfaced), `S-P1-04` (duplicate URL empty-text hydration), `S-P1-05` (quarantine precedence), `S-P1-06` (malformed JSON `<kb-wait>` options).
- **P2 (`3/3` passed):** `S-P2-01` (24 KB / 16 KB bridge payload caps), `S-P2-02` (0 stale `context-artifacts.*` files), `S-P2-03` (4/4 disallowed paid/deprecated models downgraded).
- **Quality Ratchet (`node scripts/check-quality-ratchet.mjs`):** **PASSED — zero new drift** (`513 files; anyCount=3811/4174, emptyCatch=189/226, silentReturnCatch=51/55, innerHtml=245/245, topSingletons=103/108`).
- **Node Test Suites:** `tests/project-core.test.mjs`, `tests/qbat-core.test.mjs`, `tests/free-routing-and-compaction.test.mjs`, `tests/hashrope-core.test.mjs` — **`70/70` passed**. Two pre-existing unrelated failures (`tests/agent-libos-core.test.mjs`, `tests/contextpilot-core.test.mjs` failing on missing `feavl.js`) logged in `benchmarks/PREEXISTING_FAILURES.md`.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (original SHA-256 preserved; retest saved to `benchmarks/phase9-gate1-retest-report.json`).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P9-B01`, `P9-B02`, `P9-B03`, `P9-B04`, `P9-B05`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (and all 4 stale compiled `web/research/studio/project/context-artifacts.*` files deleted).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% body LOC cut** (explicitly marked `SIMPLIFY_DEFERRED`, NOT `PASS`).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A**.
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
