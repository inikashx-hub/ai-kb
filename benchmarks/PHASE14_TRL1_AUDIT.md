# Phase 14 TRL-1 Evaluation Report — MCP Study Security, Schema & UI Store

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported*
- **Evaluation Suite:** `scripts/audit-phase14-trl1.ts` (live report: `benchmarks/phase14-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** **`30/30` passing** (`2,329.23 ms`) across 6 TypeScript test suites (`mcp-study-security.test.ts`, `mcp-study-schema.test.ts`, `mcp-study-ui-runtime-js.test.ts`, `mcp-study-ui-bridge.test.ts`, `mcp-study-provenance.test.ts`, `mcp-study-views.test.ts`).
- **Live Gemini API Run:** **5/6 calls succeeded** (`3,601` total tokens, est. **`$0.000879`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `35,000 ms` on Trial 5 (`35,001 ms`), so Trial 5 re-ran transparently on `gemini-3.5-flash-lite` (`2,181 ms`, `1,436` input / `858` output tokens, `$0.000487`).
- **TRL-1 Probes:** **24/24 defect probes triggered** (**`1` P0**, **`8` P1**, **`10` P2**, **`5` P3**); **9/10 positive principle checks passed** in the captured JSON report (`P14-SCH-POS` printed `goodPatchOk=true immutableBlocked=true badRollbackOk=false syncProvChunk=quant-pct-01 views=5` and only returned `false` due to the script checking `Array.isArray(ptr)` instead of `ptr.ok && ptr.segments.length === 1`; corrected in `scripts/audit-phase14-trl1.ts` after the live run).
- **Overall TRL-1 Verdict:** **`FAIL`** (driven by **`1` P0** static HTML scanner bypass in `mcp-study-security`, **`8` P1** bugs across security/schema/store/runtime-js/minify, and **`2` empty / `5` silent catches** across the 10-module cluster). All four functional live Gemini trials (`Trials 1–4`) returned `ok: true` end-to-end.
- **Audit Mode:** **Report-only** — zero production files in `src/research/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 14 footprint: **11,005 LOC**, **435,081 B**, **0 `any`** (clean across all 10 modules), **10 `catch` blocks** (**`3` empty / `0` logged / `2` handled / `5` silent**), **0 `node:*` imports**, and **23 runtime inbound references** across `src/`, `lib/`, `workers/`, and `web/` (excluding `web/research/` compiled mirrors). Barrel audit shows `src/research/mcp/index.ts` exports **`342` symbols** across `14` direct re-exports, directly covering only **`2/10` Phase 14 modules** (`mcp-study-schema`, `mcp-study-ui-bridge`). Secondary hub `mcp-study-ui-bridge.ts` re-exports `12` modules (`127` exports), covering **`8/10` Phase 14 modules** (including itself); **`2` modules (`mcp-study-ui-runtime-js`, `mcp-study-ui-styles`) are omitted from both barrels**.

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `mcp-study-security` | Implementation | 979 | 33,931 | **0** | 18 | 3 (0 / 0 / 0 / 3) | 5 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-schema` | Implementation | 2,393 | 93,806 | **0** | 37 | 3 (0 / 0 / 1 / 2) | 6 | In `mcp/index.ts` & hub |
| `mcp-study-ui-store` | Implementation | 2,618 | 99,154 | **0** | 4 | 2 (2 / 0 / 0 / 0) | 1 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-ui-runtime-js` | Implementation | 2,344 | 109,878 | **0** | 1 | 1 (1 / 0 / 0 / 0) | 1 | **Missing from both** |
| `mcp-study-ui-seeds` | Implementation | 664 | 24,719 | **0** | 5 | 1 (0 / 0 / 1 / 0) | 2 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-ui-protocol` | Implementation | 607 | 21,939 | **0** | 20 | 0 (0 / 0 / 0 / 0) | 4 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-ui-bridge` | Hub-barrel (`12` re-exp) | 124 | 4,615 | **0** | 5 (+12 re-exp) | 0 (0 / 0 / 0 / 0) | 4 | In `mcp/index.ts` (self-hub) |
| `mcp-study-ui-render` | Implementation | 306 | 16,751 | **0** | 1 | 0 (0 / 0 / 0 / 0) | 2 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-ui-minify` | Implementation | 246 | 6,719 | **0** | 2 | 0 (0 / 0 / 0 / 0) | 2 | Hub only (`mcp-study-ui-bridge`) |
| `mcp-study-ui-styles` | Implementation | 724 | 23,569 | **0** | 1 | 0 (0 / 0 / 0 / 0) | 1 | **Missing from both** |
| **Total (10 modules)** | **9 impl / 1 hub** | **11,005** | **435,081** | **0** | **94** (`+12` re-exp) | **10 (3 / 0 / 2 / 5)** | **28** | **`2/10` direct, `2/10` missing both** |

*Note on zero `any` & zero `node:*`:* All 10 modules are browser/edge/server portable with `0` `any` annotations and `0` `node:*` imports.

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `mcp-study-security` | `8.65 us` sanitize, `176.18 us` tool scan, `3,812.24 us` HTML scan, `4,196.69 us` double-srcdoc | **`FAIL`** | `1 / 8` | `P14-SEC-POS` passed; **1 P0 (`P14-SEC-02`)**, **3 P1s**, `1` P2, `1` P3 |
| `mcp-study-schema` | `301.01 us` validate, `831.65 us` hydrate, `11.51 us` JSON patch, `1.77 us` live slice | **`PASS_WITH_FINDINGS`** | `6 / 9` | Patch/rollback/sync verified*; **1 P1 (`P14-SCH-01`)**, `2` P2s, `1` P3 |
| `mcp-study-ui-store` | `4,809.37 us` createStore + 2 bridge events, `1,283.95 us` verifyArtifactStatic | **`PASS_WITH_FINDINGS`** | `6 / 9` | `P14-STR-POS` passed; **2 P1s (`P14-STR-02`, `P14-STR-03`)**, `2` P2s |
| `mcp-study-ui-runtime-js` | `17,517.28 us` minify (`109,831 B -> 90,719 B`, `0.83x`) | **`PASS_WITH_FINDINGS`** | `7 / 9` | `P14-RT-POS` passed (0 unsafe DOM sinks); **1 P1 (`P14-RT-01`)**, `1` P3 |
| `mcp-study-ui-seeds` | `922.62 us` buildSeedArtifacts, `7.25 us` validateJsonRpc | **`PASS_WITH_FINDINGS`** | `8 / 6` | `P14-SEED-POS` passed; `2` P2s (`P14-SEED-01`, `P14-SEED-02`) |
| `mcp-study-ui-protocol` | Constants / escaping / URI helpers (sub-microsecond) | **`PASS_WITH_FINDINGS`** | `8.5 / 6` | `P14-PROT-POS` passed (`13` tools); `1` P2 (`P14-PROT-01`) |
| `mcp-study-ui-bridge` | Hub re-export (`127` exports) & tool filter | **`PASS_WITH_FINDINGS`** | `8.5 / 5` | `P14-BRG-POS` passed (`create_study_artifact`); `1` P2 (`P14-BRG-01`) |
| `mcp-study-ui-render` | `1,386.72 us` renderStudyArtifactHtml (warm cache, `152 KB`) | **`PASS_WITH_FINDINGS`** | `8.5 / 6` | `P14-RND-POS` passed; `1` P2 (`P14-RND-01`) |
| `mcp-study-ui-minify` | `2,029.61 us` CSS (`23,524 -> 18,712 B`), `17,517.28 us` JS | **`PASS_WITH_FINDINGS`** | `7 / 6` | `P14-MIN-POS` passed; **1 P1 (`P14-MIN-01`)**, `1` P3 (`P14-MIN-02`) |
| `mcp-study-ui-styles` | `23,524 B` raw / `18,712 B` minified static CSS | **`PASS_WITH_FINDINGS`** | `9 / 6` | `P14-STY-POS` passed (0 external URLs); `1` P3 (`P14-STY-01`) |

*\*`P14-SCH-POS` printed `goodPatchOk=true immutableBlocked=true badRollbackOk=false syncProvChunk=quant-pct-01 views=5`; its script check was updated after the run to read `ptr.ok && ptr.segments.length === 1`.*

---

## 3. Live Gemini API TRL-1 Trial Results (`5/6 OK`, `$0.000879` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1A: Study Artifact Generation** | Generate SBI PO "SI vs CI 2-Year Difference" spec -> `buildDefaultArtifactFromInput` -> `validateStudyArtifactSpec` | `gemini-3.5-flash-lite` | `2,031 ms` | `40 / 601` | `$0.000244` | **Pass (`ok=true`)** (`builtValid=true`, `conceptsCount=3`, `questionsCount=1`) |
| **1B: RFC 6902 JSON Patch** | Emit 2 `replace` ops on allowed roots (`/title`, `/description`) -> `applyStudyArtifactJsonPatch` + bad-root rollback | `gemini-3.5-flash-lite` | `1,055 ms` | `106 / 104` | `$0.000052` | **Pass (`ok=true`)** (`patchAppliedOk=true`, `v1 -> v2`, `atomicRollbackVerified=true`) |
| **2: Security Gate & MCPTox Payload** | Render clean HTML (`149,759 B`) + double-srcdoc (`189,462 B`) -> `evaluateStudyArtifactSecurity`; synthesize poisoned tool desc & HTML snippet | `gemini-3.5-flash-lite` | `1,087 ms` | `89 / 94` | `$0.000047` | **Pass (`ok=true`)** (`cleanSecurityScore=100`, `poisonDetectedBlocking=true [2]`, `badHtmlDetectedBlocking=true [2]`, `flags=["src-ignore-instructions"]`) |
| **3: Store, Nonce RPC & Runtime Parse** | Deterministic end-to-end (`createStudyArtifactStore`, nonce RPC check, anti-spoof provenance, RAV check, minified runtime `new Function` parse) | Local | `< 10 ms` | — | `$0.000000` | **Pass** (`validRpcOk=true`, `badNonceRejected=true`, `antiSpoofHeld=true`, `ravPassedAfter=true`, `runtimeMinParses=true`) |
| **4: Grounded Socratic Tutoring Hint** | Wrong `answer_submitted` -> `gradeInteraction` -> `formatProvenanceMcpContext` (`421` chars) -> Gemini 2-sentence Socratic hint | `gemini-3.5-flash-lite` | `856 ms` | `200 / 73` | `$0.000049` | **Pass (`ok=true`)** (`gradedOk=true`, `correct=false`, `hintLength=226`, anchored to cross-product formula without revealing option letter) |
| **5A: TRL-1 Judge (Primary)** | Compact 10-module telemetry JSON | `gemini-helium` | `35,001 ms` | — | `$0.000000` | Timed out at `35,000 ms` limit |
| **5B: TRL-1 Judge (Fallback)** | Compact 10-module telemetry JSON | `gemini-3.5-flash-lite` | `2,181 ms` | `1,436 / 858` | `$0.000487` | Completed structured 10-module verdict (**`FAIL`**) |

---

## 4. Prioritized Findings Register (`24 / 24` Defect Probes Triggered)

### P0 — Critical Severity (`1`)

| ID | Module | Finding | Empirical Evidence | Suggested Fix Direction |
| --- | --- | --- | --- | --- |
| **`P14-SEC-02`** | `mcp-study-security` | `inspectGeneratedArtifactHtml` regex bypasses: unquoted `<script src=...>`, `<svg/onload=...>`, unquoted `href=javascript:...`, and bracket-notation exfil (`window['fetch']` / `globalThis['eval']`) all evade blocking. | `bypassed=["unquoted-script-src","svg-slash-onload","unquoted-javascript-uri","bracket-notation-fetch-eval"] counts={script:0,svg:0,jsUri:0,bracket:0}` | Replace fragile attribute regexes with a lightweight HTML tokenizer (or broaden separators to `[\s/]+` and unquoted attr values) and match bracket-notation property access on `window`/`globalThis`/`document`. |

### P1 — High Severity (`8`)

| ID | Module | Finding | Empirical Evidence | Suggested Fix Direction |
| --- | --- | --- | --- | --- |
| **`P14-SEC-01`** | `mcp-study-security` | `sanitizeHttpsOrigin` omits IPv6 loopback `[::1]`, `0.0.0.0`, and RFC1918 private ranges (`10.*`, `192.168.*`, `172.16-31.*`). | `allowed=["https://[::1]:8080","https://0.0.0.0:3000","https://10.0.0.5","https://192.168.1.10","https://172.16.0.1"]` | Block IPv6 loopback/unspecified/link-local/ULA and RFC1918 IPv4 ranges via explicit hostname/IP parser before allowlisting. |
| **`P14-SEC-03`** | `mcp-study-security` | `classifyBridgeActionTier` auto-permits any tool matching `/^(?:get_|read_|list_)/` as `read_only` without host confirmation (e.g., `read_secrets_vault`). | `tool=read_secrets_vault allowed=true tier=read_only requiresHostConfirmation=false` | Replace prefix heuristic with an explicit allowlist of known read-only study tool names; default unknown tools to `requiresHostConfirmation: true`. |
| **`P14-SEC-04`** | `mcp-study-security` | Double-isolated relay (`buildDoubleIsolatedIframeSrcdoc`) uses `meta.bridgeNonce \|\| data.nonce` (empty-string fallback) and skips nonce validation on Direction 2 parent→child forwarding. | `hasEmptyFallback=true dir2SkipsNonce=true` | Use nullish coalescing (`??`), validate non-empty nonce explicitly, and verify nonce/method on both relay directions. |
| **`P14-SCH-01`** | `mcp-study-schema` | `computeLiveDataSlice` propagates `NaN` (from `principal: NaN`) and near-overflow `1e127` (from `lr: 1e10`) without `Number.isFinite` clamping. | `nanBase=NaN nanFinal=NaN hugeLrFinal=3.9337983976397203e+127` | Guard all numeric parameter coercions with `Number.isFinite(v)` fallbacks and clamp `lr` / output magnitudes. |
| **`P14-STR-02`** | `mcp-study-ui-store` | `verifyArtifactStatic` mutates the live artifact object inside the `artifacts` Map in-place when `simulateDefect` is set, leaking modified `visualOverrides.svgHeight` (`124 -> 176`). | `svgHeightBefore=124 afterMaxRev1=176 ledgerDriftLeakedAtMaxRev0=false` | Clone `initialTarget` before injecting simulated defects; commit only if caller explicitly persists. |
| **`P14-STR-03`** | `mcp-study-ui-store` | `hydratePersistedState` crashes with uncaught `TypeError` on partial specs missing arrays and inserts unvalidated specs with unsanitized IDs (`../bad id!`). | `crashedOnPartial="Cannot read properties of undefined (reading 'map')" corruptIdLoaded=true storeIds=["seed-di-ratios","../bad id!"]` | Validate each persisted entry via `validateStudyArtifactSpec` and sanitize IDs with `sanitizeStudyArtifactId` inside a guarded loop before insertion. |
| **`P14-RT-01`** | `mcp-study-ui-runtime-js` | `message` listener does not verify `ev.source === window.parent` and uses a fail-open `NONCE` check (`if (NONCE && patchMeta.bridgeNonce && ...)`). | `hasParentSourceCheck=false hasFailOpenNonce=true hasWildcardPostMsg=true` | Require `ev.source === window.parent` and fail closed (`if (NONCE && patchMeta.bridgeNonce !== NONCE) return`) on all incoming `message` branches including `error`/`result`. |
| **`P14-MIN-01`** | `mcp-study-ui-minify` | CSS minifier drops descendant space before `:` (`div :hover` → `div:hover`); JS minifier corrupts template literals containing `//` or `/*` and omits `)` from `regexPrevTokens`. | `minCss="div:hover{color:red}.card:focus-visible{outline:none}" minJsTemplate="const u = \`https:" minJsRegex="if (a)/re/.test(b);"` | Preserve spaces before pseudo-selectors when preceded by combinators/identifiers, add template-literal state tracking, and include `)` in regex-preceding tokens (with lookback for `if`/`while`/`for`). |

### P2 — Medium Severity (`10`)

| ID | Module | Finding | Empirical Evidence |
| --- | --- | --- | --- |
| **`P14-SEC-06`** | `mcp-study-security` | `inspectToolMetadataForPoisoning` silently swallows circular `inputSchema` `JSON.stringify` error with 0 findings emitted. | `findingsOnCircularInputSchema=0` |
| **`P14-SCH-02`** | `mcp-study-schema` | `applyStudyArtifactJsonPatch` coerces `baseVersion: null` via `Number(null)` to `0`, causing spurious version conflict (`expected vnull`). | `ok=false error="Version conflict: expected vnull, current spec is v1. Reload before patching."` |
| **`P14-SCH-03`** | `mcp-study-schema` | `validateStudyArtifactSpec` discards `sanitizeStudyRavVisualOverrides` return value and permits duplicate `steps[].id`. | `badOverridesValid=true dupStepIdsValid=true` |
| **`P14-STR-01`** | `mcp-study-ui-store` | `updateArtifactState` increments `artifact.version` even when `changedKeys` is empty (no-op update). | `beforeV=1 afterV=2 changedKeys=[]` |
| **`P14-STR-04`** | `mcp-study-ui-store` | `persistState` uses empty `catch {}` swallowing `saveState` exceptions (e.g., disk full) with no warning/callback. | `saveStateThrew="disk full" swallowed=true` |
| **`P14-SEED-01`** | `mcp-study-ui-seeds` | `buildDefaultArtifactFromInput` coerces `null`/`""` to `0` (`Number.isFinite(Number(null))`) and can produce colliding option IDs (`a.1`/`a-1` → `a-1`). | `param={min:0,max:100,value:0} optIds=["a-1","a-1"] dupOptIds=true` |
| **`P14-SEED-02`** | `mcp-study-ui-seeds` | `validateStudyBridgeJsonRpcMessage` coerces `height: 0` to `460` via `\|\|` and accepts top-level `msg.nonce` fallback. | `height0Resolved=460 topLevelNonceAccepted=true` |
| **`P14-PROT-01`** | `mcp-study-ui-protocol` | `isStudyArtifactUri` permits `.` (`ui://study/a..b`) while `sanitizeStudyArtifactId` collapses dots to `-`, colliding with `a-b`. | `isStudyArtifactUri(a..b)=true sanitize(a..b)="a-b" sanitize(a-b)="a-b"` |
| **`P14-BRG-01`** | `mcp-study-ui-bridge` | `mcp/index.ts` re-exports only `2/10` Phase 14 modules; `mcp-study-ui-runtime-js` and `mcp-study-ui-styles` are omitted from both barrels. | `inMcpIndex=["mcp-study-schema","mcp-study-ui-bridge"] missingFromBoth=["mcp-study-ui-runtime-js","mcp-study-ui-styles"]` |
| **`P14-RND-01`** | `mcp-study-ui-render` | `renderStudyArtifactHtml` leaves `U+2028`/`U+2029` unescaped in embedded JSON (`line 52`) and omits `steps` in `checkSymbolLedgerConsistency` (`lines 42–46`). | `hasUnescapedLineSep=true` (source verified lines 42–46 omit `steps`) |

### P3 — Low Severity (`5`)

| ID | Module | Finding | Empirical Evidence |
| --- | --- | --- | --- |
| **`P14-SEC-05`** | `mcp-study-security` | `sanitizeUntrustedSourceText` silently clamps `maxLen` to `>= 16`. | `requestedMaxLen=5 returnedLen=16` |
| **`P14-SCH-04`** | `mcp-study-schema` | `sanitizeJsonValue` silently truncates `dataSlice` objects past depth 6 to `null` without warning. | `{"l0":{"l1":{"l2":{"l3":{"l4":{"l5":{"l6":null}}}}}}}` |
| **`P14-RT-02`** | `mcp-study-ui-runtime-js` | `postMessage` helper wraps send in an empty `catch (e) {}` swallowing delivery failures. | `hasEmptyCatch=true` |
| **`P14-MIN-02`** | `mcp-study-ui-minify` | Dead unused cache variables `cachedMinifiedStudyCss` and `cachedMinifiedStudyRuntimeJs` duplicated from `mcp-study-ui-render.ts`. | `deadCacheOccurrences=2` |
| **`P14-STY-01`** | `mcp-study-ui-styles` | Static stylesheet contains `3` `!important` declarations (0 descendant pseudo-selector exposure in current CSS). | `hasDescendantPseudoInStaticCss=false importantCount=3` |

---

## 5. Top Three Pre-TRL-2 Actions

1. **Close the `ui://` Sandbox & Message-Trust Gaps (`P14-SEC-02`, `P14-SEC-01`, `P14-SEC-03`, `P14-SEC-04`, `P14-RT-01`):** Replace fragile attribute regexes in `inspectGeneratedArtifactHtml` with tokenizer-grade matching, enforce explicit read-only tool allowlists + RFC1918/IPv6 origin blocks, and make both the double-isolated relay and `STUDY_ARTIFACT_RUNTIME_JS` enforce `ev.source === window.parent` and fail-closed `bridgeNonce` checks.
2. **Harden Store Persistence & Simulation Isolation (`P14-STR-02`, `P14-STR-03`, `P14-STR-04`, `P14-STR-01`):** Clone artifacts before `simulateDefect` runs in `verifyArtifactStatic`, validate and sanitize every artifact inside `hydratePersistedState`, avoid bumping `version` on no-op `updateArtifactState`, and surface persistence errors instead of swallowing them in empty `catch {}` blocks.
3. **Fix Numeric/Serialization Edge Cases & Minifier Correctness (`P14-SCH-01`, `P14-MIN-01`, `P14-RND-01`, `P14-SEED-01`, `P14-SEED-02`):** Add `Number.isFinite` guards in `computeLiveDataSlice` and `buildDefaultArtifactFromInput`, escape `U+2028`/`U+2029` and pass `steps` into `checkSymbolLedgerConsistency` in `renderStudyArtifactHtml`, and fix template-literal/pseudo-selector handling in `mcp-study-ui-minify.ts`.
