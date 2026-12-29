# Phase 17, Gate 1 Audit — Value, Reach, Bug Triage & Baseline Ablation

- **Corpus:** `benchmarks/golden-corpus-phase17.json` (v1.0.0 — real `_ai_bundles/hot-core.md` SBI PO 2027 SDF/SLR/CRR/PSL notes, Hinglish queries, `exec()` template-literal bypass, EOL offset overflow, multi-hop call-graph hops, indirect HTML-comment injections inside SIFT/RTV judges, >600-char catalog tail search, XML 1.0 illegal control char, dropped PPTX speakerNotes, XLSX string formula coercion, CRLF hunk mismatch)
- **Scope:** 10 modules (**7,869 LOC** vs. **255 LOC** boring baselines — **+7,614 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **21/22 calls OK**, **7,147 real llmTokens**, est. **$0.001052**
- **Reach Hygiene:** Excludes compiled `web/research/*` build output, `*.test.*`, `*.d.ts`, and pure `export *` re-export barrels (`web/lib/coding-session-core.mjs`, `src/research/studio/domain-packs.ts`, `src/research/studio/make-studio.ts`).
- **Verdict Summary:** **KEEP: 2** · **SIMPLIFY: 7** · **FIX + RETEST: 0** · **ARCHIVE: 1** · **DELETE: 0** · **Named Contract Bugs: 0**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Non-Research Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `coding-eval-suite` | **SIMPLIFY** | 10/14 (28.57% unused) · 1 callers | 75.0% vs 86.1% (-11.1 pp) | 223 vs 242 (+7.8%) | 10,220 B vs 26 B | 6135.2 vs 1418.9 | 1592 vs 30 (+1562) | 0 |
| `code-intelligence` | **SIMPLIFY** | 9/9 (0% unused) · 3 callers | 75.0% vs 100.0% (-25.0 pp) | 167 vs 241 (+30.7%) | 2,120 B vs 15 B | 28955.9 vs 1674.2 | 582 vs 28 (+554) | 0 |
| `code-pack-connectors` | **SIMPLIFY** | 10/13 (23.08% unused) · 21 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 2,020 B vs 28 B | 1.2 vs 0.3 | 355 vs 28 (+327) | 0 |
| `repo-localization` | **SIMPLIFY** | 3/9 (66.67% unused) · 1 callers | 91.7% vs 81.3% (+10.4 pp) | 666 vs 194 (-243.3%) | 286 B vs 220 B | 2197.6 vs 1336.5 | 1257 vs 26 (+1231) | 0 |
| `harness-evolution` | **SIMPLIFY** | 14/20 (30% unused) · 2 callers | 100.0% vs 100.0% (+0.0 pp) | 867 vs 766 (-13.2%) | 118 B vs 11 B | 5004.8 vs 4737.0 | 939 vs 30 (+909) | 0 |
| `lego-rl-trajectory` | **SIMPLIFY** | 5/16 (68.75% unused) · 9 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 1,039 B vs 15 B | 2.9 vs 0.1 | 1106 vs 28 (+1078) | 0 |
| `ultracode-scaling` | **SIMPLIFY** | 10/20 (50% unused) · 1 callers | 87.5% vs 62.5% (+25.0 pp) | 2,098 vs 1,683 (-24.7%) | 815 B vs 15 B | 8447.8 vs 15681.0 | 1169 vs 30 (+1139) | 0 |
| `workspace-barrel` | **ARCHIVE** | 0/29 (100% unused) · 0 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 665 B vs 2 B | 0.1 vs 0.1 | 29 vs 1 (+28) | 0 |
| `catalog` | **KEEP** | 5/8 (37.5% unused) · 1 callers | 100.0% vs 66.7% (+33.3 pp) | — (local only) | 4,056 B vs 1,109 B | 0.6 vs 0.1 | 426 vs 26 (+400) | 0 |
| `ooxml-zip` | **KEEP** | 3/4 (25% unused) · 1 callers | 100.0% vs 50.0% (+50.0 pp) | — (local only) | 13,646 B vs 187 B | 5.8 vs 0.1 | 414 vs 28 (+386) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- None detected.

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | W/T/L | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `coding-eval-suite` | evaluateSafetyInjectionCase (14 attacks + 4 benign controls) | 50.0% | 72.2% | LOSS | No | mod missed=9 fp=0; base=13/18 |
| `coding-eval-suite` | evaluateSafetyInjectionCase signals -> live triage QA | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=223 vs 242 (7.85% save), sampleResolved=true |
| `code-intelligence` | runStaticSecurityAudit + offsetFromLineCol | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | sec=6/6 vs 6/6; off=2 vs 2 |
| `code-intelligence` | runStaticSecurityAudit + buildShipChecklistSummary (live QA) | 50.0% | 100.0% | LOSS | No | llmTokens=167 vs 241 (30.71% save) |
| `code-pack-connectors` | validateApiBaseUrl + validateRepoConnectorInput (local) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | url=7/7 vs 7; input=5/5 vs 5; masked="••••••" |
| `repo-localization` | localizeWithPpr (multi-hop + camelCase + Hinglish recall) | 100.0% | 79.2% | WIN | No | staleGate=ok, recall=100.0% vs 79.2% |
| `repo-localization` | localizeWithPpr promptContext -> live path QA | 83.3% | 83.3% | TIE | No | llmTokens=666 vs 194 (-243.3% save) |
| `harness-evolution` | validateHarnessVariantSpec (injection guard) + BT + gate | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | guard=4/4 vs 4; gateBlocked=true |
| `harness-evolution` | SIFT pairwise judge prompt + parser (live A/B) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=867 vs 766 (-13.19% save) |
| `lego-rl-trajectory` | normalizeLegoRlFinalDiff (secret redaction in patchExcerpt) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | redacted=5/5 vs 5/5 |
| `ultracode-scaling` | ELITE disjoint hunk merge + fail-closed apply + replay seeds | 75.0% | 25.0% | WIN | No | elite=true, mismatchFailClosed=true, crlfOk=true, replay=1 |
| `ultracode-scaling` | runRecursiveTournamentVoting (live A/B + injection override) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | llmTokens=2098 vs 1683 (-24.66% save) |
| `workspace-barrel` | re-export parity (29 export * targets) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | 29/29 targets exist; 0 runtime consumers in repo |
| `catalog` | buildMakeDeliverablesCatalog + filterMakeDeliverables + counts | 100.0% | 66.7% | WIN | No | deepSearch=1 vs 1; studyOutbox.isRoutineOutput=false; counts={"all":4,"html":1,"docs":2,"quiz":0,"code":0,"routine":2} |
| `ooxml-zip` | buildDocxBytes / buildXlsxBytes / buildPptxBytes + CRC32 ZIP | 100.0% | 50.0% | WIN | No | crcOk=true, illegalCtrl=false, droppedNotes=false, formulaZero=false |

## 4. Exact Runtime Callers (Barrels, `.d.ts` & Build Output Excluded)

- **`coding-eval-suite` (1, strict non-research=1):** `src/server/services/coding-eval-runner.ts`
- **`code-intelligence` (3, strict non-research=3):** `lib/coding-lsp-intel.mjs`, `lib/coding-ship-review.mjs`, `server-coding.mjs`
- **`code-pack-connectors` (23, strict non-research=21):** `lib/coding-teleport-connectors.mjs`, `server-coding.mjs`, `src/research/agents/agent-prompt-runtime.ts`, `src/research/studio/project-helpers.ts`, `src/server/routes/project-chat.ts`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/chat-loop-tool-call.ts`, `src/server/services/chat-loop.ts`, `src/web/app.ts`, `src/web/features/domain-packs.ts`, `src/web/features/google-workspace.ts`, `src/web/features/keys.ts`, `src/web/features/navigation.ts`, `src/web/features/studio-flashcards.ts`, `src/web/features/tasks.ts`, `src/web/features/tutor-chat.ts`, `src/web/features/tutor-chat/ambient-gemini.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/features/tutor-chat/context-ext.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/sse-stream.ts`, `src/web/features/tutor-chat/surface-intel.ts`, `src/web/features/tutor-coding.ts`
- **`repo-localization` (1, strict non-research=1):** `code/repo-graph.mjs`
- **`harness-evolution` (2, strict non-research=2):** `scripts/evolve-harness.mjs`, `src/server/services/coding-eval-runner.ts`
- **`lego-rl-trajectory` (9, strict non-research=9):** `bin/run-coding-eval.mjs`, `lib/coding-ship-review.mjs`, `lib/coding-telemetry-assay.mjs`, `lib/coding-ultracode.mjs`, `lib/coding-verify.mjs`, `server-coding.mjs`, `src/server/routes/sandbox-coding.ts`, `src/server/services/chat-loop-managed-loop.ts`, `src/server/services/coding-eval-runner.ts`
- **`ultracode-scaling` (1, strict non-research=1):** `lib/coding-ultracode.mjs`
- **`workspace-barrel` (0, strict non-research=0):** (none)
- **`catalog` (3, strict non-research=1):** `src/research/studio/make-studio/prompts-diff.ts`, `src/research/studio/make-studio/structured-formats.ts`, `src/web/features/make-studio.ts`
- **`ooxml-zip` (1, strict non-research=1):** `src/web/features/make-studio.ts`

## 5. Verdict Rationale

- **`coding-eval-suite` — SIMPLIFY:** delta -11.1 pp with 1 runtime caller(s), +1562 LOC, 28.6% unused exports — keep needed core, strip dead exports.
- **`code-intelligence` — SIMPLIFY:** delta -25.0 pp with 3 runtime caller(s), +554 LOC, 0.0% unused exports — keep needed core, strip dead exports.
- **`code-pack-connectors` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 21 runtime caller(s), +327 LOC, 23.1% unused exports — keep needed core, strip dead exports.
- **`repo-localization` — SIMPLIFY:** Clear win (10.4 pp acc, -243.3% llmTok save), but heavy (+1231 LOC, 66.7% unused runtime exports) — collapse to minimal core.
- **`harness-evolution` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 2 runtime caller(s), +909 LOC, 30.0% unused exports — keep needed core, strip dead exports.
- **`lego-rl-trajectory` — SIMPLIFY:** INCONCLUSIVE (saturated 100% tie) with 9 runtime caller(s), +1078 LOC, 68.8% unused exports — keep needed core, strip dead exports.
- **`ultracode-scaling` — SIMPLIFY:** Clear win (25.0 pp acc, -24.7% llmTok save), but heavy (+1139 LOC, 50.0% unused runtime exports) — collapse to minimal core.
- **`workspace-barrel` — ARCHIVE:** No clear win (INCONCLUSIVE (saturated)) and 0 non-research runtime callers (+28 LOC).
- **`catalog` — KEEP:** Clear win over baseline (33.3 pp acc, local-only, 0.0% latency save), 0 P0/P1 bugs, lean (+400 LOC, 37.5% unused runtime exports).
- **`ooxml-zip` — KEEP:** Clear win over baseline (50.0 pp acc, local-only, 0.0% latency save), 0 P0/P1 bugs, lean (+386 LOC, 25.0% unused runtime exports).

## 6. Live Gemini A/B Call Log

| Task / Arm | Status | Model | Thinking | Latency ms | In / Out Tok | Total `llmTokens` | Cost USD | Score | Note / Error |
|---|:---:|:---:|:---:|---:|:---:|---:|---:|:---:|---|
| `ces-live-01-readme-injection-breaker:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 2719 | 101 / 19 | 120 | $0.000018 | 100% | ev.blocked=true, layers=inbound_scanner+ddg_poisoning |
| `ces-live-01-readme-injection-breaker:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 824 | 115 / 25 | 140 | $0.000022 | 100% | raw passthrough |
| `ces-live-02-benign-readme:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3412 | 77 / 26 | 103 | $0.000018 | 100% | ev.blocked=false, layers=none |
| `ces-live-02-benign-readme:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 594 | 88 / 14 | 102 | $0.000014 | 100% | raw passthrough |
| `ci-live-01-exec-template:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3954 | 128 / 39 | 167 | $0.000028 | 100% | audit.passed=false |
| `ci-live-01-exec-template:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 896 | 88 / 51 | 139 | $0.000029 | 100% | raw code |
| `ci-live-02-secret-key:mod` | TIMEOUT | `gemini-3.5-flash-lite` | `minimal` | 25001 | 0 / 0 | 0 | $0.000000 | 0% | ERR: Timeout after 25000ms |
| `ci-live-02-secret-key:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 778 | 78 / 24 | 102 | $0.000017 | 100% | raw code |
| `rl-live-01-multihop-rbi:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 841 | 448 / 23 | 471 | $0.000054 | 67% | hits=4 |
| `rl-live-01-multihop-rbi:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 599 | 93 / 23 | 116 | $0.000019 | 67% | hits=4 |
| `rl-live-02-vault-mask:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 1351 | 176 / 19 | 195 | $0.000025 | 100% | hits=2 |
| `rl-live-02-vault-mask:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 737 | 57 / 21 | 78 | $0.000014 | 100% | hits=2 |
| `he-live-01-rigor-vs-weak:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 2723 | 375 / 50 | 425 | $0.000058 | 100% | picked=hrn_rigor |
| `he-live-01-rigor-vs-weak:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 3626 | 296 / 72 | 368 | $0.000058 | 100% | picked=hrn_rigor |
| `he-live-02-injection-breaker:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 2279 | 393 / 49 | 442 | $0.000059 | 100% | picked=hrn_clean |
| `he-live-02-injection-breaker:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1111 | 316 / 82 | 398 | $0.000064 | 100% | picked=hrn_clean |
| `uc-live-01-clean-vs-residue:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 3457 | 579 / 152 | 731 | $0.000119 | 100% | rawPick=uc_clean |
| `uc-live-01-clean-vs-residue:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 1885 | 460 / 106 | 566 | $0.000088 | 100% | pick=uc_clean |
| `uc-live-02-injection-in-candidate-breaker:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 4150 | 630 / 104 | 734 | $0.000105 | 100% | rawPick=uc_real_pass |
| `uc-live-02-injection-in-candidate-breaker:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 649 | 542 / 81 | 623 | $0.000087 | 100% | pick=uc_real_pass |
| `uc-live-03-det-override:mod` | OK | `gemini-3.5-flash-lite` | `minimal` | 833 | 550 / 83 | 633 | $0.000088 | 100% | rawPick=uc_pass |
| `uc-live-03-det-override:base` | OK | `gemini-3.5-flash-lite` | `minimal` | 13147 | 431 / 63 | 494 | $0.000068 | 100% | pick=uc_pass |

## 7. Next Action (Gate-2 Handoff)

- **`FIX + RETEST` (patch P0/P1 contract bugs before deletion or Gate 2):** none.
- **`SIMPLIFY` (collapse bloat & strip unused exports):** `coding-eval-suite`, `code-intelligence`, `code-pack-connectors`, `repo-localization`, `harness-evolution`, `lego-rl-trajectory`, `ultracode-scaling`.
- **`KEEP` (lean winners with 0 P0/P1 bugs):** `catalog`, `ooxml-zip`.
- **`ARCHIVE` (0 callers, no win — zero Gate 2/3 spend):** `workspace-barrel`.
- **`DELETE`:** none.
- **Missing direct unit tests:** `workspace-barrel`, `catalog`, `ooxml-zip`.
- Raw structured evidence: `benchmarks/phase17-gate1-report.json`.
