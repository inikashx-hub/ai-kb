# Phase 19 — Gate 1 Audit Report (`Playground & Study Pedagogy Modules`)

- **Schema:** `aikb-3gate-audit-v1`
- **Immutable Baseline Artifact:** `benchmarks/phase19-gate1-report.json`
- **Baseline SHA-256:** `7b48fd25677f535c6555976dde6bca6b08cbd881fd97e58d1c351e58e7f1dd95`
- **Model / Config:** `gemini-3.5-flash-lite`, `thinking_level: "minimal"`, `store: false`, `timeoutMs: 25000`
- **Total Phase 19 LOC (`wc -l`):** `7,902` across `10` modules

## 1. Reach, Bloat & Gate-1 Verdicts

| Module | `wc -l` | Runtime Exports Used | Non-Research Callers | Research Callers | Gate-1 Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| `src/research/studio/playground-core.ts` | 1,199 | 19/19 (0% unused) | 6 (`src/server/routes/playground.ts`, `src/web/features/playground/*`) | 3 | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/studio/playground-mcp-web.ts` | 967 | 16/17 (6% unused) | 6 (`src/server/routes/playground.ts`, `src/web/features/playground/*`) | 1 | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/studio/playground-patch.ts` | 985 | 9/11 (18% unused) | 6 (`src/server/routes/playground.ts`, `src/web/features/playground/*`) | 2 | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/studio/playground-dimsteer.ts` | 439 | 8/11 (27% unused) | 6 (`src/server/routes/playground.ts`, `src/web/features/playground/*`) | 2 | `FIX + RETEST` |
| `src/research/studio/playground-drive-bridge.ts` | 786 | 15/16 (6% unused) | 3 (`src/web/features/playground/*`) | 1 | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/studio/playground-retire.ts` | 266 | 9/9 (0% unused) | 6 (`src/server/routes/playground.ts`, `src/web/features/playground/*`) | 1 | `FIX + RETEST` |
| `src/research/mcp/mcp-study-pedagogy.ts` | 887 | 13/17 (24% unused) | 0 | 6 (`mcp-study-*`) | `SIMPLIFY` + `FIX + RETEST` |
| `src/research/mcp/mcp-study-malleable.ts` | 497 | 11/14 (21% unused) | 0 | 4 (`mcp-study-*`) | `FIX + RETEST` |
| `src/research/data/search/curriculum.ts` | 471 | 9/13 (31% unused) | 0 | 8 (`search/*`, `web-search-*`) | `FIX + RETEST` |
| `src/research/data/search/knowledge-tracing.ts` | 1,405 | 2/6 (67% unused) | 0 | 3 (`qbat.ts`, `search/index.ts`, `web-search-evidence.ts`) | `SIMPLIFY` + `FIX + RETEST` |

*Zero modules qualify for `ARCHIVE`/`DELETE` because all 10 have active runtime or internal research callers.*

## 2. Deterministic Bug Ledger (`0/18` Passed on Baseline)

| ID | Module | Severity | Status | Evidence |
| --- | --- | :---: | :---: | --- |
| `P19-B01` | `playground-core` | P1 | `open` | `validateJsonAgainstSimpleSchema` ignores `enum` constraints (`schemaValid=true` for `"invalid_group"`). |
| `P19-B02` | `playground-core` | P1 | `open` | `exportInteractionsSdkCode` leaves unescaped `'` in `curl -d '...'` (`"India's Digital Rupee"`) and emits JSON `false`/`true`/`null` in Python. |
| `P19-B03` | `playground-core` | P1 | `open` | `auditCiteGuardSentences` bypasses conflicting-`%` check when evidence has zero `%` literals (`"9.5%"` marked `grounded`). |
| `P19-B04` | `playground-core` | P1 | `open` | `analyzeThinkingTrajectory` propagates `NaN` `peemScore`; `evaluateGroundedCacheGates` returns `safeToReuse=true` on empty evidence. |
| `P19-B05` | `playground-core` | P2 | `open` | `computeStedSimilarity` returns `score=1` (`type_equivalent`) for distinct Hindi strings stripped to `[]` by ASCII tokenizer. |
| `P19-B06` | `playground-mcp-web` | P1 | `open` | `sanitizeBidirectionalContext` propagates `humanSignals=Infinity`, `agentSignals=NaN`, and coerces `revision=""` to `0`. |
| `P19-B07` | `playground-mcp-web` | P1 | `open` | `buildBidirectionalContextBlock` fails to escape unclosed `[/Bidirectional Context Loop` tags and HTML comments `<!--...-->`. |
| `P19-B08` | `playground-mcp-web` | P1 | `open` | `executeMcpWebToolCall` (`read_state`) propagates `tokensEst=Infinity` into `attachedTokensEst` (serialized as `null`). |
| `P19-B09` | `playground-patch` | P1 | `open` | `detectPatchConflicts` silently bypasses conflicts (`0`) on `baseRevision=NaN`; `replayPatchLog` accepts `revision=NaN`. |
| `P19-B10` | `playground-patch` | P1 | `open` | `applyJsonPatchWithLog` accepts RFC 6902 `replace` on `/evidenceIds/-` and pushes instead of rejecting. |
| `P19-B11` | `playground-dimsteer` | P1 | `open` | `stripDimSteerBlock` leaves unclosed `[DimSteer Calibration]` block intact, yielding duplicate blocks (`openTagCount=2`). |
| `P19-B12` | `playground-drive-bridge` | **P0** | `open` | `parseReplayComment` selects FIRST match so embedded `<!-- ai-kb-replay:{"evil":true} -->` hijacks `replayMeta`; `serializePlaygroundRunToMarkdown` allows `javascript:` citation URLs. |
| `P19-B13` | `playground-drive-bridge` | P1 | `open` | Legacy `buildDriveBridgeSnapshotOps` emits disallowed paths (`/title`); `classifyDriveItem` triggers on substring `"my-ai-kb-draft.md"`. |
| `P19-B14` | `playground-retire` | P1 | `open` | `computeCachePrefixKey` throws on missing `evidenceIds`; `authorizeChunkWrite` poisons `outputChars=NaN` and `firstTokenMs=NaN`. |
| `P19-B15` | `mcp-study-pedagogy` | P1 | `open` | `checkSymbolLedgerConsistency` returns false `ok=true` for unregistered `chartSeries`; `detectMisconceptionTag` misses Hinglish `"koi change nahi"`; `scrubAnswerLeak` misses spaced `"4 %"`. |
| `P19-B16` | `mcp-study-malleable` | P1 | `open` | `fitWithFramingSuffix` permanently truncates long bodies (`476 -> 352` chars after toggling `rigorous` → `balanced`). |
| `P19-B17` | `curriculum` | P1 | `open` | `normalizeCurriculumPredicates` keeps `examMask=Infinity`; `resolveItemCurriculumProfile` tags `"NOT UPSC"` as `upsc`; `matchesCurriculumPredicates` skips `stageTargets` without `stageMask`. |
| `P19-B18` | `knowledge-tracing` | P1 | `open` | `scoreHitKnowledgeTracingBoost` false-boosts Hinglish `"di"`/`"si"` (`1.41x`); `evaluateQueryKnowledgeTracing` ignores `"ratio nahi"`; `buildKnowledgeTracingState` propagates `trackedMistakesCount=Infinity`. |

## 3. Live Gemini Paired Ablation (`filterContextConformal` vs. Raw-All-Chunks Baseline)

- **Status:** `OK` (`6/6` pairs OK, `0/12` API failures, total cost `$0.000429`)
- **Accuracy:** Module **`4/6`** vs. Baseline **`5/6`** (`-16.7 pp` accuracy delta at `targetRecall=0.72`!)
- **Tokens (`usage.total_tokens`):** Module **`1,176`** vs. Baseline **`2,376`** (**`50.5%` saved**)
- **Latency (p50):** Module **`3,007 ms`** vs. Baseline **`837 ms`** *(no latency claim; accuracy regressed on `p19-rag-03`)*
- **Key Live Finding:** Aggressive `targetRecall=0.72` cut `p19-rag-03` to 1 chunk (`98` vs `371` tokens, `-73.6%`) and caused an accuracy drop (`1/2` vs `2/2`). Both arms missed the strict 3-term threshold on `p19-rag-01` (`1/3` vs `2/3`). Efficiency saving does NOT excuse accuracy regression (`KEEP` requires zero accuracy loss).

---

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (baseline created once; SHA-256 `7b48fd25677f535c6555976dde6bca6b08cbd881fd97e58d1c351e58e7f1dd95`)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A** (Gate 1 baseline)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (`0` `ARCHIVE`/`DELETE` modules)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A** (Gate 1 baseline; 6 modules flagged `SIMPLIFY`)
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM judge in Gate 1)
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 1 baseline)
