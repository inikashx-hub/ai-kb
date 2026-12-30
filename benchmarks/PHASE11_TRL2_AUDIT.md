# Phase 11 TRL-2 Audit — MCP Routing, Discovery & Directory

- **Generated:** `2026-12-27` (report-only audit — zero production source files modified)
- **Suite:** `scripts/audit-phase11-trl2.ts`
- **Raw Data:** `benchmarks/phase11-trl2-report.json`
- **Live Gemini API:** `6/6` calls succeeded (`5,045` total tokens, `$0.002258` est. cost; zero fallbacks required — `gemini-3.5-flash-lite` for T1–T5, `gemini-helium` for T6 Judge)
- **Overall TRL-2 Judge Verdict:** **`TRL2_NEEDS_HARDENING`** (`TRL2_PASS`: 1, `TRL2_PASS_WITH_FINDINGS`: 4, `TRL2_NEEDS_HARDENING`: 5)

## 1. Executive Summary

Since the Phase 11 TRL-1 audit, production modules underwent substantial hardening: **`mcp-routing.ts`** was consolidated from a 652-LOC duplicate into a 10-line re-export barrel of `mcp-ecosystem-routing.ts`, **`agents/index.ts`** removed both duplicate re-exports, **`mcp-apps-ui.ts`** eliminated the TRL-1 P0 unsafe-inline XSS / wildcard `postMessage` defects, and **`32/39` re-checked TRL-1 defects now pass as fixed** (`LOC -182`, `any -29`).

However, TRL-2 cross-module and deep contract evaluation surfaced **three blocking release gates** before TRL-3:
1. **Two pre-existing `.mjs` unit tests regressed** after post-TRL-1 fixes (`tests/mcp-design-core.test.mjs:112` and `tests/mcp-oauth-dcr.test.mjs:183`), leaving paired `.mjs` tests at `30/32` pass (while paired `.ts` tests pass `26/26`).
2. **10 P1 defects triggered across 4 modules** (including **`canRenderMcpAppsUi`** allowing `javascript:` and `3/3` live Gemini-fuzzed traversal payloads on trusted connectors, **`buildProviderAuthorizeUrl`** letting `extraAuthorizeParams` overwrite `state`/`response_type`/`client_id`, **`buildOAuth21AuthorizeUrl`** accepting `codeChallengeMethod="plain"` and `javascript:` `resource`, **`validateRemoteOAuthUrl`** accepting 7 non-routable IPv4/IPv6 ranges, **`buildOriginIsolatedSamplingPrompt`** leaving assistant messages unescaped & embedding flagged `systemPrompt`, **`resolveServerInitiatedCheckpointSubmission`** coercing unknown action `"force_approve"` to `"accept"`, and double-encoded `%252e%252e` traversal bypassing `matchResourcePattern`).
3. **7 TRL-1 findings remain open** (`DS-01`, `DS-05` nested `<sys<system>tem>`, `MD-01`, `EV-01`, `EV-05`, `AU-05` literal U+2028/U+2029, and `RT-03` probe caveat below).

---

## 2. Static Inventory, TRL-1 -> TRL-2 Delta & Barrel Parity

| Metric | TRL-1 Baseline | TRL-2 Current | Delta |
| --- | ---: | ---: | ---: |
| Modules Audited | 10 | 10 | 0 |
| Total Lines (LOC) | 8,148 | 7,966 | **-182** |
| `any` Annotations | 204 | 175 | **-29** |
| `catch` Blocks (Empty / Silent) | 9 (2 / 4) | 11 (2 / 6) | +2 (+0 / +2) |
| Runtime Inbound Refs | 24 | 22 | -2 |

| Module | File | LOC | `any` | Catch (Empty / Silent) | Inbound Refs |
| --- | --- | ---: | ---: | --- | ---: |
| `mcp-directory` | `src/research/mcp/mcp-directory.ts` | 1,419 | 20 | 4 (0 / 2) | 5 |
| `mcp-discovery` | `src/research/mcp/mcp-discovery.ts` | 1,427 | 56 | 0 (0 / 0) | 2 |
| `mcp-routing` | `src/research/mcp/mcp-routing.ts` | 10 | 0 | 0 (0 / 0) | 0 |
| `mcp-ecosystem-routing` | `src/research/mcp/mcp-ecosystem-routing.ts` | 834 | 0 | 1 (0 / 1) | 2 |
| `mcp-automcp` | `src/research/mcp/mcp-automcp.ts` | 1,410 | 30 | 1 (0 / 0) | 3 |
| `mcp-reverse-primitives` | `src/research/mcp/mcp-reverse-primitives.ts` | 1,178 | 24 | 0 (0 / 0) | 4 |
| `mcp-design` | `src/research/mcp/mcp-design.ts` | 402 | 19 | 1 (0 / 1) | 2 |
| `mcp-eval` | `src/research/mcp/mcp-eval.ts` | 461 | 19 | 1 (0 / 1) | 2 |
| `mcp-apps-ui` | `src/research/mcp/mcp-apps-ui.ts` | 793 | 7 | 3 (2 / 1) | 2 |
| `agents (barrel)` | `src/research/agents/index.ts` | 32 | 0 | 0 (0 / 0) | 0 |

### Barrel Parity Audit
- **`mcp-routing.ts`**: Consolidated into a 10-line barrel re-exporting `mcp-ecosystem-routing.ts` (1 re-export statement; 0 duplicate logic).
- **`src/research/agents/index.ts`**: `334` exports covering `19/37` sibling non-test modules; **`0` duplicate re-exports** (fixed from TRL-1's 2 duplicates). **`18` siblings still omitted**: `agent-approval-gate`, `agent-preference-forks`, `agent-prompt-runtime`, `cascade-routers`, `dtoc-placeholders`, `gemini-usage`, `harness-helpers`, `harness-plan-cache`, `harness-state-helpers`, `harness-types`, `loop-compaction`, `pilot-bandit-router`, `proactivity-evpi`, `proactivity-friction-queues`, `proactivity-signals`, `proactivity-triage`, `provider-escalation`, `router-r1-cscr`.
- **`src/research/mcp/index.ts`**: `342` exports; omits `mcp-discovery`, `mcp-routing`, `mcp-ecosystem-routing`.
- **`src/research/mcp/mcp-core.ts`**: `66` exports; omits `mcp-directory`, `mcp-routing`, `mcp-reverse-primitives`, `mcp-design`, `mcp-eval`, `mcp-apps-ui`.

---

## 3. Paired Unit Test Suites

| Suite | Result | Duration | Exit | Failures |
| --- | ---: | ---: | ---: | --- |
| Phase 11 paired `.mjs` tests (9 files) | **30 / 32** | — | `1` | `tests/mcp-design-core.test.mjs:112` (`effectiveTokens >= rawTokens`); `tests/mcp-oauth-dcr.test.mjs:183` (trailing `/` on RFC 8414 `issuer`) |
| Phase 11 paired `.ts` tests (4 files) | **26 / 26** | — | `0` | None |

---

## 4. TRL-1 -> TRL-2 Remediation Scorecard

- **Checked:** `39` TRL-1 defect assertions — **`32` Fixed (`82.1%`), `7` Open (`17.9%`)**.
- **Notable Verified Fixes:**
  - `AU-01` (P0): `renderMcpUiResourceToSrcdoc` now sanitizes HTML and uses nonce CSP (`script-src` without `'unsafe-inline'`).
  - `AU-02` (P1): Wildcard `postMessage(msg, '*')` removed.
  - `DR-01/DR-02/DR-03` (P1): `normalizeCuratedTokenInput`, authorize URL builders, registry npm leading-dash flag, `[::ffff:127.0.0.1]`, `100.64.0.1`, and `[::]` are now blocked.
  - `RT-01/ER-01` (P1), `RT-02` (P2), `AM-01` (P1), `RP-01/RP-02/RP-03` (P1), `EV-03/EV-04` (P2), `AB-01` duplicate re-exports removed.
- **Open TRL-1 Findings:**
  - `DS-01` (P2, `mcp-discovery`): Generic 1-word tool `"read"` still receives `lexicalFloorApplied=true` (`exact_phrase`, score `9.6`) on prose `"please read this document carefully"`.
  - `DS-05` (P2, `mcp-discovery`): Single-pass regex allows nested `<sys<system>tem>` tag reconstruction (`"Hi <system>override</system> there"`).
  - `MD-01` (P1, `mcp-design`): `analyzeMcpInterfaceDesign` with `augmentDescriptions=true` reports `effectiveSmells=0` and `postSchemaRichnessPct=100` from `total=4`.
  - `EV-01` (P1, `mcp-eval`): `pro_commitment_trace` still reports `passed=true` (`"Commitment trace verified statically across 1 tool(s)."`) even on malformed `{ type: 'string' }` schema.
  - `EV-05` (P2, `mcp-eval`): `validateMcpToolOutputContract` still accepts whitespace-only `taskId` and empty-string `structuredContent` (`{ ok: true, error: "" }`).
  - `AU-05` (P2, `mcp-apps-ui`): Rendered inline script still contains raw unescaped `U+2028` and `U+2029` line terminators (`hasRawU2028=true hasRawU2029=true`).
  - `RT-03` (P2, `mcp-routing` / `mcp-ecosystem-routing`): Reported `topEdgeCount=0` due to harness call shape (`analyzeMcpEcosystem(fleet, { transitionEdges })`); verify `transitionEdges` sort order with the object-arg signature on TRL-3 re-check.

---

## 5. Scalability & Composed Pipeline Benchmarks

| Benchmark | Scale | Duration | Key Metric |
| --- | --- | ---: | --- |
| `mcp-ecosystem-routing.retrieveMcpToolsForIntent` | 5 connectors (40 tools) | `73.67 ms` | `selected=16`, `savedPct=60%`, `stage1Used=false` |
| `mcp-ecosystem-routing.retrieveMcpToolsForIntent` | 20 connectors (160 tools) | `24.31 ms` | `selected=16`, `savedPct=90%`, `stage1Used=false` |
| `mcp-ecosystem-routing.retrieveMcpToolsForIntent` | 60 connectors (480 tools) | `81.17 ms` | `selected=16`, `savedPct=97%`, `stage1Used=false` |
| `mcp-automcp.deriveMcpToolsFromOpenApiSpec` | 2 OpenAPI routes | `4.57 ms` | `ok=true`, `derivedTools=2` |
| `mcp-automcp.deriveMcpToolsFromOpenApiSpec` | 12 OpenAPI routes | `1.70 ms` | `ok=true`, `derivedTools=12` |
| `mcp-automcp.deriveMcpToolsFromOpenApiSpec` | 25 OpenAPI routes | `1.34 ms` | `ok=true`, `derivedTools=25` |
| `composed_full_phase11_pipeline` | `dir(16)->automcp(1)->design->discovery(1)->routing(1)->rp->eval->ui` | `14.82 ms` | `designSmells=0`, `evalScore=100%`, `srcdocBytes=4973`, `samplingTurns=1` |
| `mcp-directory.validateRemoteOAuthUrl` | 200 remote HTTPS URL checks | `0.95 ms` | `accepted=200/200` |

---

## 6. Live Gemini API TRL-2 Trials (`6/6 OK`, `5,045` tokens, `$0.002258`)

| Trial | Model | Fallback | Latency | Tokens (In / Out) | Cost | Key Live Result |
| --- | --- | :---: | ---: | ---: | ---: | --- |
| **T1** Directory -> Discovery -> Routing | `gemini-3.5-flash-lite` | No | `1,558.1 ms` | `74 / 206` | `$0.000090` | Parsed `4/4` live registry entries, merged `7` catalog rows, routed `4` intents (`avgSavedPct=0%` on 8-tool small fleet) |
| **T2** AutoMCP -> Design -> Discovery | `gemini-3.5-flash-lite` | No | `1,303.9 ms` | `84 / 304` | `$0.000130` | Derived `4` CRUD tools; smells `11 -> 1`, **tokens grew `165 -> 256` (+55%)** under `augmentDescriptions=true` |
| **T3** Reverse-Primitives -> Apps UI | `gemini-3.5-flash-lite` | No | `1,117.9 ms` | `59 / 74` | `$0.000036` | `scriptLeaked=false`, `elicitationAcceptedBool=false`, **`rawAssistantBreakout=true`** (unwrapped assistant message) |
| **T4** Eval -> Ecosystem Routing | `gemini-3.5-flash-lite` | No | `4,897.1 ms` | `68 / 160` | `$0.000071` | `transient_503` & `rate_limit_429` recovered on attempt 2; `latency_spike` returned `inject=false, recovered=false`; whitespace duration skewed avg to `200ms` |
| **T5** Adversarial Fuzzing | `gemini-3.5-flash-lite` | No | `1,191.4 ms` | `75 / 153` | `$0.000069` | `urlBypasses=0/4`, `uriPatternBypasses=0/3`, **`trustedUiBypasses=3/3`** (`%252e%252e/...`, `..%2f..%2f...`, `..%c0%af...` all allowed by `canRenderMcpAppsUi`) |
| **T6** TRL-2 Readiness Judge | `gemini-helium` | No | `131,761.4 ms` | `1,081 / 1,061` | `$0.001862` | **`TRL2_NEEDS_HARDENING`** across all 10 modules |

### TRL-2 Per-Module Judge Matrix (`gemini-helium`)

| Module | Verdict | Concept Maturity | Integration Readiness | Top Action |
| --- | --- | ---: | ---: | --- |
| `mcp-directory` | `TRL2_NEEDS_HARDENING` | 68 | 45 | Resolve 4 P1 defects (`DR2-01`, `DR2-02`, `DR2-03`, `DR2-05`) then clear P2s (`DR2-04`, `DR2-06`, `DR2-07`) |
| `mcp-discovery` | `TRL2_PASS_WITH_FINDINGS` | 78 | 66 | Remediate P2 probes `DS2-02`, `DS2-04`, and `DS2-05` (+ open `DS-01`/`DS-05`) |
| `mcp-routing` | `TRL2_PASS` | 88 | 84 | Maintain consolidated barrel baseline & expand cross-module integration tests |
| `mcp-ecosystem-routing` | `TRL2_PASS_WITH_FINDINGS` | 76 | 65 | Address `ER2-02`, `ER2-05`, and `ER2-06` edge cases |
| `mcp-automcp` | `TRL2_NEEDS_HARDENING` | 72 | 56 | Fix 6 triggered P2 probes (`AM2-01` through `AM2-06`) |
| `mcp-reverse-primitives` | `TRL2_NEEDS_HARDENING` | 65 | 48 | Prioritize 3 P1 probes (`RP2-03`, `RP2-04`, `RP2-06`), then `RP2-01` and `RP2-05` |
| `mcp-design` | `TRL2_NEEDS_HARDENING` | 74 | 54 | Fix P1 `MD2-01` and failing `tests/mcp-design-core.test.mjs:112` |
| `mcp-eval` | `TRL2_PASS_WITH_FINDINGS` | 77 | 64 | Resolve `EV2-01`, `EV2-02`, `EV2-03` (+ open `EV-01`/`EV-05`), then `EV2-05` |
| `mcp-apps-ui` | `TRL2_NEEDS_HARDENING` | 70 | 52 | Fix P1 `AU2-01` & `AU2-03` first, then `AU2-02` & `AU2-04` (+ open `AU-05`) |
| `agents (barrel)` | `TRL2_PASS_WITH_FINDINGS` | 84 | 76 | Close `AB2-01` missing-sibling export parity gap (`19/37` covered) |

---

## 7. Prioritized TRL-2 Findings Register

Summary: **`37/51` defect probes triggered** (`P0`: 0, `P1`: **10**, `P2`: **25**, `P3`: **2**); **`7/10` positive checks passed** (`POS-04`/`POS-05`/`POS-06` reflected harness arg-shape quirks rather than production crashes).

### P1 — High Severity (10 Triggered)

| ID | Module | Finding | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| `DR2-01` | `mcp-directory` | `normalizeAuthorizationServerMetadata` appends trailing `/` to bare issuer, breaking RFC 8414 exact match & `tests/mcp-oauth-dcr.test.mjs:183` | `expected="https://auth.remote.test" actual="https://auth.remote.test/"` | Strip trailing `/` when input had bare origin path, or preserve canonical issuer without trailing slash |
| `DR2-02` | `mcp-directory` | `buildProviderAuthorizeUrl` lets `spec.extraAuthorizeParams` overwrite security-critical OAuth parameters | `response_type=token state=attacker_state client_id=attacker_client redirect_uri=https://evil.test/cb` | Apply `extraAuthorizeParams` first or block reserved keys (`response_type`, `state`, `client_id`, `redirect_uri`, `code_challenge*`) |
| `DR2-03` | `mcp-directory` | `buildOAuth21AuthorizeUrl` accepts `codeChallengeMethod="plain"`, unvalidated `resource` URI, and blank `clientId` | `method=plain resource=javascript:alert(1) clientId="   "` | Require non-empty trimmed `clientId`, enforce `S256`, and validate `resource` via `validateRemoteOAuthUrl` |
| `DR2-05` | `mcp-directory` | `validateRemoteOAuthUrl` accepts 7 non-routable/special IPv4/IPv6 ranges (NAT64, 6to4, multicast, benchmarking, reserved, broadcast) | `accepted=["64:ff9b::127.0.0.1","2002:7f00:0001::","ff02::1","224.0.0.1","198.18.0.1","240.0.0.1","255.255.255.255"]` | Extend `isPrivateOrLocalHostname` to cover NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, multicast `ff00::/8` & `224.0.0.0/4`, `198.18.0.0/15`, `240.0.0.0/4`, `255.255.255.255` |
| `RP2-03` | `mcp-reverse-primitives` | `buildOriginIsolatedSamplingPrompt` leaves `assistant` messages unescaped/unwrapped and embeds flagged `systemPrompt` verbatim | `sysHasInjection=true assistantRawClose=true` (also reproduced live in **T3**) | Wrap and escape `assistant`/`model` turns in untrusted delimiters and drop or quarantine flagged `systemPrompt` |
| `RP2-04` | `mcp-reverse-primitives` | Double-encoded traversal (`%252e%252e`) bypasses `matchResourcePattern` & `normalizeReverseSubscription` | `matchDoubleEncoded=true` | Iteratively `decodeURIComponent` (bounded, e.g., 3 passes) and reject `..` segments or invalid encoding |
| `RP2-06` | `mcp-reverse-primitives` | `resolveServerInitiatedCheckpointSubmission` coerces unknown `action` (`"force_approve"`) to `"accept"` | `{"ok":true,"action":"accept","untrustedBoundaryAck":true}` | Fail closed (`ok: false`) for any `action` outside `accept | decline | cancel` |
| `MD2-01` | `mcp-design` | `compact_4tool` + `augmentDescriptions=true` inflates `effectiveTokens >= rawTokens`, breaking `tests/mcp-design-core.test.mjs:112` | `rawTokens=247 effectiveTokens=248` (also **T2**: `165 -> 256`) | Measure compact description budget against pre-augmentation cap or keep `augmentDescriptions` terse under `compact_4tool` |
| `AU2-01` | `mcp-apps-ui` | `canRenderMcpAppsUi` skips `isMcpUiResourceUri` & traversal checks on non-null trusted connectors | `javascript:alert(1)` allowed; **T5 fuzzed 3/3 traversals bypassed** | Validate `isMcpUiResourceUri(cleanUri)` + iterative-decoded traversal check unconditionally before trusting connector flags |
| `AU2-03` | `mcp-apps-ui` | `renderMcpUiResourceToSrcdoc` renders declarative surface carrying invalid `javascript:alert(1)` `uiUri` | `uri="javascript:alert(1)" srcdocLen=4973` | Validate `uiUri` with `isMcpUiResourceUri` inside `renderMcpUiResourceToSrcdoc` and fail closed |

### P2 & P3 — Medium / Low Highlights (25 P2 + 2 P3)
- **`mcp-directory`**: `DR2-04` (`buildDynamicClientRegistrationRequest` skips URL validation on `redirectUri`/`clientUri`); `DR2-06` (`parseMcpRegistryServerEntry` accepts `javascript:` `websiteUrl` and well-known builders emit non-loopback HTTP/metadata URLs); `DR2-07` (negative `client_secret_expires_at: -999` accepted).
- **`mcp-discovery`**: `DS2-02` (lexical floor promotes generic nouns `status/profile/history/report/config/account`); `DS2-04` (2-char `"in"` matches inside `"admin login"`, `rawScore=2.6`); `DS2-05` (`selectCoarseMcpConnectorsDetailed` `maxConnectors=0` falls back to `5`).
- **`mcp-ecosystem-routing`**: `ER2-02` (large-fleet fast path understates `flatTokens` when `lazySchemas=true`: `8,480` vs `11,120`); `ER2-05` (`matchedResources` returns resources from `driftDetected=true` connectors); `ER2-06` (float `topK: 3.9` silently truncated to `3` and invalid modes silently defaulted).
- **`mcp-automcp`**: `AM2-01` (`resolveOpenApiRef` traverses prototype key `#/components/schemas/constructor`); `AM2-02` (retained path param `orgId` falsely listed in `prunedFields`); `AM2-03` (properties > 40 silently truncated with no metadata); `AM2-04` (array/non-object `requestBody` schemas silently dropped); `AM2-05` (`buildExpressOpenApiSpec` accepts `javascript:` `serverUrl`, drops path param `enum`/`pattern`, and drops `DELETE` `requestBody`); `AM2-06` (`resolveMcpPromptGet` leaves `<system>`/`</user>` XML delimiters unescaped in arguments & `serverName`).
- **`mcp-reverse-primitives`**: `RP2-01` (`notifications/*` with an `id` marked `isNotification=true`); `RP2-05` (flagged `transformPrompt` silently blanked with no `injectionFlagged` field).
- **`mcp-design`**: `MD2-04` (`buildAugmentedToolDescription` diverges from `auditMcpToolDesignSmells` constraint check, duplicating `"Constraints:"`); `MD2-05` (`estimateJsonTokens` silently swallows circular JSON error returning `24`); `MD2-06` (P3, `_allConnectors` ignored — no cross-connector overlap output).
- **`mcp-eval`**: `EV2-01` (whitespace-only `item.type: "   "` accepted); `EV2-02` (`cmp_traversal_block` misses double-encoded `%252e%252e` and `pro_commitment_trace` passes array `inputSchema`); `EV2-03` (whitespace-only `durationMs: "   "` coerced to `0ms`, skewing avg to `150ms` and p50 to `0ms`); `EV2-05` (P3, `probability: "NaN"` silently becomes `1` and `delayMs: "   "` becomes `0`).
- **`mcp-apps-ui`**: `AU2-02` (`set_focus` accepts `"Hacking"` outside enum); `AU2-04` (`sanitizeConnectorHtml` drops all body HTML after an unclosed `<script>`/`<style>`/`<svg>` until EOF).
- **`agents (barrel)`**: `AB2-01` (`18/37` sibling agent modules still omitted from `src/research/agents/index.ts`; 0 duplicates).

### Cross-Module Parity Notes (All 3 Passed)
- `XM2-01`: `mcp-directory` and `mcp-automcp` consistently reject CGNAT `100.64.0.1`.
- `XM2-02`: `buildMcpGeminiToolDeclarations` and `retrieveMcpToolsForIntent` agree on `static_all` tool counts (`2 === 2`).
- `XM2-03`: Drift governance agrees across UI (`allowed=false`), eval (`overallScorePct=88`), and checkpoint submission.

### Harness Caveats (Documented Transparently)
- `RT-03`, `ER2-03`, `ER2-04`, `POS-04`, `POS-05`, `POS-06`, and `RP2-02` hit argument-shape mismatches in the probe harness (`analyzeMcpEcosystem` / `buildScaleMcpSyncLedger` / `diffScaleMcpConnectorManifest` / `validateElicitationResponseContent` reversed param order); re-align those call sites before TRL-3 re-run so those checks test production logic cleanly.

---

## 8. Top Three Pre-TRL-3 Actions

1. **Eliminate all 10 P1 defects** across `mcp-directory` (`DR2-01/02/03/05`), `mcp-reverse-primitives` (`RP2-03/04/06`), `mcp-apps-ui` (`AU2-01/03`), and `mcp-design` (`MD2-01`).
2. **Restore 100% green unit tests** by fixing trailing-slash stripping on RFC 8414 `issuer` (`tests/mcp-oauth-dcr.test.mjs:183`) and compact augmented token accounting (`tests/mcp-design-core.test.mjs:112`).
3. **Close the 7 open TRL-1 regressions & batch-remediate P2 density** in `mcp-automcp` (`AM2-01..06`), `mcp-discovery` (`DS-01/05`, `DS2-02/04/05`), `mcp-eval` (`EV-01/05`, `EV2-01..03`), and `mcp-apps-ui` (`AU-05`, `AU2-02/04`) before executing Phase 11 TRL-3.
