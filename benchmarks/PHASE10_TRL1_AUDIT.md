# Phase 10 TRL-1 Evaluation Report — Studio Core, Study Chats & Domain Packs

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported*
- **Evaluation Suite:** `scripts/audit-phase10-trl1.ts` (live report: `benchmarks/phase10-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** `3/4` passing (`src/research/studio/studio.test.ts` — **1 pre-existing failure** at line `178`, `AssertionError: false !== true`, in Test 3 *Studio domain: Project context packing, artifacts, sandbox CSP/bridge, and LibOS memory provenance*, calling `resolveQuarantinedMemoryEntry` with `action: 'dismiss'`; left untouched because this audit is report-only).
- **Live Gemini API Run:** **6/7 calls succeeded** (`5,008` total tokens, est. **`$0.001127`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `35,000 ms` on Trial 6's structured 10-module JSON evaluation (`35,002 ms`), so Trial 6 re-ran transparently on `gemini-3.5-flash-lite` (`5,615 ms`, `2,402` input / `1,060` output tokens, `$0.000664`).
- **TRL-1 Probes:** **30/33 defect probes triggered** (**`0` P0**, **`6` P1**, **`23` P2**, **`1` P3**); **8/8 positive principle checks passed** (`SC-08`, `ST-06`, `DP-07`, `BK-03`, `B2-03`, `CC-03`, `MS-01`, `SF-07`).
- **Overall TRL-1 Verdict:** **`TRL1_NEEDS_HARDENING`** — all five functional live Gemini trials (daily brief & twin drill, study-chat classification & BM25F retrieval, domain-pack JSON/Markdown codec round-trip, rapid calc solver, and structured sheet/slides parsing) passed end-to-end, but **6 P1 defects** (`SC-02`, `DP-01`, `BK-01`, `B2-01`, `SF-01`, `SF-02`) plus `201` `any` annotations and `6` empty / `3` silent catches require remediation before TRL-2.
- **Audit Mode:** **Report-only** — zero production files in `src/research/studio/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 10 footprint: **6,730 LOC**, **255,922 B**, **201 `any`** (`5/10` modules carry `any` debt; `packs-core`, `browser-keys`, `b2-urls`, `studio (barrel)`, and `make-studio` are at `0 any`), **30 `catch` blocks** (**`6` empty / `17` logged / `4` handled / `3` silent**), **0 `node:*` imports**, and **91 runtime inbound references**. Barrel audit shows `src/research/studio/index.ts` has **`386` exports** (`1` missing: `packs-core.resolvePackManifestById`) and `src/research/studio/make-studio.ts` has **`36` exports** (`0` missing from `structured-formats.ts`).

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `studio-core` | Implementation | 1,510 | 57,919 | 45 | 37 | 2 (1 / 0 / 1 / 0) | 36 | Complete (`index.ts`) |
| `study-chats` | Implementation | 1,612 | 58,076 | 60 | 18 | 19 (0 / 17 / 1 / 1) | 1 | Complete (`index.ts`) |
| `domain-packs` | Implementation | 1,973 | 84,313 | 45 | 44 | 6 (3 / 0 / 2 / 1) | 32 | Complete (`index.ts`) |
| `packs-core` | Implementation | 64 | 1,684 | **0** | 2 | **0 (0 / 0 / 0 / 0)** | 8 | **Missing** (`index.ts`) |
| `browser-keys` | Implementation | 116 | 3,779 | **0** | 10 (`+1` re-exp) | **0 (0 / 0 / 0 / 0)** | 3 | Complete (`index.ts`) |
| `b2-urls` | Implementation | 110 | 3,342 | **0** | 8 | **0 (0 / 0 / 0 / 0)** | 1 | Complete (`index.ts`) |
| `calc-core` | Implementation | 612 | 20,400 | 10 | 20 | **0 (0 / 0 / 0 / 0)** | 4 | Complete (`index.ts`) |
| `studio (barrel)` | Barrel (`14` re-exports) | 15 | 515 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 0 | Self (`index.ts`) |
| `make-studio` | Barrel (`4` re-exports) | 56 | 1,366 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 4 | Complete (`index.ts`) |
| `structured-formats` | Implementation | 662 | 24,528 | 41 | 16 | 3 (2 / 0 / 0 / 1) | 2 | Complete (`make-studio` + `index.ts`) |
| **Total (10 modules)** | **8 impl / 2 barrels** | **6,730** | **255,922** | **201** | **155** | **30 (6 / 17 / 4 / 3)** | **91** | **Partial (`1` missing)** |

*Missing from `src/research/studio/index.ts` (`SI-01`):* `packs-core.resolvePackManifestById`.
*`make-studio.ts` parity (`MS-01`):* `0` missing runtime exports from `structured-formats.ts`.

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `make-studio` | Barrel only (`36` exports) | **`TRL1_PASS`** | `9 / 3` | Clean barrel; 100% parity with `structured-formats.ts` (`MS-01`) |
| `studio-core` | `56.87 us` brief (2), `8.18 us` richText, `3.12 us` SM-2, `15.43 us` eval, `15.34 us` quiz (2) | **`TRL1_NEEDS_HARDENING`** | `6 / 8` | Live Trial 1 passed; **P1 (`SC-02`)** explanation regex overrides `correctKey` |
| `study-chats` | `172.86 us` chunk (12), `846.97 us` hash (12), `10.48 us` FTS5, `5.74 us` vec (256D), `4,510 us` BM25F (12) | **`TRL1_NEEDS_HARDENING`** | `7 / 9` | Live Trial 2 passed; `5` P2 defects (`ST-01`–`ST-05`) |
| `domain-packs` | `51.35 us` normalize, `186.55 us` MD RT, `123.88 us` JSON, `2.42 us` URL guard | **`TRL1_NEEDS_HARDENING`** | `5 / 7` | Live Trial 3 passed; **P1 (`DP-01`)** SSRF bypasses in `validateApiBaseUrl` |
| `packs-core` | `0.18 us` `resolvePackManifestById` | **`TRL1_NEEDS_HARDENING`** | `8 / 3` | P2 mutable singleton (`PK-01`) & taxonomy divergence (`PK-02`) |
| `browser-keys` | `2.34 us` parse (3 keys), `5.95 us` attempt seq (2 keys) | **`TRL1_NEEDS_HARDENING`** | `6 / 4` | **P1 (`BK-01`)** unencoded `method` interpolation & empty `apiKey` |
| `b2-urls` | `1.82 us` `buildPackFetchUrls` | **`TRL1_NEEDS_HARDENING`** | `5 / 4` | **P1 (`B2-01`)** missing URL scheme allowlist & query spoofing |
| `calc-core` | `13.18 us` chain (12), `1.59 us` DI %, `0.88 us` powers, `8.57 us` summarize (15Q) | **`TRL1_NEEDS_HARDENING`** | `7 / 6` | Live Trial 4 passed; `2` P2 boundary/NaN issues (`CC-01`–`CC-02`) |
| `studio (barrel)` | Barrel only (`386` exports) | **`TRL1_NEEDS_HARDENING`** | `7 / 2` | P2 export omission (`SI-01`: `packs-core.resolvePackManifestById`) |
| `structured-formats` | `80.69 us` formulas (3x5), `65.24 us` CSV (3x5), `15.91 us` slides (2), `2.41 us` dashboard | **`TRL1_NEEDS_HARDENING`** | `4 / 9` | Live Trial 5 passed; **2 P1s (`SF-01`, `SF-02`)** CSV injection & error-to-`0` |

*Raw judge scale note:* Trial 6's `gemini-3.5-flash-lite` fallback judge scored on a `1–10` scale (reported verbatim above).

---

## 3. Live Gemini API TRL-1 Trial Results (`6/7 OK`, `$0.001127` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1: Daily Brief & Twin Drill** | 1-item brief parse, quiz eval & twin drill verification | `gemini-3.5-flash-lite` | `8,686 ms` | `188 / 240` | `$0.000115` | **Pass** (`date=2026-12-27`, `4` opts, `key="B"`, `trigger=true`, `distractorBug=true`, `acc=100%`, `twin=12.5`) |
| **2: Study Chat Classify & BM25F** | RBI Repo/SDF generation, org inference, FTS5 & BM25F hit | `gemini-3.5-flash-lite` | `1,864 ms` | `53 / 114` | `$0.000051` | **Pass** (`GA / Monetary Policy`, tags `["recall","high-conf"]`, top hit `live-ga-1`, score `0.0625`) |
| **3: Domain Pack Codec Round-Trip** | `upsc-prelims-2027` JSON parse, MD round-trip & manifest | `gemini-3.5-flash-lite` | `2,655 ms` | `78 / 338` | `$0.000143` | **Pass** (`jsonOk=true`, `mdRoundTripOk=true`, `2` slots, `147` days, `profile="study"`, `dupId="upsc-prelims-2027-custom"`) |
| **4: Rapid Calc Live Solver** | 3 generated drills solved & logged to calc store | `gemini-3.5-flash-lite` | `3,364 ms` | `80 / 33` | `$0.000021` | **Pass** (`3/3` exact: `35`, `15`, `240`; `accuracyPct=100`, `storeSessions=1`) |
| **5: Structured Formats Sheet & Slides** | Sheet formula eval, CSV export, slide deck & comment add | `gemini-3.5-flash-lite` | `12,049 ms` | `118 / 304` | `$0.000133` | **Pass** (`rowTotals=[65,45,110]`, `avgRow=["Average",25,30,110]`, `2` slides, `3` blocks, `1` comment) |
| **6A: TRL-1 Principle Judge (Primary)** | Full telemetry JSON | `gemini-helium` | `35,002 ms` | — | `$0.000000` | Timed out at `35,000 ms` limit |
| **6B: TRL-1 Principle Judge (Fallback)** | Full telemetry JSON | `gemini-3.5-flash-lite` | `5,615 ms` | `2,402 / 1,060` | `$0.000664` | Completed structured 10-module TRL-1 verdict |

---

## 4. Prioritized Findings Register (`30 / 33` Defect Probes Triggered)

### P1 — High Severity (`6`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **SC-02** | `studio-core` / `parseDailyBriefMarkdown` | `overrideM` matches any `"Option (A)"` mention in explanation text and corrupts `correctKey` | `expectedKey="B", parsedKey="A" (headingAnswer="(B)")` | Anchor answer-override matching strictly to explicit answer headers (e.g. `^Correct Answer:\s*\(?([A-E])\)?`) rather than scanning prose |
| **DP-01** | `domain-packs` / `validateApiBaseUrl` | SSRF guard allows IPv4-mapped IPv6 loopback/metadata, `::`, CGNAT `100.64.0.0/10`, and URL credentials | `acceptedUrls=["https://[::ffff:7f00:1]/api","https://[::ffff:a9fe:a9fe]/latest","https://[::]/api","https://100.64.0.1/api","https://user:pass@api.github.com"]` | Reject `url.username`/`url.password`, normalize IPv4-mapped IPv6 addresses before range checks, and block `::`, `100.64.0.0/10`, and loopback/metadata CIDRs |
| **BK-01** | `browser-keys` / `buildBrowserGeminiUrl` | Interpolates unencoded `method` directly into URL path/query and permits empty `apiKey` | `injectedUrl="https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?evil=1&redirect=x#?key=AIzaTest123456789", emptyKeyEndsWithQuery=true` | Allowlist or `encodeURIComponent` `method` (reject `?`, `#`, `/`, `&`) and throw/fail cleanly on blank `apiKey` |
| **B2-01** | `b2-urls` / `isOffloadedBundleUrl`, `buildPackFetchUrls` | Lack URL scheme allowlist (accept `javascript:` URLs and query-string `/_ai_bundles/cold/` spoofing) | `jsOffloaded=true, jsPackUrls=["javascript:alert(1)"], querySpoof=true` | Parse with `new URL()`, allow only `https:`/`http:` (or relative `/`), and match `/_ai_bundles/cold/` strictly against `pathname` |
| **SF-01** | `structured-formats` / `sheetToCsv` | Exports unescaped CSV formula-injection payloads (`=`, `+`, `-`, `@` prefixes) in headers and cells | `csv="=CMD\|' /C calc'!A0,Safe\n\"+HYPERLINK(\"\"https://evil.test\"\")\",@SUM(1+1)"` | Prefix cells/headers starting with `[=+\-@\t\r]` with a leading single quote (`'`) in `csvEscapeCell` |
| **SF-02** | `structured-formats` / `evaluateSheetFormulas` | Silently coerces `#DIV/0!` and `#CYCLE!` errors to `0` inside cell refs, `SUM`, and arithmetic (defeating cycle detection) | `A2="#DIV/0!", SUM(A2:A2)=0, A2+10=10, selfCycle(=D2)=0, indirectCycle(=B3)=0` | Propagate spreadsheet error tokens (`#DIV/0!`, `#CYCLE!`, `#ERR!`) through recursive `evalCell`, ranges, and binary ops instead of calling `toNumberOrZero` |

### P2 — Medium Severity (`23`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **SC-01** | `studio-core` / `formatStudyRichText` | Sentinel `\u0000CODE0\u0000` collides with raw input and duplicates `<code>` HTML slots | `codeTagCount=2` for single backtick span | Strip or nonce-prefix sentinel tokens before placeholder substitution |
| **SC-03** | `studio-core` / `scheduleCardSM2` | Propagates `NaN` easeFactor/intervalDays and promotes unknown rating (`"skip"`) as a passing review | `rating="skip",ease=NaN -> reps=3, intervalDays=1, easeFactor=2.5, lastRating="skip"` | Validate finite inputs and explicitly allowlist SM-2 ratings (`again`/`hard`/`good`/`easy`) |
| **ST-01** | `study-chats` / `upsertThreads` | Cannot clear existing tags via `org.tags=[]` because `hasExplicitOrg` ignores empty arrays | `tagsAfterExplicitEmpty=["alpha","beta"]` | Distinguish `org.tags !== undefined` (explicit clear) from omitted `tags` |
| **ST-02** | `study-chats` / `encodeFloat32VecBlob`, `decodeFloat32VecBlob` | Preserves `Infinity` and raw `Float32Array` `NaN` values | `arrayDecode=[1,Infinity,0], f32Decode=[NaN,Infinity]` | Reject or sanitize non-finite elements on both encode and decode paths |
| **ST-03** | `study-chats` / `buildFts5MatchQuery` | Strips non-ASCII Unicode letters, returning empty match expression | `unicodeQuery="ब्याज दर मौद्रिक नीति" -> fts=""` | Use Unicode property regex (`/\p{L}\p{N}/gu`) so Indic/non-ASCII scripts remain searchable |
| **ST-04** | `study-chats` / `getCandidateChunksForSearch` | Applies `LIMIT fallbackLimit` globally BEFORE subject/archive filtering (starves older matching threads) | `subject="Quant", totalNoise=25, fallbackLimit=20 -> returnedChunks=0` | Push subject/archive predicates into the SQL `WHERE` clause before `LIMIT` |
| **ST-05** | `study-chats` / `searchStudyChatsHybrid` | Empty-query sort uses string `localeCompare` for `updatedAt` (wrong across timezone offsets) | `firstHit="t-older"` (`04:30Z` beat `08:00Z`) | Parse with `Date.parse()` and compare numeric epoch milliseconds |
| **DP-02** | `domain-packs` / `validateDomainPackCandidate` | Accepts impossible calendar date `2027-02-30` due to V8 `Date.parse` rollover | `ok=true, parsedTarget="2027-02-30"` | Round-trip `year/month/day` against UTC `Date` components to reject rollovers |
| **DP-03** | `domain-packs` / `mergeDomainPacksRegistry` | Does not deduplicate custom packs sharing the same ID | `entriesWithId("my-custom")=2` | Deduplicate custom packs by normalized `id` (last-write or explicit conflict error) |
| **DP-04** | `domain-packs` / `parseDomainPackFromMarkdown` | Silently swallows malformed YAML array & Routine Templates JSON in empty `catch {}` blocks | `ok=true, routineTemplates=0, keywords=[]` | Surface structured parse warnings/errors instead of empty `catch {}` blocks |
| **DP-05** | `domain-packs` / `parseDomainPackFromJson` | Ignores mismatched schema identifier (`"unrelated-app/v99"`) | `ok=true, id="foreign-pack"` | Reject explicit unknown `schema` values before accepting pack payload |
| **DP-06** | `domain-packs` / `isCodeDomainPack` | Substring-matches `"medical-coding-2027"` as a Code pack (disabling Study Studio & Audio Coach) | `isCode("medical-coding-2027")=true, isCode("software-qa-study")=true` | Match pack profile via explicit `profile`/`kind` field or strict token allowlist |
| **PK-01** | `packs-core` / `resolvePackManifestById` | Returns mutable global `STUDY_MANIFEST` singleton on `""` (caller mutation poisons future calls) | `singletonMutated=true` | Deep-freeze singletons or return a shallow/deep clone per call |
| **PK-02** | `packs-core` / taxonomy | Diverges from `domain-packs` on `"swe"` classification and nav labels (`"Repos"`/`"History"` vs `"Docs"`/`"Risk Log"`) | `swe: packs-core="study" vs domain-packs=true; navPacksLabel: "Repos" vs "Docs"` | Unify code-pack classification and navigation labels behind one shared source |
| **BK-02** | `browser-keys` / `parseBrowserApiKeys`, `maskApiKey` | Accepts placeholder/non-Gemini tokens and masks expose `5/6` chars of short keys | `acceptedBadKeys=["TODO","sk-openai-fake","undefined"], mask("123456")="123…56", wsHasKeyParam=true` | Filter placeholder strings, validate key format/length, and mask all but last 2 chars (or fully mask) for short keys |
| **B2-02** | `b2-urls` / `resolveAudioTrackUrl`, `resolveAudioFallbackUrl` | Allow path traversal in `rel_path` and unvalidated `b2_url` schemes | `traversalAudio="https://b2.example.com/../../private/secret.mp3", fallback="javascript:alert(1)"` | Normalize/reject `..` segments in `rel_path` and require `https:`/`http:` (or safe relative) schemes |
| **CC-01** | `calc-core` / `clampCalcSettings`, chain gen | Replaces explicit `0` with defaults (via `\|\|`) and division-only chains emit trivial `"÷ 1"` steps on primes | `clamped(0)->nums=12,digits=2,qs=15; trivialDiv1Steps=2 in "3 ÷ 3 ÷ 1 ÷ 1"` | Use nullish coalescing (`??`) before clamping and guard divisor selection on prime values |
| **CC-02** | `calc-core` / `evaluateCalcAnswer`, `summarizeCalcSession`, `normalizeCalcStore` | Rejects `"+42"`/`"1,200"` and propagates `NaN` on non-numeric strings | `eval("+42").valid=false, eval("1,200").valid=false, totalSec=NaN, sessions=NaN` | Accept optional leading `+` and thousands commas; coerce non-finite numeric fields safely |
| **SI-01** | `studio (barrel)` / `index.ts` | Omits `packs-core.ts` exports from the studio barrel | `missingCount=1: [{"module":"packs-core","symbol":"resolvePackManifestById"}]` | Re-export `packs-core.ts` from `src/research/studio/index.ts` |
| **SF-03** | `structured-formats` / `parseSheetData` | Silently fabricates placeholder rows (`Metric A: 100/125`, `Metric B: 80/95`) for non-tabular input | `rows=[["Metric A",100,125,"=SUM(B2:C2)"],["Metric B",80,95,"=SUM(B3:C3)"],...]` | Return an empty sheet or explicit parse error instead of inventing sample data |
| **SF-04** | `structured-formats` / `parseDashboardData` | Coerces formatted numeric strings (`"$1,250"`, `"42%"`) to `0` in chart values | `values=["$1,250","42%"] -> [0,0]` | Strip currency symbols, commas, and trailing `%` before numeric parsing |
| **SF-05** | `structured-formats` / `addDeliverableComment` | Can generate colliding comment IDs after delete+add within same millisecond (`length+1` suffix) | `c2.id="cmt_my6m9quo_2", c3.id="cmt_my6m9quo_2", countAfterAdd=2` | Use `crypto.randomUUID()` or a monotonic counter instead of `comments.length + 1` |
| **SF-06** | `structured-formats` / `extractJsonObjectOrArray` | Ignores top-level JSON arrays embedded in prose (fallback only scans `{ ... }`) | `proseArrayTitle="Slide 1"` | Scan for balanced top-level `[ ... ]` arrays in addition to `{ ... }` objects |

### P3 — Low Severity (`1`)

| ID | Module / Symbol | Failure Mode | Evidence |
| --- | --- | --- | --- |
| **SC-07** | `studio-core` / `inferSubjectFromText` | Misclassifies banking GA prompts containing `"ratio"`/`"profit"` as `"maths"` | `input="RBI Capital Adequacy Ratio CRAR..." -> "maths"` |

*Non-triggered defect probes (3):* `SC-04` (`eval("2^3^2")={"ok":true,"value":512}` — right-associative; malformed commas rejected), `SC-05` (`evaluateQuizAttempt` returned `totalSec=0, avgSec=0` on `NaN`), `SC-06` (`addDaysIso` did not throw on `NaN`).

*Positive principle checks passed (**8/8**):* `SC-08` (`escapeHtml` neutralizes XSS, `safeEvalArithmeticExpression` blocks identifiers, SM-2 clamps `easeFactor >= 1.3`), `ST-06` (`buildFts5MatchQuery` strips quotes/SQL punctuation, valid Float32 vec round-trips, MVCC snapshot opens cleanly), `DP-07` (`serializePublicConnectorBinding` masks tokens as `ghp_••••7890`, `validateRepoConnectorInput` blocks traversal/flags, MD round-trip preserves built-in pack), `BK-03` (`extractNonThoughtText` strips thought parts and skips nulls), `B2-03` (`isLocalHostname` matches loopback & rejects spoofs), `CC-03` (`generateChainQuestion` preserves non-negative invariant across 50 seeded trials; note `seed 0` aliases `seed 1`), `MS-01` (`make-studio.ts` re-exports 100% of `structured-formats.ts` runtime symbols), `SF-07` (`evaluateSheetFormulas` computes `SUM=30`, `AVG=15`, `ROUND=1.23`, and `col27="AB"`).

---

## 5. Top Three Pre-TRL-2 Actions

1. **Fix the 6 P1 security & correctness blockers:** tighten `validateApiBaseUrl` SSRF checks (`DP-01`), encode/allowlist `method` and reject blank keys in `buildBrowserGeminiUrl` (`BK-01`), enforce URL scheme allowlists and path-traversal guards in `b2-urls` (`B2-01`, `B2-02`), neutralize CSV formula prefixes in `sheetToCsv` (`SF-01`), propagate `#DIV/0!`/`#CYCLE!` errors instead of coercing to `0` in `evaluateSheetFormulas` (`SF-02`), and anchor `parseDailyBriefMarkdown`'s answer override regex (`SC-02`).
2. **Resolve the pre-existing `studio.test.ts` failure & barrel/taxonomy drift:** reconcile `studio.test.ts:178` (`action: 'dismiss'` on `resolveQuarantinedMemoryEntry`), re-export `packs-core.resolvePackManifestById` from `src/research/studio/index.ts` (`SI-01`), clone/freeze `STUDY_MANIFEST` (`PK-01`), and unify `packs-core` vs `domain-packs` code-pack classification (`PK-02`, `DP-06`).
3. **Eliminate silent failures, P2 edge cases & static debt before TRL-2:** push subject/archive filters ahead of `LIMIT` and support Unicode in `study-chats` (`ST-03`, `ST-04`), fix date rollover/dedup/empty catches in `domain-packs` (`DP-02`–`DP-05`), remove fabricated placeholder rows and UUID-key comments in `structured-formats` (`SF-03`–`SF-06`), tighten `calc-core` `??`/`NaN` handling (`CC-01`, `CC-02`), and burn down `201` `any` annotations plus `6` empty / `3` silent catches.
