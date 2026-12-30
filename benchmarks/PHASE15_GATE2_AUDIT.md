# Phase 15 — Gate 2 Audit Report (Fix, Cleanup, Wiring & Single-User Safety)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 15 — Web Search MCP Pipeline
- **Verdict:** **`SIMPLIFY_DEFERRED`** *(replaces legacy `PASS` — cannot claim `PASS` because 9 active oversized modules remain uncollapsed pending coordinated refactors; unexporting symbols does NOT satisfy `SIMPLIFY`)*
- **Immutable Legacy Gate-1 Baseline:** `benchmarks/phase15-gate1-report.json` (`SHA-256: a2f08074436926e1388681e232616816ce7a0d16a06067a414c644d451fafda9` — **UNTOUCHED**)
- **Strict v1 Gate-1 Retest:** `benchmarks/phase15-gate1-retest-report.json` (`SHA-256: 66f6696b2b1af4c73ecbc181b30ed37066a8cf52d4ac2f20bfd1bfd07f7bcecc`; pre-fix `6/15` → post-fix **`15/15`**, `0` open bugs; live `15/16` OK with 1 unmasked timeout)
- **Machine Report:** `benchmarks/phase15-gate2-report.json`

## 1. Physical Cleanup Verification

- `0` Phase 15 modules qualified for `ARCHIVE` or `DELETE`: every module has 2–13 active non-research runtime callers (`server-web-search-mcp.mjs`, `lib/web-search-*.mjs`, `lib/mcp-builtin-study.mjs`, `src/server/services/study-rav-runner.ts`, `src/web/features/mcp-workbench/render-apps-pane.ts`, `server-kb-tools.mjs`, `server-mcp.mjs`, `src/server/routes/project-chat.ts`).
- Barrel `src/research/mcp/web-search-mcp.ts` verified at `12/12` required export parity (`D-P15-11`).

## 2. Bug Closure & Honest Origin Accounting

- **Legacy Gate-1 Bug IDs (`benchmarks/phase15-gate1-report.json`):** `[]` *(legacy report claimed 0 bugs; this report does NOT falsely claim legacy IDs existed there).*
- **Strict v1 Re-Audit Bugs Fixed (`P15-B01`..`P15-B09`, `foundInGate: "gate1-v1-retest"`):**

| ID | Severity | Module | Symbol | Status | Fix Summary |
| --- | :---: | --- | --- | :---: | --- |
| `P15-B01` | **P0** | `web-search-normalize.ts` | `canonicalizeWebSearchUrl` | `fixed` | Rejects CR/LF/control chars and non-`http(s)` schemes using `URL.canParse(s)`; returns `""` on invalid/unsafe input. |
| `P15-B02` | **P0** | `web-search-normalize.ts` | `sanitizeWebEvidenceField` | `fixed` | Matches unclosed `<script|style|iframe|object|embed|noscript>` and unclosed `<!--` to EOF, escalating to `risk: "high"`; guards non-finite `maxChars`. |
| `P15-B03` | **P1** | `web-search-ingest.ts` | `extractBiTemporalFactsFromText` | `fixed` | Strips HTML comments (closed & unclosed) and `<script>` blocks before scanning rates. |
| `P15-B04` | **P1** | `web-search-ingest.ts` | `filterBiTemporalFactsForQuery` | `fixed` | Excludes superseded facts (`validTo` set or `isCurrent === false`) on non-historical queries even when `asOfDate` is omitted. |
| `P15-B05` | **P1** | `mcp-study-rav.ts` | `parseRavVlmCriticResponse` | `fixed` | Rejects non-plain JSON objects and missing/unknown verdicts (`used: false, verdict: "revise"`); maps `"fail"`/`"reject"` to `"revise"`. |
| `P15-B06` | **P2** | `web-search-ingest.ts` | `normalizeTemporalDateIso` | `fixed` | Validates real calendar dates via `Date.UTC` round-trip so `"2025-99-99"` and `"2025-02-31"` return `fallback`. |
| `P15-B07` | **P1** | `mcp-study-trace.ts` | `interpolateTraceFrame` | `fixed` | Guards `null`/non-object snapshot states and requires `Number.isFinite` on numeric interpolation endpoints. |
| `P15-B08` | **P2** | `web-search-layout.ts` | `extractLayoutAwarePdfDocument` | `fixed` | Caps `/FlateDecode` inflated stream size at 8 MB, replaces quadratic byte concatenation with chunked decode, and clamps `maxChars >= 240`. |
| `P15-B09` | **P2** | `web-search-planning.ts` | `stripSearchOperatorsForPublicApis` | `fixed` | Strips bare dangling `site:` / `-site:` operators (`-?site:[^\s]*`). |

## 3. Single-User Safety Tests, Compile & Quality Ratchet

- **Unit & Safety Suites:** **`52 / 52 passed`** (`mcp-study-rav.test.ts`, `mcp-study-trace.test.ts`, `web-search-mcp.test.ts`, `audit-phase15-gate1.test.ts`, `audit-phase15-gate2.test.ts`).
- **Strict v1 Retest Deterministic Checks:** **`15 / 15 passed`** (`0` open P0/P1/P2 findings).
- **Compiled JS (`npx tsc -p tsconfig.research.json`):** **`0 errors`**.
- **Quality Ratchet (`scripts/check-quality-ratchet.mjs`):** **Zero new drift** introduced by Phase 15 edits. Pre-existing repo drift outside Phase 15 remained unchanged before and after edits (`silentReturnCatch: 57 > 55 (+2)`, `topSingletons: 110 > 108 (+2)`). Using `URL.canParse` in `P15-B01` avoided adding a `silentReturnCatch`.

## 4. `SIMPLIFY_DEFERRED` Accounting (No Fake Cuts)

| Module | Pre-Turn LOC | Gate-2 LOC | Delta | Status |
| --- | ---: | ---: | ---: | :---: |
| `src/research/mcp/web-search-normalize.ts` | 2,432 | 2,431 | `-1` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-verify.ts` | 2,195 | 2,195 | `0` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-evidence.ts` | 2,304 | 2,304 | `0` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-planning.ts` | 1,718 | 1,718 | `0` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-ingest.ts` | 981 | 1,003 | `+22` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-layout.ts` | 598 | 606 | `+8` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/web-search-mcp.ts` | 78 | 78 | `0` | `BARREL` |
| `src/research/mcp/pyq-current-affairs.ts` | 3,633 | 3,633 | `0` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/mcp-study-rav.ts` | 749 | 771 | `+22` | `SIMPLIFY_DEFERRED` |
| `src/research/mcp/mcp-study-trace.ts` | 964 | 970 | `+6` | `SIMPLIFY_DEFERRED` |
| **Total** | **15,652** | **15,709** | **`+57`** | `SIMPLIFY_DEFERRED` |

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase15-gate1-report.json` untouched; SHA-256 verified).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`closedGate1BugIds: []` for legacy Gate 1; `P15-B01`..`P15-B09` explicitly labeled `foundInGate: "gate1-v1-retest"`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` modules marked `ARCHIVE`/`DELETE`).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — marked `SIMPLIFY_DEFERRED`** (`netDelta: +57` LOC for bug fixes; zero fake unexport claims).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 2 report).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 2 report; Gate 3 marked `PENDING_DOGFOOD`).
