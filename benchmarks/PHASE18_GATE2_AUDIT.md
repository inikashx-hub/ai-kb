# Phase 18 — Gate 2 Audit Report (`Agent Routing & Proactivity Subsystems`)

- **Schema:** `aikb-3gate-audit-v1`
- **Verdict:** **`SIMPLIFY_DEFERRED`** *(all 18/18 Gate-1 bugs fixed & verified; 0 new quality-ratchet drift; collapse deferred on 9 modules >600 LOC; open P2 live triage prompt finding `P18-G2-01`)*
- **Immutable Gate-1 Baseline:** `benchmarks/phase18-gate1-report.json` (`130969f2a335397f295b8143803f1bc9b46ec953177dd7ddd5cbb04aa6d3b7bd` — verified unchanged)
- **Gate-1 Retest Report:** `benchmarks/phase18-gate1-retest-report.json` (`210f4395cae2627053c6e0da384a3fb4b86b9b69c2f8fd533fec944f9322881e`)

## 1. Gate-1 Bug Closure (`18/18` Fixed, Verified by Retest & Safety Suite)

Every ID below exists verbatim in `benchmarks/phase18-gate1-report.json` and now passes in both `benchmarks/phase18-gate1-retest-report.json` (`18/18`) and `scripts/audit-phase18-gate2.test.ts` (`18/18`):

- `P18-B01` (`pilot-bandit-router`): Finite guards added in `loadState` for `pulls`, `discountedPulls`, `successes`, `ewmaLatencyMs`, `last429AtMs`, `lastUsedAtMs`.
- `P18-B02` (`pilot-bandit-router`): Finite guards added in `shermanMorrisonRankOneUpdate` and `solveLinearSystem`.
- `P18-B03` (`router-r1-cscr`): Finite guards added for `roleDistribution`, experience `atMs`, `quotaPressure`, and `contrastiveTemp`.
- `P18-B04` (`proactivity-triage`): Expanded English/Hinglish negation detection and guarded `cancelled`/`rescheduled` verbs in `encodeEventSignalAtom` and `evaluateZeroLlmWakeGate`.
- `P18-B05` (`proactivity-triage`): Stripped HTML comments (`<!--...-->`) before building `hay` in `evaluateZeroLlmWakeGate`.
- `P18-B06` (`proactivity-triage`): Required `Number.isFinite(salience)` in KG entity anchor filtering.
- `P18-B07` (`proactivity-signals`): Guarded `NaN`/`Infinity` in `normalizeAuditDecisionEntry` and `evaluateProactiveIntervention`.
- `P18-B08` (`proactivity-signals`): Rejected future-dated cues (`ageMs < 0`) in `evaluateCueMatch` and sanitized `accuracyPct`/`count` in `normalizeStudyTelemetrySnapshot`.
- `P18-B09` (`proactivity-friction-queues`): Recognized Hinglish `"nahi chahiye"` negation, scoped `clusterKey` by `subject` to prevent cross-subject collisions, and preserved invalid/NaN mocks in `computeProactiveQueueStateHash`.
- `P18-B10` (`proactivity-evpi`): Filtered non-finite mock accuracies in `summarizeTelemetryForAeroSketch`, clamped delay bounds in `computeAdaptiveNudgeDelayMs`, and guarded `dueCards` in `buildLocalStudyStateSnapshot`.
- `P18-B11` (`procut-pruning`): Protected unclosed `<standing-rules>`/`<security-policy>` blocks until blank line/end of segment.
- `P18-B12` (`procut-pruning`): Failed closed (throws explicit error) when `evaluateAblationFn` returns a non-finite score.
- `P18-B13` (`procut-pruning`): Widened `SAFETY_INVARIANT_RE`, guarded `persona.workerPrompt` / `styleDirective`, and verified domain-pack/connector safety preservation inside `runProCutOfflineSuite`.
- `P18-B14` (`prompts-diff`): Blocked leading-whitespace CSV formula injection (`'  =HYPERLINK(...)'`) in `csvEscapeCell`.
- `P18-B15` (`prompts-diff`): Stripped `<svg>`, `<form>`, `<meta>`, `<base>`, `<link>`, and `javascript:`/`vbscript:`/`data:` link/action attributes in `buildPrintableDeliverableHtml`.
- `P18-B16` (`prompts-diff`): Bounded `maxChars=Infinity` in `normalizeMakeAttachment` and handled quoted `>` attributes in `extractStreamingDeliverablePreview`.
- `P18-B17` (`mcp-study-memory`): Guarded `dims=NaN` in `computeConceptEmbedding` (no `RangeError`).
- `P18-B18` (`mcp-study-memory`): Guarded `hintTier=NaN`, `responseTimeMs=Infinity`, and `maxCallouts=NaN` across `normalizeMemoryEvent` and `buildJitRecallCallouts`.

## 2. Gate-2 Findings & Simplify Status

- **`P18-G2-01` (P2, open — `proactivity-triage`):** On live Gemini API retest (`gemini-3.5-flash-lite`, `thinking_level: "minimal"`, `store: false`, 12/12 OK, `$0.000493`), `buildTier1EventTriagePayload` scored **`4/6` vs `6/6`** for the fair 24-LOC baseline and consumed **`2,159` vs `1,116` tokens (`-93.5%` saving / `+93.5%` overhead, p50 `2,075 ms` vs `904 ms`)**. Because `buildTier1EventTriagePayload` relies on an external `responseSchema` parameter and mandates `entities[]` extraction on every event, standalone prompt callers miss `ESCALATE` decisions and fall back to `LOG_ONLY`. Follow-up simplification should embed concise JSON schema text and make `entities[]` optional.
- **Physical Cleanup & `SIMPLIFY` Status:** `0` modules deleted or archived (all 9 non-barrel modules have active runtime/CLI/test callers). All 9 non-barrel modules remain above 600 LOC (`7,584` total `wc -l`, `+96` LOC from safety guards), so Gate 2 is honestly marked **`SIMPLIFY_DEFERRED`**.

## 3. Verification & Quality Ratchet

- **Build:** `tsc -p tsconfig.research.json`, `tsconfig.server.json`, `tsconfig.web.json`, and `node scripts/verify-build.mjs` passed (`220` artifacts, `0` orphaned outputs).
- **Tests:** **`63/63` passed** (`22/22` in `audit-phase18-gate2.test.ts` + `mcp-study-memory.test.ts`; `41/41` across `pilot-bandit-router`, `router-r1-cscr`, `proactivity-core`, `procut-pruning`, and `make-studio-core`).
- **Quality Ratchet:** **0 new drift** (unchanged pre-existing baseline deltas: `silentReturnCatch: 57 > 55 (+2)`, `topSingletons: 109 > 108 (+1)`).

---

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`benchmarks/phase18-gate1-report.json` SHA-256 `130969f2a335397f295b8143803f1bc9b46ec953177dd7ddd5cbb04aa6d3b7bd` preserved unchanged)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P18-B01`–`P18-B18` all verified verbatim in `phase18-gate1-report.json`)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`0` `ARCHIVE`/`DELETE` modules in Phase 18)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% — deferred (`SIMPLIFY_DEFERRED`, `netDelta: +96` LOC for safety guards)**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 2 report)
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 2 report)
