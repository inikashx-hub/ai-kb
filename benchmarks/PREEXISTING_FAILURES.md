# Pre-Existing Unrelated Failures Backlog

Tracks pre-existing failing tests and quality-ratchet drift outside the active phase scope so they are never silently waived in `.quality-baseline.json` or hidden inside per-phase `PASS` notes.

## 1. Pre-Existing Failing Tests

| Suite / Location | Failure Mode | Observed Error | Scope |
|---|---|---|---|
| `tests/structural-safety-enclave.test.mjs:317` (`442:37`) | `GET /api/edge/workspace/taint?workspaceId=default` returns HTML instead of JSON | `SyntaxError: Unexpected token '<', "<!DOCTYPE "... is not valid JSON` | Edge server / static SPA fallback routing (9/10 tests pass in file) |
| `src/research/security/security.test.ts:1389` | `normalizeRacPolicyConfig({ maxLineageDepth: 240 }).maxLineageDepth` | `AssertionError: Expected values to be strictly equal: 240 !== 120` | Phase 2 (`src/research/security/rac-core.ts`, 16/17 tests pass in file) |
| `tests/server-edge.test.mjs` | 10/13 subtests fail (`404 !== 201` / HTML SPA fallback `SyntaxError`) | Route/fallback mismatch in Express edge router (not modified in Phase 4) | Edge server routing |
| `tests/server-mcp.test.mjs` (tests 33–34) | 2/35 subtests fail (`400 !== 200` on `notifications/resources/updated` at line 1794; `400 !== 201` on OpenAPI connector import at line 2077) | Pre-existing validation rejections observed before Phase 6 edits | `server-mcp.mjs` / AutoMCP routes |
| `tests/agent-loop-core.test.mjs` (tests 2, 5) | Test 2 (line 62) expects unaligned `compactLoopContents(manyTurns, 12)` length `12` starting on `model` turn-33 instead of aligned `user` turn-34 (`11`); Test 5 (line 218) expects `clarification.sessionId === 'bsess-42'` (`'' !== 'bsess-42'`) | `AssertionError` (`11 !== 12`, `'' !== 'bsess-42'`) pre-existing in `loop-compaction` user-turn alignment & `project-core` (`applyBackgroundJobToThread`) | `agent-loop-core` / `project-core` (7/9 pass; unrelated 33/33 Phase-8 MJS tests pass) |
| `npm test` (`scripts/run-tests.mjs`) | Full unfiltered suite runtime | Exceeds 360s execution deadline when run unfiltered in a single shell call | Repo-wide test runner scheduling |

## 2. Pre-Existing Quality Ratchet Drift (`scripts/check-quality-ratchet.mjs`)

- Baseline file: `.quality-baseline.json` (intentionally **not** modified or waived).
- Current repo-wide violations reported by `node scripts/check-quality-ratchet.mjs`:
  - `topSingletons`: `110 > baseline 108 (+2)` — `6` top-level `new Map/Set` singletons originate in prior phase audit scripts (`scripts/audit-phase14-gate1-lib.ts`, `scripts/audit-phase17-gate1.ts`, `scripts/audit-phase18-gate1.ts`, `scripts/audit-phase19-gate1-lib.ts`, `scripts/audit-phase19-gate1.ts`, `scripts/audit-phase20-gate1.ts`).
  - `globalThisMutations`: `6 > baseline 5 (+1)` — `1` originates in `scripts/audit-phase2-gate1.ts` (plus `5` in `server-sandbox.mjs`).
- Phase-1 surviving modules (`src/research/security/{security-guard,capability-isolation,credential-vault,security-libos,tenancy,coma-budget,primitives,security-core}.ts`) and Phase-1 audit scripts (`scripts/audit-phase1-gate*.ts`) introduce **0** `globalThisMutations` and **0** new `topSingletons`.
