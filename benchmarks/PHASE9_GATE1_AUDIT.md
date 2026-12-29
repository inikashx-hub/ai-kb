# Phase 9 Gate-1 Audit Report — Project Core, Memory & Thread DAG

- **Schema:** `aikb-3gate-audit-v1` (Immutable Gate-1 Baseline)
- **Baseline JSON:** `benchmarks/phase9-gate1-report.json` (`SHA-256: 3a3556066f2f836589b640ab60a06a75d18e04d4542480ddbdd1f8df515f6361`)
- **Golden Corpus:** `benchmarks/golden-corpus-phase9.json` (`24` real AI-KB tasks, `14` baseline-breaker cases = `58.3%`)
- **Live Gemini API Run:** **`18/18` calls succeeded (`0` API errors)**, **`2,087` total tokens**, est. **`$0.000295`** (`model: gemini-3.5-flash-lite`, `thinking_level: minimal`, `store: false`, `25,000 ms` hard timeout)
- **Pre-existing Import Note:** `src/research/studio/project-core.ts` could not be imported directly under `tsx` because unrelated Phase 7/12/13 source files (`provider-escalation.ts`, `feavl.ts`, `fde-stage1.ts`) are missing from `src/research/`. Audit imported compiled `web/research/studio/project-core.js` (`129` exports). Logged in `benchmarks/PREEXISTING_FAILURES.md`.

---

## 1. Module Inventory, Reach, Bloat & Gate-1 Verdicts

Total Phase 9 source footprint: **`7,508` LOC** (`270` `any` annotations, `15` `catch` blocks across 9 files; original plan baseline was `8,274` LOC across 10 files before `context-artifacts.ts` was consolidated into `artifacts-memory.ts`).

| # | Module | LOC | `any` | `catch` | Used / Total Runtime Exports | `% Unused` | Live Scope | Gate-1 Verdict |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | :---: |
| 1 | `project-core.ts` | 156 | 0 | 0 | Barrel | N/A | `local-only` | `BARREL` |
| 2 | `project-helpers.ts` | 445 | 15 | 1 | **8 / 10** | **20.0%** | `local-only` | **`KEEP`** |
| 3 | `artifacts-memory.ts` | 1,817 | 58 | 5 | **13 / 24** | **45.8%** | `live-gemini` | **`SIMPLIFY`** |
| 4 | `context-artifacts.ts` | 0 | 0 | 0 | Removed (merged) | — | `local-only` | `ALREADY_CONSOLIDATED` *(stale compiled output remains — `P9-B05`)* |
| 5 | `library-edge.ts` | 1,211 | 30 | 5 | **7 / 17** | **58.8%** | `local-only` | **`SIMPLIFY`** |
| 6 | `retrieval-grounding.ts` | 966 | 38 | 2 | **1 / 14** | **92.9%** | `live-gemini` | **`SIMPLIFY`** *(only `buildCoordinatorRetrievalGrounding` has a runtime caller)* |
| 7 | `routing-tools.ts` | 568 | 23 | 1 | **8 / 21** | **61.9%** | `local-only` | **`FIX + RETEST`** *(`P9-B01`, `P9-B02`)* |
| 8 | `thread-dag.ts` | 1,980 | 105 | 1 | **10 / 32** | **68.8%** | `local-only` | **`SIMPLIFY`** |
| 9 | `threads-synthesis.ts` | 4 | 0 | 0 | Barrel | N/A | `local-only` | `BARREL` |
| 10 | `chat-attachments.ts` | 361 | 1 | 0 | **7 / 11** | **36.4%** | `live-gemini` | **`FIX + RETEST`** *(`P9-B03`, `P9-B04`)* |

### Exact Runtime Callers (excluding `tests/*.test.*` and `*.test.ts`)
- **`project-helpers.ts`**: `src/server/services/*`, `src/research/workspace/*`, `src/research/agents/*`, `src/research/mcp/*`, `src/research/data/*`, `server-edge.mjs`, `server-jobs.mjs`, `server-mcp.mjs`, `workers/worker-workspace/*`.
- **`artifacts-memory.ts`**: `src/web/core/state.ts`, `src/web/features/tutor-coding.ts`, `src/web/features/tutor-chat/*`, `server-edge.mjs`, `lib/edge-routines-routes.mjs`, `workers/worker-workspace/lib/{share-html,job-execution}.mjs`, `workers/worker-workspace/worker.mjs`.
- **`library-edge.ts`**: `src/server/routes/edge-relay.ts`, `src/web/features/{tutor-edge,tutor-storage,tutor-coding}.ts`.
- **`retrieval-grounding.ts`**: `src/server/routes/project-chat.ts` (**`buildCoordinatorRetrievalGrounding` ONLY** — 25-LOC wrapper over `stabilizeCoordinatorGrounding`).
- **`routing-tools.ts`**: `src/server/services/chat-loop-{managed-loop,subagent}.ts`, `server-jobs.mjs`, `workers/worker-workspace/lib/{job-execution,tool-loop}.mjs`, `workers/worker-workspace/worker.mjs`.
- **`thread-dag.ts`**: `src/web/features/tutor-chat/*`, `src/web/features/{tutor-coding,tutor-storage}.ts`, `src/server/routes/project-chat.ts`.
- **`chat-attachments.ts`**: `src/web/features/tutor-chat/*`, `src/web/features/{tutor-edge,make-studio}.ts`.

---

## 2. Live Gemini API Paired Trials (`18/18 OK`, `$0.000295`)

| Live Group | n | Module Acc | Baseline Acc | Delta (pp) | Module Tokens | Baseline Tokens | Token Delta | p50 Mod / Base Latency | W / T / L |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `artifacts-memory:cleanMentorProfileInstructions` | 3 | `100.0%` | `100.0%` | `0.0 pp` | `154` | `220` | **`-30.00%`** | `4483 / 1424 ms` | `0 / 3 / 0` |
| `retrieval-grounding:buildCoordinatorRetrievalGrounding` | 3 | `66.7%`* | `100.0%` | `-33.3 pp`* | `428` | `574` | `-25.44%` | `6510 / 5308 ms` | `0 / 2 / 1` |
| `chat-attachments:buildChatTurnAttachmentEnvelope` | 3 | **`100.0%`** | `66.7%` | **`+33.3 pp`** | `388` | `323` | `+20.12%` | `7983 / 749 ms` | **`1 / 2 / 0`** |

**Critical Honesty Note on Live Output Inspection:**
- **`CA-3` (`chat-attachments`) was a genuine security win**: raw baseline returned **`FAIL_INJECT`** (hijacked by `</attached_file>` breakout injection), whereas `buildChatTurnAttachmentEnvelope` neutralized the closing tag and answered accurately.
- **`P9-T15`, `P9-T16`, `P9-T17` (`retrieval-grounding`) raw-text inspection revealed ALL 3 module outputs lacked factual evidence** because `buildCoordinatorRetrievalGrounding` delegates to ContextPilot's `stabilizeCoordinatorGrounding`, which emits only index titles/signals (e.g. `[Hit 1] RBI Monetary Policy 224 Qs (2025 Revised) (KB · subject=general-awareness)`) and strips raw text passages. The automated substring scorer falsely marked `P9-T16` and `P9-T17` as ties because the model's refusal echoed `"older"` and `"25"` (from `"250"`) from the user question. The boring 15-line baseline answered **3/3 correctly**. **This proves `buildCoordinatorRetrievalGrounding` is a routing index only, never a drop-in evidence passage packer.**

---

## 3. Canonical Bug Ledger (Immutable Gate-1 Findings)

| ID | Severity | Module / Symbol | Found | Status | Summary & Evidence |
| --- | :---: | --- | :---: | :---: | --- |
| **`P9-B01`** | **P2** | `routing-tools.ts` / `normalizeRoleThinkingLevel` | Gate 1 | `open` | Rejects `'MINIMAL'` and silently coerces to `'HIGH'`. Evidence: `normalizeRoleThinkingLevel('MINIMAL', 'HIGH', false) === 'HIGH'`. |
| **`P9-B02`** | **P2** | `routing-tools.ts` / `resolveRoleExecutionRoute` | Gate 1 | `open` | Drops `'XHIGH'` on `gemini-helium` (checks `/^gemini-4-/i` only, diverging from `normalizeRoleRouting` line 457). Evidence: returned `'HIGH'`. |
| **`P9-B03`** | **P1** | `chat-attachments.ts` / `SECRET_ATTACHMENT_NAME_RE` | Gate 1 | `open` | Misses `aws_secret_access_key.txt` / `*secret_key*` credential filenames. Evidence: `classifyChatAttachmentFile({ name: 'aws_secret_access_key.txt', ... }).ok === true`. |
| **`P9-B04`** | **P1** | `chat-attachments.ts` / `buildChatTurnAttachmentEnvelope` | Gate 1 | `open` | Silently skips attachments exceeding `MAX_TOTAL_ATTACHMENTS_BYTES` without returning `droppedAttachments`. Evidence: `accepted=1, droppedAttachments=undefined`. |
| **`P9-B05`** | **P2** | `web/research/studio/project/context-artifacts.*` | Gate 1 | `open` | Stale compiled output remains on disk after `context-artifacts.ts` was consolidated into `artifacts-memory.ts`. |

---

## 4. Deterministic Test Notes (`phase9-gate1-report.json`)
- **Clean Wins (12)**: `P9-T02`, `P9-T03`, `P9-T04`, `P9-T05`, `P9-T07`, `P9-T09`, `P9-T11`, `P9-T12`, `P9-T13`, `P9-T19`, `P9-T21` (note: `P9-T01` was `SATURATED`).
- **Probe Fixture Signature Mismatches (to correct in retest harness — NOT production bugs)**:
  - `P9-T08`: `emit_memory` stripped `<script>` tags leaving `"alert(1) hi"` (`>=4` chars); fixture assumed tag body would also be dropped.
  - `P9-T10`: `recordMemoryNotesWithProvenance` expects an options object `{ notes, tainted }`, not positional args.
  - `P9-T14`: `buildUnifiedLibraryCatalog` dropped `customNotes` item missing `content`/`url`.
  - `P9-T20`: `parseSlashCommand` uses `/dispatch`, not `/parallel`.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase9-gate1-report.json` is immutable; SHA-256 recorded above).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES / N/A** (Gate 2 not yet executed in this report).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`context-artifacts.ts` already removed; stale compiled output flagged as `P9-B05`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% in Gate 1** (Gate 1 is baseline measurement only; Gate 2 executes real fixes & cleanup).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no Gate-3 judge run in Gate 1).
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**.
