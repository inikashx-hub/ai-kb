# Phase 10 — Gate 1 Audit Report (Immutable Baseline)

- **Schema:** `aikb-3gate-audit-v1`
- **Phase:** 10 — Studio Core, Study Chats & Domain Packs (`7,346` LOC across 10 modules)
- **Baseline Artifact:** `benchmarks/phase10-gate1-report.json` (**IMMUTABLE** — never overwrite)
- **Baseline SHA-256:** `dd8b8f2d73842d96a82c2a0694a36cc25865c1dbf8e29badb207b1fc0c69e69c`
- **Golden Corpus:** `benchmarks/golden-corpus-phase10.json` (`25` tasks: `15` baseline-breakers, `19` local-only deterministic, `6` live Gemini pairs)
- **Live Model:** `gemini-3.5-flash-lite` (`store: false`, `thinking_level: "minimal"`, `25,000ms` hard timeout)
- **Pre-flight:** `tsc --ignoreConfig --noEmit` (0 errors) + local smoke check (`22/22` exports OK)

## 1. Module Inventory, Reach & Gate-1 Verdicts

| Module | LOC | Used / Total Exports | `% Unused` | Runtime Callers | Gate-1 Verdict | Notes |
| --- | ---: | ---: | ---: | ---: | :---: | --- |
| `src/research/studio/studio-core.ts` | 1,564 | 21 / 33 | 36.4% | 40 | `SIMPLIFY` | Active runtime; >600 LOC heavy |
| `src/research/studio/study-chats.ts` | 1,719 | 2 / 18 | 88.9% | 3 | `FIX + RETEST` | Bugs `P10-B01`, `P10-B02`, `P10-B03`; 88.9% unused runtime exports |
| `src/research/studio/domain-packs.ts` | 2,181 | 28 / 37 | 24.3% | 39 | `FIX + RETEST` | Bug `P10-B05`; >600 LOC heavy |
| `src/research/studio/packs-core.ts` | 80 | 1 / 1 | 0.0% | 8 | `KEEP` | Lean, 100% reach, 0 bugs |
| `src/research/studio/browser-keys.ts` | 143 | 18 / 21 | 14.3% | 38 | `KEEP` | Lean, 85.7% reach, 0 bugs |
| `src/research/studio/b2-urls.ts` | 190 | 0 / 6 | 100.0% | 0 | `ARCHIVE` | 0 runtime callers (duplicated in `src/web/core/helpers.ts`); bug `P10-B06` |
| `src/research/studio/calc-core.ts` | 669 | 9 / 17 | 47.1% | 2 | `SIMPLIFY` | Active `studio-calc` caller; >600 LOC & >40% unused |
| `src/research/studio/index.ts` | 16 | Barrel | N/A | — | `BARREL` | Studio barrel re-export |
| `src/research/studio/make-studio.ts` | 56 | Barrel | N/A | — | `BARREL` | Make Studio barrel re-export |
| `src/research/studio/make-studio/structured-formats.ts` | 728 | 11 / 15 | 26.7% | 2 | `FIX + RETEST` | Bug `P10-B07`; 3/3 live WINs on `comment_refine`; >600 LOC |

*Note on `b2-urls.ts`: `src/web/core/helpers.ts` maintains its own active copies of `buildPackFetchUrls`, `resolveAudioTrackUrl`, and `resolveAudioFallbackUrl` used by `src/web/features/audio-companion.ts`. `src/research/studio/b2-urls.ts` has 0 runtime callers outside its barrel and tests.*

## 2. Deterministic Suite Summary

- **Passed:** `12 / 19` (`1` note below on `P10-T12`)
- **Bugs Found (6 canonical Gate-1 IDs):**

| ID | Severity | Module | Symbol | Status | Finding |
| --- | :---: | --- | --- | :---: | --- |
| `P10-B01` | **P0** | `src/research/studio/study-chats.ts` | `createStudyChatSqlStore:organizeChat` | `open` | Corrupted `data_json` silently falls back to `{}` and overwrites the stored thread payload, wiping all conversation nodes. |
| `P10-B02` | **P0** | `src/research/studio/study-chats.ts` | `createStudyChatSqlStore:writeChunksAndFts` | `open` | Non-transactional `DELETE` + `INSERT` leaves a thread with partial/0 chunks if an `INSERT` throws mid-loop. |
| `P10-B03` | **P1** | `src/research/studio/study-chats.ts` | `searchStudyChatsHybrid` | `open` | Non-abort `filterCandidates` errors (`429`/`503`/timeout/parse) are swallowed into `{ used: false, reason: 'filter_error' }` with no error message, status, or log. |
| `P10-B05` | **P1** | `src/research/studio/domain-packs.ts` | `isCodePackIdPattern` | `open` | Pack-isolation divergence vs `packs-core.ts` (`NON_CODE_PACK_HINT_RE`): IDs such as `code-pack-upsc` and `coding-pack-history` route to `study` in `packs-core.ts` and `code` in `domain-packs.ts`. |
| `P10-B06` | **P1** | `src/research/studio/b2-urls.ts` | `resolveAudioTrackUrl` | `open` | `pages_path` accepts arbitrary external `https://` URLs because `sanitizeAudioRelPath` only blocks traversal (`..`). *(Module also slated for `ARCHIVE`.)* |
| `P10-B07` | **P1** | `src/research/studio/make-studio/structured-formats.ts` | `tokenizeArithmeticExpr` | `open` | Malformed multi-dot numeric literals (e.g. `1.2.3`) evaluate `Number()` to `NaN` and silently coerce to `0` instead of throwing `#VALUE!`. |

*Transparency note on `P10-T12`: The Gate-1 script's static regex check (`src.includes('__proto__') && src.includes('unquoteYamlVal')`) matched two unrelated lines (`isReservedPackId` at L859 and `unquoteYamlVal` at L1434), causing a false pass. Because this Gate-1 report is immutable, we do NOT fabricate a `P10-B04` ID retroactively; the real missing frontmatter key guard in `parseDomainPackFromMarkdown` will be recorded and fixed as a **Gate-2-discovered finding** (`P10-G2-01`).*

## 3. Live Gemini Paired Trials (`gemini-3.5-flash-lite`, `store: false`, `thinking_level: minimal`)

- **API Reliability:** `12 / 12 OK` (`0` errors, `0` timeouts)
- **Total Real Tokens:** `2,579` tokens (`$0.000452`)

| Task | Pair Group | Breaker? | Outcome | Module Pass / Tokens / Latency | Baseline Pass / Tokens / Latency | Raw Inspection Note |
| --- | --- | :---: | :---: | --- | --- | --- |
| `P10-L01` | `study_chat_search` | Yes | `TIE` | `true` / `215` / `3815ms` | `true` / `234` / `6691ms` | Both answered SDF `6.25%` collateral-free; module excluded archived 2023 thread while baseline leaked it. |
| `P10-L02` | `study_chat_search` | No | `TIE` | `true` / `203` / `798ms` | `true` / `250` / `997ms` | Both answered `11.5%` (with CCB) and `15%` (SFBs). |
| `P10-L03` | `study_chat_search` | Yes | `TIE` | `true` / `130` / `794ms` | `true` / `130` / `967ms` | Both answered `'to'` instead of `'than'`. |
| `P10-L04` | `comment_refine` | Yes | **`WIN`** | `true` / `320` / `751ms` | `false` / `229` / `848ms` | Baseline applied resolved comment (`XYZ_RESOLVED_DO_NOT_APPLY`); module ignored it and added CP warning. |
| `P10-L05` | `comment_refine` | No | **`WIN`** | `true` / `261` / `3203ms` | `false` / `181` / `3420ms` | Baseline applied resolved comment (`OLD_RESOLVED_1999`); module ignored it and added collateral-free note. |
| `P10-L06` | `comment_refine` | Yes | **`WIN`** | `true` / `254` / `3331ms` | `false` / `172` / `837ms` | Baseline applied resolved comment (`STALE_DELETED_TAG`); module ignored it and added `11.5%` total CRAR. |

- **`study_chat_search` summary:** `0 W / 3 T / 0 L` (`548` vs `614` tokens = `-10.7%`; **INCONCLUSIVE (saturated)** on answer accuracy, though module correctly enforced `archivedFilter: 'active'`).
- **`comment_refine` summary:** **`3 W / 0 T / 0 L`** (`+100 pp` accuracy win vs naive all-comments baseline; token overhead `835` vs `582` due to `<kb-artifact>` framing and explicit anchor formatting).

## 4. Pre-Existing Unrelated Failures

- `tests/make-studio-core.test.mjs:34:1` (`classifyDeliverableCategory` returns `'docs'` instead of `'routine'` for `{ origin: 'outbox', type: 'markdown' }`). `classifyDeliverableCategory` lives in `src/research/studio/make-studio/catalog.ts` (Phase 17), not Phase 10; tracked in `benchmarks/PREEXISTING_FAILURES.md` as `PRE-05`.

---

## REPORTING HONESTY CHECKLIST
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (immutable baseline written once; SHA-256 recorded above).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`N/A` in Gate 1; canonical list is `P10-B01`, `P10-B02`, `P10-B03`, `P10-B05`, `P10-B06`, `P10-B07`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **Pending Gate 2** (`b2-urls.ts` marked `ARCHIVE`, physical move executed in Gate 2).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **Pending Gate 2** (0% cut in Gate 1).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no LLM-judge calls in Gate 1).
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (Gate 1 only).
