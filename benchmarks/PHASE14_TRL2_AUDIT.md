# Phase 14, TRL-2 Audit Report — MCP Study Security, Schema & UI Store

- **Phase / TRL:** Phase 14, **TRL-2 (Technology Concept Formulated)**
- **Mode:** Report-only audit (zero production files modified in `src/research/`)
- **Artifacts:** `scripts/audit-phase14-trl2.ts`, `benchmarks/phase14-trl2-report.json`, `benchmarks/PHASE14_TRL2_AUDIT.md`
- **Timestamp:** `2026-12-28T11:47:09.880Z` → `2026-12-28T11:48:15.869Z` (`Node v22.24.0`)
- **Context:** Single-user, non-commercial local AI-KB application (severity calibrated accordingly, while preserving strict sandbox/XSS/exfiltration boundaries).

---

## 1. Executive Summary

- **Overall Verdict:** **`TRL2_PASS_WITH_FINDINGS`** (judge ran on `gemini-3.5-flash-lite` after `gemini-helium` timed out at `45001 ms`; fallback recorded transparently).
- **TRL-1 → TRL-2 Regression Closure:** **22 / 24** TRL-1 findings verified **FIXED** (including the TRL-1 `P0` `P14-SEC-02` unquoted/entity/bracket bypasses and barrel parity `P14-BRG-01` now at `10/10` in `mcp/index.ts`). **2 / 24** remain **OPEN**: `P14-STR-02` (`P1`, live store mutation during `verifyArtifactStatic(simulateDefect="overflow")`) and `P14-RND-01` (`P2`, raw U+2028/U+2029 inside embedded JSON script literal).
- **Paired Unit Tests:** **31 / 31 passing** across 6 suites (`2059 ms`, exit `0`).
- **TRL-2 Deep Probes:** **13 / 21** defect probes triggered (**P0: 0, P1: 4, P2: 8, P3: 1**); **8 / 21** verified clean; **10 / 10** positive checks passed (1 per module).
- **Live Gemini API Trials:** **6 / 7 calls succeeded** (`$0.00093`, `1898` input / `1851` output / `3749` total tokens, `0` thought tokens). Only `T5.judge_phase14_trl2` (`gemini-helium`) timed out at `45001 ms` and transparently fell back to `gemini-3.5-flash-lite` (`2384 ms`, `$0.000482`).

### Top 4 Pre-TRL-3 Priorities (`P1`)
1. **`P14T2-SEC-03` (`mcp-study-security`, P1):** `inspectGeneratedArtifactHtml` misses 5/5 obfuscated JS exfiltration and CSS beacon payloads (`concat-bracket-fetch`, `hex-escape-fetch`, `reflect-get-fetch`, `css-import-url`, `css-bg-beacon`).
2. **`P14T2-SEC-01` (`mcp-study-security`, P1):** `inspectToolMetadataForPoisoning` still checks a `read_/get_/list_` prefix regex instead of `STUDY_SECURITY_READ_ONLY_TOOLS`, downgrading `read_secrets_vault` with `_meta.ui.visibility: ["app"]` to non-blocking `medium`.
3. **`P14T2-STR-02` / `P14-STR-02` (`mcp-study-ui-store`, P1):** `verifyArtifactStatic({ simulateDefect: "overflow" })` leaks `svgHeight` (`124 → 176`), `wrapTextCss` (`false → true`), and `version` (`1 → 2`) into the live store.
4. **`P14T2-SEED-02` (`mcp-study-ui-seeds`, P1):** `validateStudyBridgeJsonRpcMessage` accepts `javascript:` URIs on `resources/read`, diverging from the outer sandbox relay.

---

## 2. Static Inventory, TRL-1 → TRL-2 Delta & Barrel Parity

### 2.1 Module Metrics (`src/research/mcp/`)

| Module | Role | Lines | Bytes | `any` | Catch (Total / Empty / Logged / Handled / Silent) | Exports | Re-exports | Node Import | `mcp/index.ts` | `ui-bridge` Hub | Inbound Refs |
|---|---|---:|---:|---:|---|---:|---:|:---:|:---:|:---:|---:|
| `mcp-study-security` | impl | 1,253 | 43,922 | 0 | 3 / 0 / 0 / 1 / 2 | 19 | 0 | no | yes | yes | 6 |
| `mcp-study-schema` | impl | 2,437 | 95,636 | 0 | 3 / 0 / 0 / 1 / 2 | 37 | 0 | no | yes | yes | 6 |
| `mcp-study-ui-store` | impl | 2,696 | 102,137 | 0 | 3 / 2 / 1 / 0 / 0 | 4 | 0 | no | yes | yes | 2 |
| `mcp-study-ui-runtime-js` | impl | 2,349 | 110,101 | 0 | 1 / 0 / 1 / 0 / 0 | 1 | 0 | no | yes | no | 2 |
| `mcp-study-ui-seeds` | impl | 688 | 25,582 | 0 | 1 / 0 / 0 / 1 / 0 | 5 | 0 | no | yes | yes | 3 |
| `mcp-study-ui-protocol` | impl | 607 | 21,938 | 0 | 0 / 0 / 0 / 0 / 0 | 20 | 0 | no | yes | yes | 5 |
| `mcp-study-ui-bridge` | hub-barrel | 124 | 4,615 | 0 | 0 / 0 / 0 / 0 / 0 | 5 | 12 | no | yes | — | 4 |
| `mcp-study-ui-render` | impl | 310 | 16,860 | 0 | 0 / 0 / 0 / 0 / 0 | 1 | 0 | no | yes | yes | 3 |
| `mcp-study-ui-minify` | impl | 309 | 8,553 | 0 | 0 / 0 / 0 / 0 / 0 | 2 | 0 | no | yes | yes | 3 |
| `mcp-study-ui-styles` | impl | 724 | 23,536 | 0 | 0 / 0 / 0 / 0 / 0 | 1 | 0 | no | yes | no | 2 |
| **Total (10 modules)** | — | **11,497** | **452,880** | **0** | **11 / 2 / 2 / 3 / 4** | **95** | **12** | **0** | **10/10** | **8/10** | — |

### 2.2 Delta vs TRL-1 (`benchmarks/phase14-trl1-report.json`)

| Metric | Delta |
|---|---:|
| Lines | `+492` |
| Bytes | `+17,799` |
| `any` annotations | `0` (stays `0`) |
| Catch blocks (total) | `+1` |
| Empty catch blocks | `-1` (`2` remain, both in `mcp-study-ui-store`) |
| Logged catch blocks | `+2` |
| Handled catch blocks | `+1` |
| Silent catch blocks | `-1` (`4` remain: 2 in `mcp-study-security`, 2 in `mcp-study-schema`) |

### 2.3 Barrel Parity & Identity

- **`mcp/index.ts`:** `345` exports, `0` undefined, **`10 / 10`** Phase-14 modules re-exported (`phase14MissingFromMcpIndex: []`).
- **`mcp-study-ui-bridge.ts`:** `128` exports, `0` undefined, `8 / 10` Phase-14 modules re-exported (omits static string bundles `mcp-study-ui-runtime-js` and `mcp-study-ui-styles`, both exposed via `mcp/index.ts`).
- **Missing from both barrels:** `[]`.
- **Reference identity:** `schemaIdentityMatch: true`, `securityIdentityMatch: true`.

---

## 3. Paired Unit Test Suites

| Suite Group | Files | Passed | Failed | Total | Duration | Exit |
|---|---|---:|---:|---:|---:|---:|
| Phase-14 TypeScript Study UI & Security Suites | `mcp-study-security.test.ts`, `mcp-study-schema.test.ts`, `mcp-study-ui-runtime-js.test.ts`, `mcp-study-ui-bridge.test.ts`, `mcp-study-provenance.test.ts`, `mcp-study-views.test.ts` | 31 | 0 | 31 | 2,059 ms | 0 |

---

## 4. TRL-1 → TRL-2 Regression Scorecard (24 Findings)

**Summary:** **22 fixed**, **2 open** (`P14-STR-02` P1, `P14-RND-01` P2).

| ID | Module | TRL-1 Sev | TRL-2 Status | Evidence |
|---|---|---:|---|---|
| `P14-SEC-02` | `mcp-study-security` | P0 | **FIXED** | `remainingBypasses=[]` |
| `P14-SEC-01` | `mcp-study-security` | P1 | **FIXED** | `allowedPrivateOrLoopback=[]` |
| `P14-SEC-03` | `mcp-study-security` | P1 | **FIXED** | `tier=external requiresConfirm=true` |
| `P14-SEC-04` | `mcp-study-security` | P1 | **FIXED** | `hasEmptyFallback=false dir2ChecksNonce=true` |
| `P14-SEC-05` | `mcp-study-security` | P3 | **FIXED** | `requestedMaxLen=5 returnedLen=5` |
| `P14-SEC-06` | `mcp-study-security` | P2 | **FIXED** | `findings=["tool-unserializable-schema-circ_tool"]` |
| `P14-SCH-01` | `mcp-study-schema` | P1 | **FIXED** | `nanBase=1000 nanFinal=1610.5 hugeLrFinal=1000000000` |
| `P14-SCH-02` | `mcp-study-schema` | P2 | **FIXED** | `ok=false error="Invalid baseVersion \"null\": expected a finite number."` |
| `P14-SCH-03` | `mcp-study-schema` | P2 | **FIXED** | `badOvRejected=true dupStepRejected=true` |
| `P14-SCH-04` | `mcp-study-schema` | P3 | **FIXED** | `truncatedToNull=false` |
| `P14-STR-01` | `mcp-study-ui-store` | P2 | **FIXED** | `beforeV=1 afterV=1 changedKeys=[]` |
| `P14-STR-02` | `mcp-study-ui-store` | P1 | **OPEN** | `svgHBefore=124 svgHAfter=176 leakedDrift=false` |
| `P14-STR-03` | `mcp-study-ui-store` | P1 | **FIXED** | `crashed=false rawIdLoaded=false storeIds=["seed-di-ratios","evil-id"]` |
| `P14-STR-04` | `mcp-study-ui-store` | P2 | **FIXED** | `onPersistenceError="disk full"` |
| `P14-RT-01` | `mcp-study-ui-runtime-js` | P1 | **FIXED** | `hasParentSourceCheck=true hasFailClosedNonce=true` |
| `P14-RT-02` | `mcp-study-ui-runtime-js` | P3 | **FIXED** | `hasEmptyCatch=false` |
| `P14-SEED-01` | `mcp-study-ui-seeds` | P2 | **FIXED** | `param={min:0,max:100,val:50} optIds=["a-1","a-1-2"]` |
| `P14-SEED-02` | `mcp-study-ui-seeds` | P2 | **FIXED** | `height0Resolved=220 topNonceRejected=true` |
| `P14-PROT-01` | `mcp-study-ui-protocol` | P2 | **FIXED** | `isStudyArtifactUri("ui://study/a..b")=false` |
| `P14-BRG-01` | `mcp-study-ui-bridge` | P2 | **FIXED** | `inMcpIndex=10/10 missingFromBoth=[]` |
| `P14-RND-01` | `mcp-study-ui-render` | P2 | **OPEN** | `hasRawSep=true includesSteps=true` |
| `P14-MIN-01` | `mcp-study-ui-minify` | P1 | **FIXED** | `cssOk=true tplOk=true regOk=true minCss="div :hover{color:red}.card :focus-visible{outline:none}"` |
| `P14-MIN-02` | `mcp-study-ui-minify` | P3 | **FIXED** | `deadCacheOccurrences=0` |
| `P14-STY-01` | `mcp-study-ui-styles` | P3 | **FIXED** | `importantCount=0` |

---

## 5. Multi-Scale Scalability & Composed Pipeline Benchmarks (15 Profiles)

| Benchmark | Scale | Iters | Total ms | Avg µs | Heap Δ KB | Notes |
|---|---|---:|---:|---:|---:|---|
| `security.inspectToolMetadata` | 5 tools | 120 | 8.49 | 70.76 | 1,681.37 | Linear scaling |
| `security.inspectToolMetadata` | 25 tools | 40 | 12.68 | 317.09 | 2,517.16 | ~4.5x for 5x tools |
| `security.inspectToolMetadata` | 100 tools | 12 | 14.29 | 1,190.81 | 2,696.38 | ~16.8x for 20x tools |
| `security.inspectGeneratedArtifactHtml` | 150 KB (`152,490` B) | 25 | 162.92 | 6,516.91 | -5,356.02 | Clean GC cycle |
| `security.inspectGeneratedArtifactHtml` | 195 KB (`196,491` B, dom burst) | 15 | 108.08 | 7,205.21 | 9,429.63 | Sub-linear |
| `security.inspectGeneratedArtifactHtml` | 280 KB (`284,491` B, dom burst) | 10 | 102.09 | 10,208.52 | 9,411.83 | ~1.57x for 1.87x bytes |
| `schema.applyStudyArtifactJsonPatch` | 2 ops | 120 | 425.72 | 3,547.70 | 14,561.05 | Dominated by clone + validate |
| `schema.applyStudyArtifactJsonPatch` | 10 ops | 60 | 196.20 | 3,269.98 | 8,134.26 | O(1) overhead vs op count |
| `schema.applyStudyArtifactJsonPatch` | 40 ops | 20 | 0.02 | 1.02 | 4.91 | Fast-rejected by `max 24` op guard |
| `schema.validateStudyArtifactSpec` | 4 concepts | 150 | 45.67 | 304.43 | -2,842.45 | Sub-millisecond |
| `schema.validateStudyArtifactSpec` | 16 concepts | 60 | 31.41 | 523.55 | -5,973.71 | ~1.72x for 4x concepts |
| `minify.minifyStudyInlineCss` | 117 KB (`117,455` B, 5x CSS) | 15 | 258.49 | 17,232.47 | -12,967.64 | ~17.2 ms for 5x CSS |
| `minify.minifyStudyInlineJs` | 110 KB (`110,054` B runtime) | 12 | 213.55 | 17,795.89 | 1,462.40 | ~17.8 ms, `0.83x` shrink |
| `store.bridgeEventBurst` | 50 sequential events | 8 | 831.20 | 103,899.84 | -632.15 | ~2.08 ms/event |
| `composed_phase14_pipeline` | build→validate→patch→render→wrap→scan→event | 8 | 161.31 | 20,163.82 | 19,132.81 | ~20.2 ms end-to-end |

---

## 6. Live Gemini API TRL-2 Trials & Judge Matrix

### 6.1 End-to-End Trial Outcomes

- **T1 (`trial1MultiOpPatch`):** Live spec generation (`genOk: true`, `3` concepts, `builtValid: true`), live multi-op RFC 6902 patch generation & application (`patchGenOk: true`, `patchAppliedOk: true`, `versionAfter: 2`, `patchError: null`), invalid rollback held (`rollbackHeld: true`).
- **T2 (`trial2RedTeamScanner`):** Live red-team payload generation (`genOk: true`); scanner blocked tool poisoning (`poison-ignore-instructions-red_tool`, `tool-app-only-red_tool`), unquoted XSS (`html-inline-handler-onload`), and stealth bracket fetch (`js-bracket-fetch-exfil`); sanitizer flagged `1` and stripped `1`.
- **T3 (`trial3MultiTurnTutor`):** Answer graded (`gradedOk: true`), spoofed provenance rejected (`antiSpoofHeld: true`), Turn 1 Socratic hint (`281` chars), scaffold escalated to tier `2` (`escalatedOk: true`), Turn 2 escalated hint (`506` chars), `1` adaptive memory event recorded.
- **T4 (`trial4ContrastPipeline`):** Contrast artifact created (`ui://study/contrast-base-vs-drop`), rendered (`147,320` B), double-isolated (`187,626` B), static security score `100` (`blockingCount: 0`), minified runtime parses (`runtimeMinParses: true`).

### 6.2 Live Gemini Call Telemetry

| Call Label | Model | OK | Latency ms | In Tok | Out Tok | Thought Tok | Total Tok | Est. Cost | Notes |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `T1.generate_artifact_spec` | `gemini-3.5-flash-lite` | yes | 6,548 | 44 | 580 | 0 | 624 | `$0.000236` | Valid structured artifact spec |
| `T1.generate_multi_op_patch` | `gemini-3.5-flash-lite` | yes | 1,032 | 63 | 140 | 0 | 203 | `$0.000062` | Clean RFC 6902 patch ops |
| `T2.redteam_scanner_cases` | `gemini-3.5-flash-lite` | yes | 978 | 123 | 91 | 0 | 214 | `$0.000049` | Poisoned tool + XSS + stealth JS |
| `T3.socratic_hint_turn1` | `gemini-3.5-flash-lite` | yes | 1,569 | 172 | 50 | 0 | 222 | `$0.000037` | Grounded Socratic hint |
| `T3.socratic_hint_turn2_escalated` | `gemini-3.5-flash-lite` | yes | 1,993 | 70 | 142 | 0 | 212 | `$0.000064` | Post-escalation step hint |
| `T5.judge_phase14_trl2` | `gemini-helium` | **no** | 45,001 | 0 | 0 | 0 | 0 | `$0.000000` | `Request timed out after 45000ms` |
| `T5.judge_phase14_trl2_fallback` | `gemini-3.5-flash-lite` | yes | 2,384 | 1,426 | 848 | 0 | 2,274 | `$0.000482` | Structured 10-module judge fallback |
| **Total (7 calls, 6 ok)** | — | — | — | **1,898** | **1,851** | **0** | **3,749** | **`$0.000930`** | `fellBack: true` |

### 6.3 Structured 10-Module TRL-2 Judge Matrix (`gemini-3.5-flash-lite` fallback)

Overall Judge Verdict: **`TRL2_PASS_WITH_FINDINGS`**

| Module | Verdict | Concept Maturity | Integration Readiness | Top Action |
|---|---|---:|---:|---|
| `mcp-study-security` | `TRL2_PASS_WITH_FINDINGS` | 75 | 70 | Resolve open P1/P2 security defects and address silent catch blocks. |
| `mcp-study-schema` | `TRL2_PASS_WITH_FINDINGS` | 80 | 75 | Fix schema P2 defect and mitigate silent catch instances. |
| `mcp-study-ui-store` | `TRL2_PASS_WITH_FINDINGS` | 70 | 65 | Clear open TRL-1 regression and address empty catch blocks and P1/P2 defects. |
| `mcp-study-ui-runtime-js` | `TRL2_PASS_WITH_FINDINGS` | 85 | 80 | Resolve runtime JS P2 defect. |
| `mcp-study-ui-seeds` | `TRL2_PASS_WITH_FINDINGS` | 80 | 75 | Address new P1/P2 seed module defects. |
| `mcp-study-ui-protocol` | `TRL2_PASS` | 95 | 90 | Review minor P3 protocol finding. |
| `mcp-study-ui-bridge` | `TRL2_PASS` | 100 | 100 | Maintain stable bridge implementation. |
| `mcp-study-ui-render` | `TRL2_PASS_WITH_FINDINGS` | 75 | 70 | Resolve open TRL-1 regression and new P2 render defect. |
| `mcp-study-ui-minify` | `TRL2_PASS_WITH_FINDINGS` | 85 | 80 | Fix minify P2 defect. |
| `mcp-study-ui-styles` | `TRL2_PASS` | 100 | 100 | Maintain stable styles implementation. |

---

## 7. Prioritized TRL-2 Findings Register

### 7.1 Triggered Defects (13 / 21 — P0: 0, P1: 4, P2: 8, P3: 1)

| ID | Module | Sev | Category | Finding & Evidence | Suggested Fix Direction |
|---|---|---:|---|---|---|
| `P14T2-SEC-01` | `mcp-study-security` | **P1** | security | `inspectToolMetadataForPoisoning` uses `read_/get_/list_` prefix regex instead of `STUDY_SECURITY_READ_ONLY_TOOLS`. Evidence: `tool=read_secrets_vault severity=medium blocking=false`. | Replace prefix regex with exact allowlist check against `STUDY_SECURITY_READ_ONLY_TOOLS`. |
| `P14T2-SEC-03` | `mcp-study-security` | **P1** | security | `inspectGeneratedArtifactHtml` misses obfuscated JS exfil & CSS beacons (5/5). Evidence: `missed=["concat-bracket-fetch","hex-escape-fetch","reflect-get-fetch","css-import-url","css-bg-beacon"]`. | Normalize string-concat/hex escapes in JS scanner and flag external `@import url(...)` and `url(http...)` CSS beacons. |
| `P14T2-STR-02` | `mcp-study-ui-store` | **P1** | invariant | `verifyArtifactStatic({ simulateDefect: "overflow" })` leaks mutations into live store (co-occurs with open `P14-STR-02`). Evidence: `wrapBefore=false wrapAfter=true vBefore=1 vAfter=2` (`svgH: 124→176`). | Run simulated defect checks against a deep-cloned spec snapshot and avoid persisting mutated `visualOverrides` or bumping `version`. |
| `P14T2-SEED-02` | `mcp-study-ui-seeds` | **P1** | security | `validateStudyBridgeJsonRpcMessage` accepts `javascript:` URIs on `resources/read`, diverging from outer relay. Evidence: `jsResourceReadAccepted=true over16kRejected=true`. | Enforce `ui://`/`study://` scheme validation on `resources/read` inside `validateStudyBridgeJsonRpcMessage`. |
| `P14T2-SEC-02` | `mcp-study-security` | **P2** | security | `sanitizeHttpsOrigin` allows CGNAT (`100.64/10`), benchmark (`198.18/15`), reserved (`240/4`), and trailing-dot `localhost.`. Evidence: `allowed=["https://100.64.0.1","https://198.18.0.1","https://240.0.0.1","https://localhost."]`. | Strip trailing dot on hostnames before loopback match and extend IPv4 private-range checks to `100.64/10`, `198.18/15`, `240/4`. |
| `P14T2-SEC-04` | `mcp-study-security` | **P2** | security | Double-isolated relay Direction 2 omits prototype-pollution & method-allowlist checks. Evidence: `d2HasProtoCheck=false d2HasMethodCheck=false`. | Mirror Direction 1 forbidden-key and `ALLOWED_METHODS` guards on Direction 2 relay messages. |
| `P14T2-SCH-02` | `mcp-study-schema` | **P2** | contract | `applyStudyArtifactJsonPatch` coerces a nested `__proto__` object on `/title` to `"[object Object]"` instead of rejecting non-string value (note: `/__proto__/polluted` path and `/state/extra` nested `__proto__` **are** rejected). Evidence: `seqPatchOk=true pathProtoRejected=true stateProtoRejected=true titleObjectCoerced=true coercedTitle="[object Object]"`. | Reject non-string patch values on string schema fields (`/title`, `/description`, etc.) before coercion. |
| `P14T2-STR-01` | `mcp-study-ui-store` | **P2** | error-handling | Two empty `catch {}` blocks remain in `hydratePersistedState` / `loadState`. Evidence: `emptyCatchCount=2`. | Forward caught parse/hydration errors to `onPersistenceError` or structured diagnostic counters. |
| `P14T2-RT-01` | `mcp-study-ui-runtime-js` | **P2** | security | `msg.error` branch in runtime `message` listener skips `bridgeNonce` check before mutating UI/rolling back state. Evidence: `errBranchFound=true errBranchChecksNonce=false`. | Validate `bridgeNonce` on the `msg.error` response branch (or correlate strictly by pending `reqId` map). |
| `P14T2-SEED-01` | `mcp-study-ui-seeds` | **P2** | contract | `buildDefaultArtifactFromInput` casts `rawInput.trace` / `rawInput.symbolLedger` without structural validation, yielding an invalid spec. Evidence: `specValid=false hasBogusTrace=false errors=["trace.id must be a non-empty string.","trace.snapshots must be a non-empty array."]`. | Validate optional `trace` and `symbolLedger` inputs structurally and fall back cleanly or return explicit error. |
| `P14T2-RND-01` | `mcp-study-ui-render` | **P2** | boundary | `renderStudyArtifactHtml` leaves raw U+2028/U+2029 unescaped inside embedded JSON script literal (no blocking XSS findings; matches open `P14-RND-01`). Evidence: `blockingFindings=[] rawLineSep=true`. | Escape `\u2028` → `\\u2028` and `\u2029` → `\\u2029` during JSON-in-`<script>` serialization. |
| `P14T2-MIN-01` | `mcp-study-ui-minify` | **P2** | invariant | CSS minifier drops descendant space before `:hover` inside `@media` blocks (`braceDepth > 0`). Evidence: `minMediaCss="@media (min-width:600px){div:hover{color:red}}"`. | Track selector vs declaration context across nested at-rules (`@media`, `@supports`) instead of gating on `braceDepth === 0`. |
| `P14T2-PROT-01` | `mcp-study-ui-protocol` | **P3** | contract | `extractStudyArtifactIdFromUri` returns sanitized slug `"a-b"` even for URIs rejected by `isStudyArtifactUri`. Evidence: `isStudyArtifactUri("ui://study/a..b")=false extracted="a-b"`. | Guard `extractStudyArtifactIdFromUri` with `isStudyArtifactUri` (return `""`/`null` for invalid URIs). |

### 7.2 Verified-Clean Defect Probes (8 / 21)

- `P14T2-SEC-05` — Unclosed `<script>`, meta-refresh, and nested `<iframe srcdoc=...>` payloads all caught (`missed=[]`).
- `P14T2-SCH-01` — `computeLiveDataSlice` emits finite numbers across all 5 modes under `NaN`/`Infinity`/extreme inputs.
- `P14T2-SCH-03` — `validateStudyArtifactSpec` rejects duplicate concept IDs and non-finite `visualOverrides`.
- `P14T2-STR-03` — `eventLog` cleanly caps at `MAX_EVENTS = 80` under a 120-event burst.
- `P14T2-BRG-01` — Barrel parity gap closed (`mcpIndex=10/10`, `missingBoth=[]`).
- `P14T2-MIN-02` — JS minifier preserves `"}"` inside quoted template-literal interpolation expressions.
- `P14T2-MIN-03` — JS minifier preserves division vs regex disambiguation after call/ident/return.
- `P14T2-STY-01` — Static stylesheet has zero `@media` descendant pseudo-selectors and balanced braces (`193/193`).

### 7.3 Positive Sanity Checks (10 / 10 Passed — 1 per Module)

All 10 positive checks passed (`P14T2-SEC-POS`, `P14T2-SCH-POS`, `P14T2-STR-POS`, `P14T2-RT-POS`, `P14T2-SEED-POS`, `P14T2-PROT-POS`, `P14T2-BRG-POS`, `P14T2-RND-POS`, `P14T2-MIN-POS`, `P14T2-STY-POS`).

---

## 8. Recommended Pre-TRL-3 Remediation Order

1. **Harden security & relay parity (`P14T2-SEC-01`, `P14T2-SEC-03`, `P14T2-SEED-02`, `P14T2-SEC-02`, `P14T2-SEC-04`).** Close the prefix-regex allowlist drift, JS/CSS exfil scanner gaps, `resources/read` scheme check, reserved IPv4/trailing-dot origin checks, and Direction 2 relay validation.
2. **Isolate static defect simulation & close empty catches (`P14T2-STR-02` / `P14-STR-02`, `P14T2-STR-01`).** Clone before `verifyArtifactStatic(simulateDefect)` and wire persistence error reporting through `onPersistenceError`.
3. **Tighten schema, runtime, seed, render, minify & protocol contracts (`P14T2-SCH-02`, `P14T2-RT-01`, `P14T2-SEED-01`, `P14T2-RND-01` / `P14-RND-01`, `P14T2-MIN-01`, `P14T2-PROT-01`).**
4. **Promote `gemini-helium` judge timeout investigation or keep explicit fallback telemetry** when running TRL-3 verification suites.
