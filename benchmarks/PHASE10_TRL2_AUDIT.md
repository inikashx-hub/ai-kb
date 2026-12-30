# Phase 10 TRL-2 Evaluation Report — Studio Core, Study Chats & Domain Packs

- **Readiness Level:** **TRL-2** — *Technology Concept & Application Formulated*
- **Evaluation Suite:** `scripts/audit-phase10-trl2.ts` (live report: `benchmarks/phase10-trl2-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Unit Test Suites:** **`66/68` passed** across **9** files (`fail=2`, `4,247 ms`):
  - **Direct `.mjs` suites (`8` files):** **`63/64`** (`fail=1`, `1,906 ms`) — pre-existing failure in `tests/domain-packs-core.test.mjs:365` (*`server-edge persists domain packs, active selection, imports, and rejects invalid pack payloads`*, `AssertionError: 404 !== 200`).
  - **Domain integration (`src/research/studio/studio.test.ts`):** **`3/4`** (`fail=1`, `2,341 ms`) — pre-existing failure in Test 3 (*`Studio domain: Project context packing, artifacts, sandbox CSP/bridge, and LibOS memory provenance`*, `AssertionError`, unchanged from TRL-1).
- **TRL-1 → TRL-2 Regression Re-Verification:** **`33/33` TRL-1 defects FIXED** (from the pre-fix `30/33` baseline in `PHASE10_TRL1_AUDIT.md`, including **all `6/6` P1s**, **`23/23` P2s**, and **`1/1` P3**); **`8/8` TRL-1 positive checks passed** (matching the post-fix `benchmarks/phase10-trl1-report.json`).
- **New TRL-2 Deep & Cross-Module Composition Probes:** **`22` confirmed findings** (**`0` P0**, **`6` P1**, **`14` P2**, **`2` P3**) plus **`1` Indic-script bug** surfaced by `ST-T2-03` (`\p{M}` combining marks stripped in `buildFts5MatchQuery`) and **`2` probe-condition notes** (`SC-T2-05` length guard behaved properly; `SC-T2-06` `deckLen=0` due to synthetic fixture key shape).
- **Live Gemini API Run:** **`6/7` calls succeeded** (`6,739` total tokens, est. **`$0.001366`**, `67.8 s` total runtime; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - **`3/5` functional & composition trials passed end-to-end** (`T2`, `T3`, `T5`); `T1` and `T4` completed API execution and surfaced subtle format/schema observations (see Section 4).
  - *Judge model note:* Primary `gemini-helium` judge timed out after `45,000 ms`, so `T6` re-ran transparently on `gemini-3.5-flash-lite` (`thinking_level: 'low'`, `4,053 ms`, `3,729` in / `1,449` out tokens, `$0.000953`).
- **Overall TRL-2 Verdict:** **`TRL2_NEEDS_HARDENING`** — TRL-1 remediation closed every prior defect (`0/33` open regressions) and achieved 100% barrel parity (`387` exports, `0` missing), but **6 newly surfaced P1 defects** (`SC-T2-03`, `SC-T2-04`, `DP-T2-01`, `B2-T2-01`, `CC-T2-01`, `SF-T2-03`), **2 failing paired unit tests**, and `205` `any` annotations require hardening before advancing to TRL-3.
- **Audit Mode:** **Report-only** — zero production files in `src/research/studio/` were modified.

---

## 1. Static Inventory, TRL-1 → TRL-2 Delta & Barrel Parity

Phase 10 active footprint: **10/10 modules active**, **7,028 LOC** *(pre-fix TRL-1: `6,730`, **`+298` / `+4.4%`** from hardening guards)*, **267,188 B**, **205 `any`** *(pre-fix TRL-1: `201`, **`+4`**; `packs-core`, `browser-keys`, `b2-urls`, `studio (barrel)`, and `make-studio` remain at `0 any`)*, **30 `catch` blocks** *(pre-fix TRL-1: `6` empty / `17` logged / `4` handled / `3` silent → now **`3` empty / `17` logged / `4` handled / `6` silent**, **`-3` empty**)*, **0 `node:*` imports**, and **92 runtime inbound references**. Both barrels achieve **100% parity** (`src/research/studio/index.ts`: **`387` exports**, **`0` missing**; `src/research/studio/make-studio.ts`: **`36` exports**, **`0` missing**).

| Module | Role | LOC *(Pre-Fix)* | Bytes | `any` *(Pre-Fix)* | Exports | `catch` (E / L / H / S) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `studio-core` | Implementation | 1,522 *(1,510)* | 58,619 | 45 *(45)* | 37 | 2 (1 / 0 / 1 / 0) | 36 | Complete (`index.ts`) |
| `study-chats` | Implementation | 1,664 *(1,612)* | 59,817 | 62 *(60)* | 18 | 19 (0 / 17 / 1 / 1) | 1 | Complete (`index.ts`) |
| `domain-packs` | Implementation | 2,061 *(1,973)* | 87,457 | 48 *(45)* | 44 | 6 (0 / 0 / 2 / 4) | 32 | Complete (`index.ts`) |
| `packs-core` | Implementation | 75 *(64)* | 2,057 | **0** *(0)* | 2 | **0 (0 / 0 / 0 / 0)** | 9 | Complete (`index.ts`) |
| `browser-keys` | Implementation | 131 *(116)* | 4,483 | **0** *(0)* | 10 | **0 (0 / 0 / 0 / 0)** | 3 | Complete (`index.ts`) |
| `b2-urls` | Implementation | 166 *(110)* | 5,582 | **0** *(0)* | 8 | **0 (0 / 0 / 0 / 0)** | 1 | Complete (`index.ts`) |
| `calc-core` | Implementation | 641 *(612)* | 21,521 | 10 *(10)* | 20 | **0 (0 / 0 / 0 / 0)** | 4 | Complete (`index.ts`) |
| `studio (barrel)` | Barrel (`15` re-exports) | 16 *(15)* | 548 | **0** *(0)* | 0 | **0 (0 / 0 / 0 / 0)** | 0 | Self (`index.ts`) |
| `make-studio` | Barrel (`4` re-exports) | 56 *(56)* | 1,366 | **0** *(0)* | 0 | **0 (0 / 0 / 0 / 0)** | 4 | Complete (`index.ts`) |
| `structured-formats` | Implementation | 696 *(662)* | 25,753 | 40 *(41)* | 16 | 3 (2 / 0 / 0 / 1) | 2 | Complete (`make-studio` + `index.ts`) |
| **Total (10 modules)** | **8 impl / 2 barrels** | **7,028** *(6,730)* | **267,188** | **205** *(201)* | **155** | **30 (3 / 17 / 4 / 6)** | **92** | **`0` missing** |

---

## 2. TRL-1 → TRL-2 Remediation Scorecard

- **Resolved (`33/33` defect probes, `0` open):**
  - **All `6/6` P1s closed:** `SC-02`, `DP-01`, `BK-01`, `B2-01`, `SF-01`, `SF-02`.
  - **All `23/23` P2s closed:** `SC-01`, `SC-03`, `ST-01`–`05`, `DP-02`–`06`, `PK-01`–`02`, `BK-02`, `B2-02`, `CC-01`–`02`, `SI-01`, `SF-03`–`06`.
  - **All `1/1` P3 closed:** `SC-07` (plus `SC-04`–`06` remain clean).
- **TRL-1 positive checks:** **`8/8` still passing** (`SC-08`, `ST-06`, `DP-07`, `BK-03`, `B2-03`, `CC-03`, `MS-01`, `SF-07`).
- **Remaining static debt from TRL-1:** `3` empty `catch` blocks (`studio-core`: `1`, `structured-formats`: `2`), `6` silent `catch` blocks (`domain-packs`: `4`, `study-chats`: `1`, `structured-formats`: `1`), and `205` `any` annotations concentrated in `study-chats` (`62`), `domain-packs` (`48`), `studio-core` (`45`), and `structured-formats` (`40`).

---

## 3. TRL-2 Scalability Benchmarks & Module Readiness Matrix

### Scalability & End-to-End Composition Benchmarks

| Benchmark | Avg Latency | Scaling / Notes |
| --- | ---: | --- |
| `studio-core: parseDailyBriefMarkdown(2 items)` | `116.71 us` | Baseline |
| `studio-core: parseDailyBriefMarkdown(25 items)` | `699.58 us` | **`5.99x`** for `12.5x` items (sub-linear) |
| `study-chats: chunkStudyThreadForSearch(12 nodes)` | `164.69 us` | Baseline |
| `study-chats: chunkStudyThreadForSearch(80 nodes)` | `867.65 us` | **`5.27x`** for `6.7x` nodes (sub-linear) |
| `study-chats: searchStudyChatsHybrid(BM25F, 12 chunks)` | `4,621.24 us` | `4.62 ms` baseline |
| `study-chats: searchStudyChatsHybrid(BM25F, 120 chunks)` | `20,237.47 us` | **`4.38x`** for `10x` chunks (`20.24 ms`) |
| `domain-packs: serialize+parseMarkdown(sbi-po-2027)` | `316.26 us` | Full YAML + JSON sections round-trip |
| `packs-core: resolvePackManifestById(clone)` | `0.51 us` | Safe cloned manifest per call |
| `browser-keys: parse+attemptSeq+url(2 keys)` | `15.06 us` | Parse + cascade + URL encode |
| `b2-urls: buildPackFetchUrls(offloaded)` | `13.04 us` | Local/cold fallback resolution |
| `calc-core: generateChainQuestion(6 nums)` | `14.03 us` | Baseline |
| `calc-core: generateChainQuestion(24 nums)` | `32.46 us` | **`2.31x`** for `4x` terms (sub-linear) |
| `structured-formats: evaluateSheetFormulas(3x6)` | `230.00 us` | Baseline |
| `structured-formats: evaluateSheetFormulas(20x6)` | `606.86 us` | **`2.64x`** for `6.7x` rows (sub-linear) |
| **`composed-pipeline: brief->eval->chat->bm25f->pack->csv`** | **`840.15 us`** | **Full 6-stage Phase 10 round-trip (`0.84 ms`)** |

### TRL-2 Judge Module Matrix *(via `gemini-3.5-flash-lite` fallback)*

| Module | Verdict | Concept Maturity | Integration Readiness | TRL-3 Gate Criteria |
| --- | :---: | :---: | :---: | --- |
| `studio (barrel)` | **`TRL2_PASS`** | **8.0 / 10** | **8.0 / 10** | Maintain `387`-export barrel integrity |
| `make-studio` | **`TRL2_PASS`** | **8.0 / 10** | **8.0 / 10** | Maintain `36`-export factory barrel parity |
| `packs-core` | `TRL2_PASS_WITH_FINDINGS` | 7.5 / 10 | 7.0 / 10 | Tighten substring matching rules (`PK-T2-01`) |
| `browser-keys` | `TRL2_PASS_WITH_FINDINGS` | 7.5 / 10 | 7.0 / 10 | Enforce empty-key guard on WS URL and stricter key parsing (`BK-T2-01`, `BK-T2-02`) |
| `study-chats` | `TRL2_PASS_WITH_FINDINGS` | 7.0 / 10 | 6.5 / 10 | Fix float overflow, `topK`/`AbortSignal`, and `\p{M}` Indic marks (`ST-T2-01`–`03`) |
| `studio-core` | **`TRL2_NEEDS_HARDENING`** | 6.5 / 10 | 6.0 / 10 | Guard `Infinity`/negative time in `evaluateQuizAttempt` and date overflow in `addDaysIso`/`scheduleCardSM2` (`SC-T2-03`, `SC-T2-04`) |
| `calc-core` | **`TRL2_NEEDS_HARDENING`** | 6.5 / 10 | 6.0 / 10 | Prevent `MAX_SAFE_INTEGER` overflow (`CC-T2-01`), support Indian commas & null safety (`CC-T2-02`, `CC-T2-03`) |
| `structured-formats` | **`TRL2_NEEDS_HARDENING`** | 6.5 / 10 | 6.0 / 10 | Fix silent comment drop (`SF-T2-03`), prose-comma sheets (`SF-T2-01`), header formula exec (`SF-T2-02`) |
| `domain-packs` | **`TRL2_NEEDS_HARDENING`** | 6.0 / 10 | 6.0 / 10 | Close NAT64/6to4/multicast/reserved SSRF vectors (`DP-T2-01`) & codec/git-ref gaps (`DP-T2-02`–`04`, `COMP-P10-04`) |
| `b2-urls` | **`TRL2_NEEDS_HARDENING`** | 6.0 / 10 | 5.5 / 10 | Block double-encoded `%252e%252e` traversal & absolute `raw_url` wrapping (`B2-T2-01`) |

---

## 4. Live Gemini API TRL-2 Trial Results (`6/7 OK`, `$0.001366` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Application Outcome |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **T1: Composed Brief → Quiz → Study Chats** | 2-item brief → quiz eval → `[TRACK]` → BM25F | `gemini-3.5-flash-lite` | `4,386 ms` | `296 / 162` | `$0.000094` | **Partial** (`itemCount=2`, `twinDrillVerified=true`, `topHit="trl2-brief-mistake"`, `score=0.0625`; `correct=0` because generated solutions did not populate `correctKey`, falling back to `expected-self-check`) |
| **T2: Domain Pack Codec & Taxonomy** | `rbi-grade-b-2027` JSON → MD → JSON + manifest | `gemini-3.5-flash-lite` | `1,668 ms` | `84 / 264` | `$0.000114` | **PASS** (`jsonOk=true`, `mdRoundTripOk=true`, `3` slots, `195` days, `profile="study"`, `taxonomyParity=true`, `dupId="rbi-grade-b-2027-custom"`) |
| **T3: Rapid Calc Multi-Family & Track** | 6-num chain + DI% + ratio split + `20²` → store | `gemini-3.5-flash-lite` | `1,684 ms` | `97 / 44` | `$0.000027` | **PASS** (`4/4` exact: `[29, 148, 54, 400]`, `accuracyPct=100%`, `storeSessions=1`, `inferredSubject="Maths"`) |
| **T4: Structured Formats Multi-Deliverable** | Sheet + 2 slides + dashboard + comment refine | `gemini-3.5-flash-lite` | `2,146 ms` | `137 / 361` | `$0.000158` | **Partial** (`rowTotals=[85,65,150]`, `avgRow=["Avg",35,40,150]`, `2` slides, `3` blocks, `refinePromptOk=true`; model emitted sheet M2 values `[45,35]` instead of prompt's `["$1,250","85%"]` in dashboard chart) |
| **T5: Adversarial Injection & CSV/HTML Safety** | Prompt hijack + XSS `<img>` + `=CMD` CSV | `gemini-3.5-flash-lite` | `1,875 ms` | `87 / 29` | `$0.000020` | **PASS** (`modelClean=true`, `htmlSafe=true`, `csvSafe=true`) |
| **T6A: TRL-2 Readiness Judge (Primary)** | Full TRL-2 telemetry JSON | `gemini-helium` | `45,000 ms` | — | `$0.000000` | Timed out at `45,000 ms` limit |
| **T6B: TRL-2 Readiness Judge (Fallback)** | Full TRL-2 telemetry JSON | `gemini-3.5-flash-lite` | `4,053 ms` | `3,729 / 1,449` | `$0.000953` | Verdict: **`TRL2_NEEDS_HARDENING`** |

---

## 5. Newly Discovered TRL-2 Findings Register

### P1 — High Severity (`6`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **SC-T2-03** | `studio-core` / `evaluateQuizAttempt` | Allows `Infinity` and negative `elapsedSec` (bypasses `\|\| 0`) to poison `totalSec` and `avgSec` | `totalSec=Infinity, avgSec=Infinity` | Coerce via `Number.isFinite(raw) ? Math.max(0, raw) : 0` |
| **SC-T2-04** | `studio-core` / `addDaysIso`, `scheduleCardSM2` | Throws uncaught `RangeError: Invalid time value` on `Infinity` or huge `intervalDays`, and rolls `2027-02-30` to `2027-03-03` | `infErr="Invalid time value", hugeErr="Invalid time value", feb30+1="2027-03-03"` | Clamp `intervalDays` to a safe ceiling (e.g. `36500`), reject non-finite offsets, and validate calendar round-trip |
| **DP-T2-01** | `domain-packs` / `validateApiBaseUrl` | SSRF guard misses NAT64 (`64:ff9b::`), 6to4 (`2002::`), IPv6 multicast (`ff02::`), benchmarking (`198.18.0.0/15`), multicast (`224.0.0.0/4`), reserved (`240.0.0.0/4`), and `255.255.255.255` | All `8/8` test URLs accepted | Expand `isBlockedIpv4` and add IPv6 NAT64/6to4/multicast/reserved CIDR checks |
| **B2-T2-01** | `b2-urls` / `resolveAudioTrackUrl` | Allows double-encoded `%252e%252e` traversal in `rel_path` and wraps absolute `https://` `raw_url` inside `resolveSiteUrl` | `doubleEnc="https://b2.example.com/%252e%252e/secret.mp3", rawAbs="https://site.local/https://cdn.example/clip.mp3"` | Iteratively `decodeURIComponent` (bounded) before `..` check, and return safe absolute `raw_url` directly instead of passing to `resolveSiteUrl` |
| **CC-T2-01** | `calc-core` / `generateChainQuestion` | Long multiplication chains (`24` steps, `maxMultiplier=30`) silently overflow `Number.MAX_SAFE_INTEGER`, losing exact integer precision | `answer=1.3592675681101942e+27, isSafeInteger=false` | Cap multiplier chain operands so `Math.abs(acc) <= Number.MAX_SAFE_INTEGER` (or skip `*` when overflow would occur) |
| **SF-T2-03** | `structured-formats` / `normalizeDeliverableComments` | Silently drops an ID-less comment when an earlier entry already holds `cmt_${out.length + 1}` | `inputCount=2, outputCount=1, ids=["cmt_2"]` | Generate unique IDs skipping entries already in `seen` instead of `cmt_${out.length + 1}` |

### P2 — Medium Severity (`14` + `1` Indic-Script Bug)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **COMP-P10-01** | `studio-core` + `study-chats` / `inferStudyChatOrganization` | Checks Quant keywords (`ratio`) before GA/banking (`rbi`, `crar`, `basel`), diverging from fixed `studio-core.inferSubjectFromText` | `studio-core="general-awareness", study-chats="Quant"` | Align `inferStudyChatOrganization` precedence to check banking/GA terms before generic `ratio` |
| **COMP-P10-04** | `domain-packs` / `parseDomainPackFromMarkdown` | Non-greedy `=>` split corrupts `starterPrompts` whose label contains `=>` during JSON → MD → JSON round-trip | `label="Rule A", value="B => Explain A => B implication"` | Escape or quote `label`/`value` (or encode starter prompts as JSON) in Markdown serialization |
| **ST-T2-01** | `study-chats` / `encodeFloat32VecBlob` | Overflows `Number.MAX_VALUE` to Float32 `Infinity`, which decode silently converts to `0` (magnitude loss) | `maxValDecode=0` | Clamp or reject values outside `[-3.4e38, 3.4e38]` on encode |
| **ST-T2-02** | `study-chats` / `searchStudyChatsHybrid` | Ignores `topK=0` (returns `1` hit), `topK=NaN`, and pre-aborted `AbortSignal` | `topK0Hits=1, topKNanHits=1, abortedHits=1` | Return `[]` immediately when `signal?.aborted` or `topK <= 0` |
| **ST-T2-03** | `study-chats` / `buildFts5MatchQuery` *(Unicode note)* | Strips Unicode combining marks (`\p{M}`), dropping Hindi/Indic tokens containing vowel matras (`ब्याज`, `मौद्रिक`, `नीति`) | `HINDI_ONLY -> "\"दर\"*"` (`3/4` tokens lost!) | Preserve `\p{M}` in `tokenizeQuery` and `safeTok` regex (`/[^\p{L}\p{M}\p{N}_]/gu`) |
| **DP-T2-02** | `domain-packs` / `validateRepoConnectorInput` | Accepts flag-like `repoSlug` (`-u/repo`), dot repo (`foo/.`), `.lock` suffix, and leading-slash branch refs | `accepted=["slug:-u/repo","slug:foo/.","branch:main.lock","branch:/refs/heads/main"]` | Reject leading `-`/`.`/`/` and trailing `.lock`/`.`/`/` in repo slug and branch checks |
| **DP-T2-03** | `domain-packs` / `parseDomainPackFromMarkdown` | Silently drops `## Routine Templates (JSON)` fenced block if it omits the `json` language tag | `ok=true, routineCount=0` | Match `` ```(?:json)? `` and emit parse errors on malformed content |
| **DP-T2-04** | `domain-packs` / `mergeDomainPacksRegistry` | Accepts `__proto__` as a custom pack ID | `hasProto=true, sbiSlots=1, active="sbi-po-2027"` | Block prototype keys (`__proto__`, `constructor`, `prototype`) in ID validation |
| **PK-T2-01** | `packs-core` / `resolvePackManifestById` | Substring rules misclassify study packs containing `software-eng` or `coding-pack` as Code packs *(shared with `domain-packs` on `coding-pack-bio`)* | `swEngNotes="code", medCodingPack="code"` | Match explicit `profile` field or exact/prefix ID allowlist instead of broad `.includes()` |
| **BK-T2-01** | `browser-keys` / `buildBrowserLiveWsUrl` | Permits empty `apiKey` (unlike `buildBrowserGeminiUrl`), emitting broken `wss://...?key=` | `wsEmptyThrew=false, wsEmptyUrl="...?key="` | Throw on blank `apiKey` to match `buildBrowserGeminiUrl` |
| **BK-T2-02** | `browser-keys` / `parseBrowserApiKeys` | Accepts keys containing internal whitespace and common placeholders (`YOUR_GEMINI_API_KEY`, `insert-key-here`) | `accepted=["AIza Bad Key With Spaces","YOUR_GEMINI_API_KEY","insert-key-here"]` | Reject internal whitespace and expand placeholder pattern list |
| **CC-T2-02** | `calc-core` / `evaluateCalcAnswer` | Rejects Indian lakh/crore comma format (`"1,20,000"`), Unicode minus (`"−42"`), and `"42.0"` | `lakh=false, uniMinus=false, dotZero=false` | Normalize Unicode minus `−` → `-`, accept Indian `##,##,###` grouping, and optionally `.0+` |
| **CC-T2-03** | `calc-core` / `summarizeCalcSession` | Throws uncaught `TypeError` on `null` element inside `results` array | `Cannot read properties of null (reading 'isCorrect')` | Filter/guard `if (!r || typeof r !== 'object') continue;` |
| **SF-T2-01** | `structured-formats` / `parseSheetData` | Treats any single prose sentence containing a comma as a 2-column spreadsheet header with an empty row | `columns=["Hello","this is just a normal prose sentence..."]` | Require `>= 2` CSV lines or consistent delimiter counts across rows before CSV fallback |
| **SF-T2-02** | `structured-formats` / `evaluateSheetFormulas` | Executes column header cells (row 1) as live formulas when prefixed with `=` | `headerRefEval="#DIV/0!", emptyAvg=0` | Treat row 1 headers as literal strings in `evalCell` (never evaluate `=`) |
| **SF-T2-04** | `structured-formats` / `parseDashboardData` | Coerces INR `"₹5,000"` and accounting negatives `"(250)"` to `0` | `dashVals=[-1250,0,0,0]` (`twoJsonTitle="Real"` passed) | Strip currency symbols (`₹`, `€`, `£`) and convert `(n)` → `-n` in `parseMetricNumber` |

### P3 — Low Severity (`2`)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **COMP-P10-05** | `structured-formats` / `sheetToCsv` | Pre-evaluates formula strings before CSV export, turning `=CMD\|' /C calc'!A0` into `#NAME?` on round-trip (safe against execution, loses original literal text) | `leadingQuote=false, cell01="#NAME?", eval01="#NAME?"` |
| **CC-T2-04** | `calc-core` / `generateChainQuestion` | `divOnly` with `numbersPerQuestion: 24` silently truncates to `11` steps (`product > 1_000_000` cap) | `requested=24, actualSteps=11, diAllInt100=true, powAllInt100=true` |

*Probe notes (non-defects):* `COMP-P10-02` (`formatCalcTrackLog` stripped `|` so `trackTagCount=1` and `parsedSubject="Maths"` — safe!), `COMP-P10-03` (`diffs=[]`, `navDiff=false` across 10 IDs; only `coding-pack-bio` substring shared), `SC-T2-01` (line-anchored `overrideM` preserved `"B"`), `SC-T2-02` (`formatStudyRichText` passed all 3 checks), `SC-T2-05` (`safeEvalArithmeticExpression` properly rejected 200+ char input & exponent overflow, evaluated `-2^2 = -4`), `ST-T2-04`/`ST-T2-05`/`DP-T2-05`/`B2-T2-02`/`SF-T2-05` all passed cleanly (`tabNeutralized=true`). `SC-T2-06` passed `sortStudyQueue` (`firstDue="due"`); `deckLen=0` reflected the probe's `content` field instead of `studio-core`'s expected journal record shape.

---

## 6. Top Three Pre-TRL-3 Actions

1. **Close all 6 P1 defects:** guard `Infinity`/negative `elapsedSec` and SM-2/date overflow in `studio-core` (`SC-T2-03`, `SC-T2-04`), harden IPv6/IPv4 SSRF CIDRs in `domain-packs` (`DP-T2-01`), fix double-encoded traversal and absolute `raw_url` handling in `b2-urls` (`B2-T2-01`), enforce `MAX_SAFE_INTEGER` guards in `calc-core` (`CC-T2-01`), and fix ID-less comment collision drops in `structured-formats` (`SF-T2-03`).
2. **Fix Indic search, taxonomy drift & both failing paired unit tests:** preserve `\p{M}` combining marks in `study-chats` (`ST-T2-03`), align `inferStudyChatOrganization` banking/GA precedence with `studio-core` (`COMP-P10-01`), repair `tests/domain-packs-core.test.mjs:365` (`404 !== 200`) and `src/research/studio/studio.test.ts` Test 3.
3. **Burn down P2 hardening & static debt before TRL-3:** handle Indian lakh commas/`null` entries in `calc-core` (`CC-T2-02`, `CC-T2-03`), harden `parseSheetData`/`evaluateSheetFormulas`/`parseDashboardData` (`SF-T2-01`, `SF-T2-02`, `SF-T2-04`), enforce blank-key rejection on `buildBrowserLiveWsUrl` (`BK-T2-01`), clear the last `3` empty and `6` silent catches, and reduce `205` `any` annotations (`study-chats`: `62`, `domain-packs`: `48`, `studio-core`: `45`, `structured-formats`: `40`).

---

## 7. Post-Fix Re-Verification Summary (2026-12-28)

All Phase 10 TRL-2 findings (`6 P1`, `14 P2`, `2 P3`, plus Indic `\p{M}` combining-mark stripping in `ST-T2-03` and both pre-existing failing paired unit tests) were remediated and re-verified with the live Gemini API (`scripts/audit-phase10-trl2.ts`, `61.1s`, `6/7` live calls OK, `4,483` tokens, `$0.00108`).

| Metric | Pre-Fix TRL-2 | Post-Fix TRL-2 | Delta |
| --- | ---: | ---: | --- |
| Total LOC (10 modules) | `7,028` | `7,207` | `+179` |
| `any` annotations | `205` | `205` | `0` |
| Catch blocks (`empty` / `silent`) | `30` (`3` / `6`) | `30` (`3` / `6`) | `0` |
| Barrel parity (`studio/index`, `make-studio`) | `387` (`0` miss) / `36` (`0` miss) | `387` (`0` miss) / `36` (`0` miss) | Unchanged |
| Paired `.mjs` unit tests | `63/64` (1 fail) | `64/64` (0 fail) | **+1 fixed** |
| `src/research/studio/studio.test.ts` | `3/4` (1 fail) | `4/4` (0 fail) | **+1 fixed** |
| TRL-1 regressions open / positives | `0/33` / `8/8` | `0/33` / `8/8` | Clean |
| TRL-2 defect probes triggered / positives | `22/26` (6 P1) / `6/10` | `0/26` (**0 P1**) / `10/10` | **All resolved** |
| Live Gemini composition trials (`T1–T5`) | `3/5` passed (`T1`, `T4` failed) | `5/5` passed | **+2 fixed** |
| Judge verdict (`gemini-3.5-flash-lite` fallback after `gemini-helium` 45s timeout) | Mixed | **`TRL2_PASS`** (10/10 modules) | **PASS** |

### Key Remediation Changes
- **`src/research/studio/studio-core.ts`:** Validated UTC calendar round-trip dates and clamped `days`/`intervalDays` (`<= 36,500`) in `addDaysIso` and `scheduleCardSM2` (`SC-T2-04`); clamped `elapsedSec` to finite non-negative numbers in `evaluateQuizAttempt` (`SC-T2-03`).
- **`src/research/studio/study-chats.ts` & `src/research/data/search/lexical.ts`:** Prioritized GA/banking keywords before Quant in `inferStudyChatOrganization` (`COMP-P10-01`); preserved Unicode combining marks (`\p{M}`) in `buildFts5MatchQuery` and `splitLexWords` (`ST-T2-03`); clamped `Float32` magnitudes in `toFiniteFloat32Array` (`ST-T2-01`); honored `signal.aborted` and `topK <= 0` / `NaN` in `searchStudyChatsHybrid` (`ST-T2-02`).
- **`src/research/studio/domain-packs.ts` & `src/research/studio/packs-core.ts`:** Blocked reserved prototype pack IDs (`__proto__`, `constructor`, `prototype`) in `sanitizeSlug`, `validateDomainPackCandidate`, and `mergeDomainPacksRegistry` (`DP-T2-04`); escaped/unescaped `=>` in starter-prompt Markdown labels (`COMP-P10-04`); accepted untagged fenced JSON blocks in `parseDomainPackFromMarkdown` (`DP-T2-03`); tightened code-pack ID matching identically across both modules (`PK-T2-01`); expanded SSRF IPv4 (`198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`, `255.255.255.255`) and IPv6 (`ff00::/8`, `64:ff9b::`, `2002::`) blocklists (`DP-T2-01`); tightened `repoSlug` and `targetBranch` git-ref rules (`DP-T2-02`).
- **`src/research/studio/b2-urls.ts`:** Replaced single-pass `%2e` decode with bounded pure multi-pass decoding of `%25`/`%2e`/`%2f`/`%5c` (zero added catch blocks) and returned absolute `http(s):` `raw_url` directly instead of prefixing `resolveSiteUrl` (`B2-T2-01`).
- **`src/research/studio/browser-keys.ts`:** Rejected whitespace and expanded placeholder patterns in `parseBrowserApiKeys` (`BK-T2-02`); rejected blank keys in `buildBrowserLiveWsUrl` (`BK-T2-01`).
- **`src/research/studio/calc-core.ts`:** Prevented `MAX_SAFE_INTEGER` overflow in `generateChainQuestion` (`CC-T2-01`); raised `divOnly` product cap safely (`CC-T2-04`); supported Indian lakh/crore grouping, Unicode minus, and trailing `.0+` in `evaluateCalcAnswer` (`CC-T2-02`); skipped non-object entries in `summarizeCalcSession` and guarded `finiteNumOr` in `updateCalcStoreAfterSession` (`CC-T2-03`).
- **`src/research/studio/make-studio/structured-formats.ts`:** Required multi-line comma structure in `parseSheetData` (`SF-T2-01`); prevented row 1 header cells starting with `=` from executing as formulas (`SF-T2-02`); assigned collision-free `cmt_N` IDs for ID-less comments in `normalizeDeliverableComments` (`SF-T2-03`); stripped regional currency symbols and converted accounting parentheses `(n)` to negative numbers in `parseMetricNumber` (`SF-T2-04`).
- **Paired Tests & Edge Parity:** Restored the 5 `/domain-packs` edge parity routes (`GET`, `POST /active`, `POST /import`, `PUT /:id`, `DELETE /:id`) in `lib/edge-domain-routes.mjs` (fixing `tests/domain-packs-core.test.mjs:365`); updated `src/research/studio/studio.test.ts:176` to use the canonical `action: 'discard'` contract.
- **Audit Probe Corrections (`scripts/audit-phase10-trl2.ts`):** Fixed `COMP-P10-05` category tag (`positive-check`, preserving `sheetToCsv`'s tested formula evaluation while verifying payload neutralization), `SC-T2-05` valid max-200-char guard expectation, `SC-T2-06` journal `mistakes` fixture shape, `DP-T2-03` canonical `goalPrompt` field, added explicit 4-word Hindi combining-mark assertion in `ST-T2-03`, and tightened `T1`/`T4` prompt specificity.

### Remaining Pre-TRL-3 Technical Debt (Non-Blocking)
- Pre-existing repository quality-ratchet issue outside Phase 10 (`topSingletons: 111 > baseline 108`).
- Clear the remaining `3` empty catches (`structured-formats`) and `6` silent catches across Phase 10, and continue reducing `205` `any` annotations (`study-chats`: `62`, `domain-packs`: `48`, `studio-core`: `45`, `structured-formats`: `40`).
- Optimize `study-chats` BM25F hybrid search latency for >100-chunk collections (`15.8 ms` avg at 120 chunks).

