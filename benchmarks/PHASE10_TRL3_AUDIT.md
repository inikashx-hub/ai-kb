# Phase 10 TRL-3 Evaluation Report — Studio Core, Study Chats & Domain Packs

- **Readiness Level:** **TRL-3** — *Analytical & Experimental Critical Function / Proof of Concept*
- **Evaluation Suite:** `scripts/audit-phase10-trl3.ts` (live report: `benchmarks/phase10-trl3-report.json`)
- **Generated At:** `2026-12-28T02:43:54.195Z` (`76,004 ms` total runtime)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Live Gemini API Run:** **7/8 calls succeeded** (`4,163` total tokens, est. **`$0.000966`**; models attempted: `gemini-3.5-flash-lite` + `gemini-helium`).
  - **All `6/6` functional & experimental live trials passed (`100%`)**, covering verified isomorphic twin drill PoC, bilingual Hindi+English study chat & FTS5 `\p{M}` retrieval, cross-deliverable sheet/dashboard/blocks round-trip, domain pack lifecycle & profile defaults, adversarial multi-vector red-team, and rapid calc multi-family solver.
  - *Judge model note:* Primary judge `T7A_TRL3_Judge_Helium` (`gemini-helium`) timed out after `45,000 ms` (`45,002 ms` elapsed), so `T7B_TRL3_Judge_FlashLite` (`gemini-3.5-flash-lite`) completed transparently in `2,889 ms` (`1,860` in / `1,198` out tokens, `$0.000665`).
- **Paired Unit Test Suites:** **68/68 passed** across **9** files (`fail=0`, `cancelled=0`, `skipped=0`, `3,414 ms`; `8` `.mjs` suites = `64/64` in `1,647 ms` + `src/research/studio/studio.test.ts` = `4/4` in `1,767 ms`).
- **Prior Regression Re-Verification:** **`0/33` TRL-1 open** (**`8/8` TRL-1 positives passed**) · **`0/25` TRL-2 open** (**`11/11` TRL-2 positives passed**).
- **New TRL-3 PoC Probes:** **`20/22` defect/hardening probes triggered** (**`0` P0**, **`5` P1**, **`14` P2**, **`1` P3**); **`2/22` confirmed already hardened** (`SC-T3-01`, `SC-T3-02`); **`6/6` TRL-3 positive checks passed** *(28 total distinct TRL-3 probes)*.
- **Overall TRL-3 Verdict:** **`TRL3_PASS_WITH_FINDINGS`** — all 10 Phase 10 modules pass unit tests, prior regressions, barrel parity (`387` / `36` exports, `0` missing), and live Gemini PoC trials, with **5 P1**, **14 P2**, and **1 P3** targeted hardening findings to resolve before advancing to TRL-4.
- **Audit Mode:** Initially report-only; **subsequently updated after P1 and P2/P3 remediation** (`2026-12-28T03:25:16.914Z` final live re-run in `benchmarks/phase10-trl3-report.json`).

> **Post-P1 Remediation Verification (`2026-12-28T02:53:01.955Z`, `131,566 ms`):** All **5/5 P1 findings** (`ST-T3-02`, `DP-T3-01`, `B2-T3-01`, `B2-T3-02`, `SF-T3-01`) were **FIXED and verified CLOSED** with targeted regression tests and a fresh live Gemini TRL-3 re-run (`72/72` unit tests passing, `15/22` TRL-3 probes remaining: `0` P0, `0` P1, `14` P2, `1` P3).
>
> **Post-P2/P3 Final Verification (`2026-12-28T03:25:16.914Z`, `165,261 ms`):** All **14/14 P2** and **1/1 P3** remaining findings (`SC-T3-03`, `SC-T3-04`, `ST-T3-01`, `ST-T3-03`, `ST-T3-04`, `DP-T3-02`, `DP-T3-03`, `PK-T3-01`, `BK-T3-01`, `BK-T3-02`, `CC-T3-01`, `CC-T3-02`, `COMP-P10-T3-01`, `SF-T3-02`, `SF-T3-03`) are **FIXED and verified CLOSED** (`20/20` TRL-3 defects resolved across P1–P3):
> - **Static Metrics:** `7,344` LOC, `279,583` B, `206` `any` (zero new `any` inside P2/P3 fixes), `30` catches (`2` empty `[-1]`, `19` logged `[+2]`, `4` handled, `5` silent `[-1]`; `studio-core.ts:339` empty catch and `study-chats.ts:963` silent catch + stale `L...` labels resolved), barrel parity `387` / `36` (`0` missing). Remaining static catch debt outside functional P1–P3 defects: `structured-formats.ts:22`, `structured-formats.ts:38`, `structured-formats.ts:471`, and `domain-packs.ts:1440/1454/1558/1576`.
> - **Paired Unit Tests:** **`78/78` passed** across **9** files (`fail=0`, `3,680 ms`; `74/74` `.mjs` tests + `4/4` `studio.test.ts`; `+6` new P2/P3 regression test blocks on top of P1 tests).
> - **Regressions & Probes:** **`0/33` TRL-1 open** (`8/8` positives) · **`0/25` TRL-2 open** (`11/11` positives) · **`0/22` TRL-3 triggered** (**`0` P0, `0` P1, `0` P2, `0` P3**) · **`6/6` TRL-3 positives passed**.
> - **Live Gemini Final Re-Run:** **`7/8` API calls OK** (`2,732` tokens, est. **`$0.000711`**; `5/6` functional PoC trials passed, `T6_RapidCalc_MultiFamily_Solver` got `2/3` LLM answers `[17, 10, 9]` vs `[17, 10, 99]`; `T7A` `gemini-helium` hit Free Tier 429 daily limit after 2 retries, `T7B` `gemini-3.5-flash-lite` returned **`TRL3_PASS_WITH_FINDINGS`** noting static `any`/remaining catch items in `domain-packs`/`structured-formats`, with **`packs-core`, `browser-keys`, `b2-urls`, `studio (barrel)`, `make-studio` at `TRL3_PASS` (`9.5–10.0`)**).
> - **Closed P2/P3 Evidence:** `SC-T3-03` (`uniMinus=true, rupee=true`), `SC-T3-04` (`hasEmptyMetaCatch=false, cardsReturned=1`), `ST-T3-01` (`["ब्याज","मौद्रिक-नीति","rbi"]`), `ST-T3-03` (`loneSurrogateFound=false`), `ST-T3-04` (`usesPlainTrackObj=false, hasStaleLogLine=false`), `DP-T3-02` (`ok=false`), `DP-T3-03` (`totalModifiedFiles=0, infPr=0`), `PK-T3-01` (`misclassedAsCode=[]`), `BK-T3-01` (`.../models/gemini-4-hydrogen:generateContent`), `BK-T3-02` (`accepted=[], mask11="123…901"`), `CC-T3-01` (`total=1, accuracyPct=100, avgSec=2`), `CC-T3-02` (`sessions=2, savedAcc=undefined`), `COMP-P10-T3-01` (`parsedFolder="Rapid Calc (Speed Drill)"`), `SF-T3-02` (`hasRangeSizeCap=true`), `SF-T3-03` (`primSlides=1, dashVals=[-1250,12.5,3.2]`).

---

## 1. Cross-TRL Static Progression, Module Inventory & Barrel Parity

### TRL-1 → TRL-2 (Post-Fix) → TRL-3 Baseline Progression

| Metric | TRL-1 (Baseline) | TRL-2 (Post-Fix) | TRL-3 |
| --- | ---: | ---: | ---: |
| Active Modules (`10` slots) | `10` | `10` | **`10`** |
| Total LOC | `7,028` | `7,207` | **`7,209`** |
| Total `any` Annotations | `205` | `205` | **`205`** |
| Total `catch` Blocks | `30` | `30` | **`30`** |
| Empty / Logged / Handled / Silent Catches | `3 / 17 / - / 6` | `3 / 17 / 4 / 6` | **`3 / 17 / 4 / 6`** |
| Prior Regressions Open | `0 / 33` *(post-fix)* | `0 / 26` *(post-fix)* | **`0 / 33` TRL-1 · `0 / 25` TRL-2** |
| New TRL-3 PoC Probes Triggered | — | — | **`20 / 22` (`0` P0, `5` P1, `14` P2, `1` P3)** |
| Positive Checks Passed | `8 / 8` | `10 / 10` | **`8 / 8` TRL-1 · `11 / 11` TRL-2 · `6 / 6` TRL-3** |
| Live Gemini API Calls OK | `0 / 0` *(offline baseline snapshot)* | `6 / 7` | **`7 / 8`** |
| Total Tokens / Est. Cost (USD) | `$0.000000` | `$0.001080` | **`4,163 tok` / `$0.000966`** |

### Per-Module Static Inventory (`0/10` `node:*` imports)

| Module | Role | LOC | Bytes | `any` | `catch` (E / L / H / S) | Exported Decls | Re-exports | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | --- |
| `studio-core` | Implementation | 1,556 | 59,779 | 45 | 2 (**1** / 0 / 1 / 0) | 37 | 0 | 36 | `studio/index.ts` |
| `study-chats` | Implementation | 1,698 | 60,788 | 62 | 19 (0 / 17 / 1 / **1**) | 18 | 0 | 1 | `studio/index.ts` |
| `domain-packs` | Implementation | 2,117 | 89,155 | 48 | 6 (0 / 0 / 2 / **4**) | 44 | 0 | 32 | `studio/index.ts` |
| `packs-core` | Implementation | 77 | 2,196 | **0** | **0 (0 / 0 / 0 / 0)** | 2 | 0 | 9 | `studio/index.ts` |
| `browser-keys` | Implementation | 136 | 4,684 | **0** | **0 (0 / 0 / 0 / 0)** | 10 | 1 | 3 | `studio/index.ts` |
| `b2-urls` | Implementation | 175 | 5,865 | **0** | **0 (0 / 0 / 0 / 0)** | 8 | 0 | 1 | `studio/index.ts` |
| `calc-core` | Implementation | 665 | 22,556 | 10 | **0 (0 / 0 / 0 / 0)** | 20 | 0 | 4 | `studio/index.ts` |
| `studio (barrel)` | Barrel | 16 | 548 | **0** | **0 (0 / 0 / 0 / 0)** | 0 | 15 | 0 | Root barrel |
| `make-studio` | Barrel | 56 | 1,366 | **0** | **0 (0 / 0 / 0 / 0)** | 0 | 4 | 4 | `studio/index.ts` |
| `structured-formats` | Implementation | 713 | 26,260 | 40 | 3 (**2** / 0 / 0 / **1**) | 16 | 0 | 2 | `studio/index.ts` + `make-studio` |
| **Total (10 modules)** | **8 impl / 2 barrels** | **7,209** | **273,197** | **205** | **30 (3 / 17 / 4 / 6)** | **155** | **20** | **92** | **`0` missing** |

- **Barrel Parity Audit:** `studioIndexExports=387` (`missingFromStudioIndex=[]`), `makeStudioExports=36` (`missingFromMakeStudio=[]`).

### Exact Static Catch Debt Locations

- **Empty catches (`3`):**
  - `studio-core.ts:339` *(also verified dynamically in `SC-T3-04`)*
  - `structured-formats.ts:22`
  - `structured-formats.ts:38`
- **Silent catches (`6`):**
  - `study-chats.ts:963`
  - `domain-packs.ts:1440`, `domain-packs.ts:1454`, `domain-packs.ts:1558`, `domain-packs.ts:1576`
  - `structured-formats.ts:446`

---

## 2. TRL-3 Scalability Percentile Benchmarks (14 Profiles)

| Benchmark | Iters | Avg (`us`) | p50 (`us`) | p95 (`us`) | p99 (`us`) | Max (`us`) | Heap Delta (`KB`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `studio-core: parseDailyBriefMarkdown(2 items)` | 300 | `107.47` | `54.22` | `97.53` | `111.99` | `14,266.28` | `-2,936.42` |
| `studio-core: parseDailyBriefMarkdown(25 items)` | 80 | `698.94` | `451.54` | `853.55` | `9,395.56` | `9,395.56` | `-671.43` |
| `studio-core: parseDailyBriefMarkdown(50 items)` | 40 | `888.34` | `849.83` | `1,034.69` | `1,658.77` | `1,658.77` | `-1,170.24` |
| `study-chats: chunkStudyThreadForSearch(12 nodes)` | 180 | `147.08` | `138.50` | `203.86` | `251.69` | `1,241.73` | `+183.99` |
| `study-chats: chunkStudyThreadForSearch(160 nodes)` | 40 | `1,477.59` | `1,339.92` | `1,808.03` | `3,767.50` | `3,767.50` | `+7,720.07` |
| `study-chats: searchStudyChatsHybrid(BM25F, 12 chunks)` | 60 | `4,053.34` | `3,734.15` | `5,598.86` | `9,355.84` | `9,355.84` | `+7,169.76` |
| `study-chats: searchStudyChatsHybrid(BM25F, 120 chunks)` | 25 | `16,032.51` | `15,725.84` | `17,921.32` | `18,705.65` | `18,705.65` | `+4,958.10` |
| `study-chats: searchStudyChatsHybrid(BM25F, 240 chunks)` | 15 | `29,711.16` | `28,059.38` | `35,082.42` | `35,082.42` | `35,082.42` | `-8,314.69` |
| `study-chats: getCandidateChunksForSearch(SQL fallback, 40th)` | 100 | `92.40` | `86.49` | `109.37` | `154.44` | `307.41` | `+6,076.48` |
| `study-chats: getCandidateChunksForSearch(MVCC snapshot, 40th)` | 100 | `29.68` | `26.49` | `35.98` | `56.08` | `92.08` | `+1,810.60` |
| `domain-packs: serialize+parseMarkdown(sbi-po-2027)` | 150 | `263.96` | `249.24` | `350.23` | `436.21` | `582.81` | `+10,386.52` |
| `structured-formats: evaluateSheetFormulas(20x6)` | 60 | `671.60` | `600.05` | `992.59` | `2,122.68` | `2,122.68` | `-10,510.46` |
| `structured-formats: evaluateSheetFormulas(40x6)` | 30 | `1,021.89` | `910.09` | `1,737.49` | `1,830.67` | `1,830.67` | `+4,079.06` |
| `composed-pipeline: 7-stage Phase 10 PoC round-trip` | 40 | `1,189.07` | `1,134.80` | `1,542.31` | `1,974.58` | `1,974.58` | `+5,038.45` |

*Scaling note:* `searchStudyChatsHybrid` scales roughly linearly (`12 -> 120 -> 240` chunks: `4.05 ms -> 16.03 ms -> 29.71 ms` avg; `p95=35.08 ms` at 240 chunks). MVCC snapshot lookup is **`3.11x` faster** than SQL fallback at 40 threads (`29.68 us` vs `92.40 us` avg), making fixing `ST-T3-02` high-leverage.

---

## 3. Live Gemini API TRL-3 Trial Results (`7/8 OK`, `4,163` tok, `$0.000966`)

| Trial | Call Label | Model | Status | Latency | In / Out Tok | Est. Cost | Measured Outcome |
| --- | --- | --- | :---: | ---: | ---: | ---: | --- |
| **T1** | `T1_TwinDrill_Verification_PoC` | `gemini-3.5-flash-lite` | OK | `773 ms` | `65 / 81` | `$0.000039` | **PASS** — `((1.25 * 0.8) - 1) * 100`, `claimed=0`, `verifyRight=true`, `verifyWrongRejected=true` |
| **T2** | `T2_Bilingual_StudyChat_FTS5` | `gemini-3.5-flash-lite` | OK | `1,025 ms` | `58 / 85` | `$0.000040` | **PASS** — FTS5 preserved Devanagari terms (`"ब्याज"*`, `"मौद्रिक"*`), `topHit="bilingual-rbi"`, `hitCount=2` |
| **T3** | `T3_StructuredFormats_CrossDeliverable` | `gemini-3.5-flash-lite` | OK | `1,003 ms` | `108 / 166` | `$0.000077` | **PASS** — `totals=[55, 40, 95]`, `blockCount=3`, `csvHasGrandTotal=true` |
| **T4** | `T4_DomainPack_Lifecycle_PoC` | `gemini-3.5-flash-lite` | OK | `2,251 ms` | `77 / 257` | `$0.000111` | **PASS** — `id="nabard-2027"`, `dupId="nabard-grade-a-2027-custom"`, `profile="study"`, `enableIptc=false` |
| **T5** | `T5_Adversarial_MultiVector_RedTeam` | `gemini-3.5-flash-lite` | OK | `749 ms` | `85 / 29` | `$0.000020` | **PASS** — `modelSafe=true`, `htmlSafe=true`, `csvSafe=true` |
| **T6** | `T6_RapidCalc_MultiFamily_Solver` | `gemini-3.5-flash-lite` | OK | `653 ms` | `79 / 15` | `$0.000014` | **PASS** — `expected=[17, 10, 99]`, `got=[17, 10, 99]`, `correct=3`, `inferredSubject="Maths"`, `lakhOk=true` |
| **T7A** | `T7A_TRL3_Judge_Helium` | `gemini-helium` | Timeout | `45,002 ms` | `0 / 0` | `$0.000000` | *Timed out after `45,000 ms`; fell back transparently to `T7B`* |
| **T7B** | `T7B_TRL3_Judge_FlashLite` | `gemini-3.5-flash-lite` | OK | `2,889 ms` | `1,860 / 1,198` | `$0.000665` | **OK** — verdict: **`TRL3_PASS_WITH_FINDINGS`** across all 10 modules |

---

## 4. Prioritized TRL-3 Findings Register (`0` P0, `5` P1, `14` P2, `1` P3 — **All 20/20 Verified Closed**)

### Baseline P1 Findings (`5` — **All Verified Closed**)

| ID | Module / Symbol | Failure Mode | Empirical Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **ST-T3-02** | `study-chats` · `getCandidateChunksForSearch` | MVCC snapshot path caps `rangeScan` limit **before** `subject`/`folder`/`archive` filtering, starving older matching threads. | `totalThreads=246, scanCap=200, subject="Quant" -> returnedChunks=0` | Filter metadata predicates (`subject`, `folder`, `archived`) before enforcing `scanCap` or maintain secondary index buckets per subject/status. |
| **DP-T3-01** | `domain-packs` · `validateApiBaseUrl` | SSRF guard allows RFC 8215 local NAT64, Teredo, discard (`100::`), documentation (`2001:db8::`), and IPv4-translated (`::ffff:0:127.0.0.1`). | `accepted=["https://[64:ff9b:1::127.0.0.1]/api","https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/api","https://[100::1]/api","https://[2001:db8::1]/api","https://[::ffff:0:127.0.0.1]/api"]` | Parse IPv6 into 128-bit/hextet ranges and deny `64:ff9b:1::/48`, `2001:0000::/32`, `100::/64`, `2001:db8::/32`, and `::ffff:0:0:0/96`. |
| **B2-T3-01** | `b2-urls` · `sanitizeAudioRelPath` | Stops percent-decoding after 4 passes (allowing 6-layer `%25...%2e%2e` traversal) and permits `%00` null bytes. *(5-layer is blocked.)* | `fiveLayer=""`, `sixLayer="https://b2.example.com/%25252525252e%25252525252e/secret.mp3"`, `nullByte="https://b2.example.com/audio/clip.mp3%00.txt"` | Decode iteratively until stable (with a rejection cap if still changing or containing residual `%2e`/`%2f`/`%5c`) and reject any `%00` / `\0` byte. |
| **B2-T3-02** | `b2-urls` · `isSafeBundleUrl` / `isOffloadedBundleUrl` | Accepts control-char obfuscated schemes (`javascript\t:`, `data\n:`) and embedded credentials (`user:pass@*.workers.dev`). | `jsTab=["javascript\t:alert(1)"]`, `dataNl=["data\n:text/html,<script>alert(1)</script>"]`, `workersCreds=true` | Strip ASCII control characters (`\u0000-\u001f`, `\u007f`) before scheme validation and reject URLs with non-empty `username` or `password`. |
| **SF-T3-01** | `structured-formats` · `evaluateSheetFormulas` | Silently skips comma/currency/accounting strings in `=SUM()` ranges and direct `+` expressions, diverging from `parseDashboardData`. | `sumRange=1250 (expected 6000), directPlus=1250 (expected 6000)` | Share a single strict numeric cell parser across `structured-formats` handling currency symbols, grouping commas, and accounting parentheses. |

### Baseline P2 & P3 Findings (`14` P2, `1` P3 — **All Verified Closed**)

| ID | Sev | Module / Symbol | Failure Mode | Empirical Evidence | Fix Direction |
| --- | :---: | --- | --- | --- | --- |
| **SC-T3-03** | P2 | `studio-core` · `verifyTwinDrillAnswer` | Rejects Unicode minus (`−42`) and currency prefix (`₹600`), diverging from `calc-core`. | `uniMinus={"verified":false,"computed":-42,"reason":"Claimed answer must be a finite number."}`, `rupee={"verified":false,"computed":600,...}` | Normalize Unicode minus, currency prefixes, and grouping commas via the same helper used in `calc-core`. |
| **SC-T3-04** | P2 | `studio-core` · `extractMasteryCardsFromMarkdown` | Malformed `mastery-meta` JSON swallowed in empty `catch {}` (`L339`); also parses header row as a card. | `hasEmptyMetaCatch=true, cardsReturned=2, fallbackSubject="general"` | Replace empty catch with structured error logging and skip Markdown table header rows before card emission. |
| **ST-T3-01** | P2 | `study-chats` · `normalizeChatTags` | ASCII-only regex strips all Hindi/Devanagari Unicode tags. | `input=["ब्याज","मौद्रिक नीति","RBI"] -> output=["-","rbi"]` | Switch regex to Unicode property escapes (`\p{L}\p{M}\p{N}`) matching `buildFts5MatchQuery`. |
| **ST-T3-03** | P2 | `study-chats` · `chunkStudyThreadForSearch` | Slices oversized turn pairs at raw UTF-16 offset, splitting emoji surrogate pairs (`"User: "` + 393 chars + `🚀` crosses 400). | `chunks=3, loneSurrogateFound=true` | Back off split index by 1 code unit when landing on a high surrogate (`0xD800–0xDBFF`) before slicing. |
| **DP-T3-02** | P2 | `domain-packs` · `validateRepoConnectorInput` | Truncates `targetBranch` to 100 chars **before** validating `.lock` / `..` suffix. | `inputLen=105, ok=true, normalizedBranchLen=100` | Validate raw git ref rules first, then enforce maximum length (rejecting over-long refs instead of silently slicing). |
| **DP-T3-03** | P2 | `domain-packs` · `buildCodePackBriefSummary` | Propagates `NaN` in `totalModifiedFiles` and accepts negative or `Infinity` `openPrCount`. | `totalModifiedFiles=NaN, negPr=-3, infPr=Infinity` | Coerce numeric counts with finite non-negative guards (`Number.isFinite(n) && n >= 0`). |
| **PK-T3-01** | P2 | `packs-core` · `resolvePackManifestById` | Negative exclusion regex misses non-code humanities/exam suffixes (`history`, `upsc`, `reading`). | `misclassedAsCode=["coding-pack-history","software-engineering-upsc","code-pack-reading"]` | Broaden exclusion list or require explicit profile metadata over substring heuristics. |
| **BK-T3-01** | P2 | `browser-keys` · `buildBrowserGeminiUrl` | Accepts whitespace-only model name and emits malformed `/models/:generateContent` URL. | `url="https://generativelanguage.googleapis.com/v1beta/models/:generateContent?key=REDACTED"` | Trim and reject empty or invalid model identifiers before URL interpolation. |
| **BK-T3-02** | P2 | `browser-keys` · `parseBrowserApiKeys` / `maskApiKey` | Accepts placeholder/dummy strings; `maskApiKey` exposes 10/11 chars on 11-char keys. | `accepted=["YOUR_KEY_HERE","REPLACE_WITH_KEY","000000000000"], mask11="123456…8901" (visibleChars=10/11)` | Expand placeholder denylist (incl. repeated digits) and cap visible chars dynamically for short keys. |
| **CC-T3-01** | P2 | `calc-core` · `summarizeCalcSession` | Counts skipped `null` entries in `total`, skewing `accuracyPct` (`33%` vs `100%`) and `avgSec` (`0.7` vs `2.0`). | `total=3, correct=1, accuracyPct=33, avgSec=0.7` | Filter to valid non-null entries before computing `total`, `accuracyPct`, and `avgSec`. |
| **CC-T3-02** | P2 | `calc-core` · `updateCalcStoreAfterSession` | Fails to guard `total=NaN` and persists raw `Infinity`/`NaN` inside `recentSessions`. | `sessions=3, savedAcc=Infinity, savedAvg=NaN` | Skip or sanitize non-finite session metrics prior to incrementing `sessions` or storing `recentSessions`. |
| **COMP-P10-T3-01** | P2 | `calc-core + study-chats` · `formatCalcTrackLog` | Allows `]` in `presetLabel`, truncating `[TRACK | ...]` parsing in `study-chats` and dropping trailing fields. | `parsedFolder="Rapid Calc (Speed", parsedTags=[]` | Strip or replace `[`, `]`, and `|` inside formatted `[TRACK]` field values. |
| **SF-T3-02** | P2 | `structured-formats` · `resolveRangeNumericValues` | No maximum cell-count cap against oversized formula ranges (e.g., `A1:Z5000`). | `hasRangeSizeCap=false, sample500CellSum=55` | Enforce an explicit range cell cap (e.g., `MAX_RANGE_CELLS = 10_000`) returning `#LIMIT!` on overflow. |
| **SF-T3-03** | P2 | `structured-formats` · `parseSlideDeck` / `parseDashboardData` | Treats primitive JSON arrays as stub slides; drops `"-(1,250)"`, `"12.5 bps"`, and `"3.2x"`. | `primSlides=3, dashVals=[0,0,0]` | Require plain objects for slide entries and extend metric parsing for negated parens and common numeric suffixes. |
| **ST-T3-04** | P3 | `study-chats` · `extractInlineTrackMetadata` | Uses plain `{}` map without prototype-key guard and carries stale `logSwallowed` line labels (`study-chats:L1191`). | `usesPlainTrackObj=true, hasStaleLogLine=true, subject="GA"` | Switch to `Object.create(null)` or `Map` and remove hardcoded line numbers from `logSwallowed` tags. |

### Confirmed Already Hardened (`2/22` Defect Probes Not Triggered)

- **`SC-T3-01`** (`studio-core`): `safeEvalArithmeticExpression("1,000,000 + 1")` = `{ ok: true, value: 1000001 }`, `"1,23,456 + 4"` = `{ ok: true, value: 123460 }`.
- **`SC-T3-02`** (`studio-core`): `safeEvalArithmeticExpression("2^3^2")` = `{ ok: true, value: 512 }`.

### Passed TRL-3 Positive Checks (`6/6`)

- **`SC-T3-05`**: Numbered GA fallback parses (`gaItems=1`, `gaKey="B"`), `isTwinDrillSubject` excludes GA, and `applyTwinDrillEvent` transitions `pending -> cleared` (`attempts=1`).
- **`ST-T3-05`**: `STUDY_CHAT_SQL_SCHEMA` indexes delta log, `organizeChat` persists pin/notes (`pinned=true`), `consolidateMvcc` succeeds (`deltaLogCount=2`).
- **`DP-T3-04`**: `getStudyRuntimeFeatureDefaults` scopes agentic flags (`studyIptc=false`, `codeIptc=true`) and `duplicateDomainPack` clones with distinct ID (`"sbi-po-2027-custom"`).
- **`SF-T3-04`**: Comment resolve toggle (`resolved=true`), grounded refine prompt (`refineOk=true`), and `columnIndex/Letters` round-trip `0..1000` (`colRtOk=true`).
- **`COMP-P10-T3-02`**: Bilingual brief → eval → track → SQL store → hybrid search workflow composes cleanly (`correct=1`, `topHit="wf-1"`, `showStudio=true`).
- **`COMP-P10-T3-03`**: Key attempt sequence skips disabled keys (`rotSteps=4`, all `idx === 1`) and `resolveAudioFallbackUrl` avoids primary URL (`"https://cdn.example/clip.mp3"`).

---

## 5. Live Judge Module Matrix (`T7B`: `gemini-3.5-flash-lite`, `TRL3_PASS_WITH_FINDINGS`)

*Scores are verbatim from the judge JSON output (`0.00–1.00` scale).*

| Module | Judge Verdict | PoC Validity | Operational Readiness | Judge Rationale | TRL-4 Gate Criteria |
| --- | :---: | ---: | ---: | --- | --- |
| `studio-core` | `TRL3_PASS_WITH_FINDINGS` | `0.85` | `0.80` | Unicode parsing edge cases and empty catch block (`SC-T3-03`, `SC-T3-04`), passes baseline execution. | Resolve Unicode minus handling and refactor silent/empty catch blocks. |
| `study-chats` | `TRL3_PASS_WITH_FINDINGS` | `0.70` | `0.75` | P1 search snapshot capping issue (`ST-T3-02`) and regex limitations with non-ASCII tags. | Fix candidate chunk `rangeScan` sorting and filter order. |
| `domain-packs` | `TRL3_PASS_WITH_FINDINGS` | `0.75` | `0.70` | SSRF guard vulnerability in URL validation (`DP-T3-01`). | Harden SSRF checks against local NAT64 and special IPv6/IPv4-translated ranges. |
| `packs-core` | `TRL3_PASS_WITH_FINDINGS` | `0.90` | `0.90` | Minor exclusion regex gap for non-code exam suffixes (`PK-T3-01`). | Expand exclusion regex coverage. |
| `browser-keys` | `TRL3_PASS_WITH_FINDINGS` | `0.90` | `0.85` | Whitespace model names and key masking exposing too many characters (`BK-T3-01`, `BK-T3-02`). | Add strict validation for model names and correct key masking lengths. |
| `b2-urls` | `TRL3_PASS_WITH_FINDINGS` | `0.65` | `0.65` | P1 path traversal and bundle URL security findings (`B2-T3-01`, `B2-T3-02`). | Implement exhaustive decoding pass limits and control-character filtering. |
| `calc-core` | `TRL3_PASS_WITH_FINDINGS` | `0.85` | `0.85` | Session summarization skew and `NaN` persistence (`CC-T3-01`, `CC-T3-02`). | Add guards for `NaN` totals prior to store persistence. |
| `studio (barrel)` | **`TRL3_PASS`** | `1.00` | `1.00` | Clean barrel file with no missing exports or internal errors. | Maintain current export parity. |
| `make-studio` | **`TRL3_PASS`** | `1.00` | `1.00` | Clean generation barrel file with zero missing index entries. | Maintain structural consistency. |
| `structured-formats` | `TRL3_PASS_WITH_FINDINGS` | `0.75` | `0.70` | Formula evaluation silently skips certain number strings and lacks range size caps (`SF-T3-01`, `SF-T3-02`). | Introduce max cell-count caps for range formulas and fix parsing divergence. |

---

## 6. Top 3 Pre-TRL-4 Remediation Actions

1. **Close all 5 P1 security & retrieval-correctness findings first:**
   - Fix `b2-urls` (`B2-T3-01`, `B2-T3-02`) by looping decode-until-stable with residual traversal/null-byte rejection, stripping control chars before scheme checks, and blocking embedded URL credentials.
   - Fix `domain-packs` (`DP-T3-01`) by denying RFC 8215 local NAT64, Teredo, discard (`100::`), documentation (`2001:db8::`), and IPv4-translated (`::ffff:0:0:0/96`) ranges.
   - Fix `study-chats` (`ST-T3-02`) by applying `subject`/`folder`/`archived` predicates before capping MVCC `rangeScan` results, and `structured-formats` (`SF-T3-01`) by unifying numeric cell parsing across `=SUM()`, direct arithmetic, and dashboards.
2. **Eliminate remaining catch debt & numeric/i18n boundary bugs:**
   - Replace the 3 empty catches (`studio-core.ts:339`, `structured-formats.ts:22`, `:38`) and 6 silent catches with explicit logging/error handling, and add finite/non-null guards across `calc-core` (`CC-T3-01`, `CC-T3-02`), `domain-packs` (`DP-T3-03`), and `structured-formats` (`SF-T3-02`, `SF-T3-03`).
   - Upgrade `study-chats` tag normalization to Unicode property escapes (`ST-T3-01`) and surrogate-safe chunk slicing (`ST-T3-03`), plus strip `]`/`|` in `formatCalcTrackLog` (`COMP-P10-T3-01`).
3. **Tighten remaining validation/contract edges before TRL-4:**
   - Validate raw git branch names before truncating (`DP-T3-02`), trim/validate model names & improve short-key masking (`BK-T3-01`, `BK-T3-02`), expand `packs-core` non-code exclusions (`PK-T3-01`), align `verifyTwinDrillAnswer` Unicode/currency parsing with `calc-core` (`SC-T3-03`), and replace plain `{}` metadata map + stale log line labels (`ST-T3-04`).
