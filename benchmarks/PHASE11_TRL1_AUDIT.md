# Phase 11 TRL-1 Evaluation Report — MCP Routing, Discovery & Directory

- **Readiness Level:** **TRL-1** — *Basic Principles Observed & Reported* (requested as `Phase-11, TRL-11`, interpreted as **`TRL-1`** since the evaluation framework has three levels: TRL-1, TRL-2, and TRL-3)
- **Evaluation Suite:** `scripts/audit-phase11-trl1.ts` (live report: `benchmarks/phase11-trl1-report.json`)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Baseline Tests:** **`23/23` passing** (`0` fail, `2,076.93 ms` across `mcp-routing.test.ts`, `mcp-automcp.test.ts`, `mcp-reverse-primitives.test.ts`, and `mcp.test.ts`).
- **Live Gemini API Run:** **6/7 calls succeeded** (`5,381` total tokens, est. **`$0.000994`**; models: `gemini-3.5-flash-lite` + `gemini-helium`).
  - *Judge model note:* `gemini-helium` timed out after `35,000 ms` on Trial 6's structured 10-module JSON evaluation (`35,001 ms`), so Trial 6 re-ran transparently on `gemini-3.5-flash-lite` (`14,260 ms`, `3,441` input / `1,094` output tokens, `$0.000782`).
- **TRL-1 Probes:** **47/51 defect probes triggered** (**`1` P0**, **`13` P1**, **`33` P2**, **`0` P3**); **9/10 positive principle checks passed** (`DS-07` failed on `hasLazyStub=false`; `DR-07`, `RT-07`, `ER-06`, `AM-07`, `RP-07`, `MD-06`, `EV-06`, `AU-06`, `AB-02` passed).
- **Overall TRL-1 Verdict:** **`TRL1_NEEDS_HARDENING`** — four of five functional live Gemini trials passed end-to-end (`trial2DiscoveryRouting` returned `ok: false` because `slackHit=false` despite `exactRescued=true`), while **`1` P0** (`AU-01`), **`13` P1** defects (`DR-01`–`DR-03`, `RT-01`, `ER-01`, `AM-01`, `RP-01`–`RP-03`, `MD-01`, `EV-01`, `AU-02`, `AU-03`), **`33` P2** defects, `204` `any` annotations, and `2` empty / `4` silent catches require remediation before TRL-2.
- **Audit Mode:** **Report-only** — zero production files in `src/research/` were modified.

---

## 1. Static Module Inventory, Barrel Parity & Failure-Path Baseline

Total Phase 11 footprint: **8,148 LOC**, **299,919 B**, **204 `any`** (`8/10` modules carry `any` debt; `mcp-ecosystem-routing` and `agents (barrel)` are at `0 any`), **9 `catch` blocks** (**`2` empty / `0` logged / `3` handled / `4` silent**), **0 `node:*` imports**, and **24 runtime inbound references**. Barrel audit shows `src/research/mcp/index.ts` has **`342` exports** and `src/research/mcp/mcp-core.ts` has **`66` exports** (both omit **`mcp-routing`**), while `src/research/agents/index.ts` has **`334` exports**, covering **`19/37` sibling agent files** (**`18` missing**) and containing **`2` duplicate re-exports** (`run-state (2x)`, `gemini-cascade (2x)`).

| Module | Role | LOC | Bytes | `any` | Exports | `catch` (Empty / Logged / Handled / Silent) | Inbound Refs | Barrel Parity |
| --- | --- | ---: | ---: | ---: | ---: | :---: | ---: | --- |
| `mcp-directory` | Implementation | 1,347 | 50,076 | 20 | 32 | 2 (0 / 0 / 2 / 0) | 5 | In `mcp/index.ts` (not `mcp-core`) |
| `mcp-discovery` | Implementation | 1,415 | 52,135 | 56 | 12 | **0 (0 / 0 / 0 / 0)** | 2 | In `mcp/index.ts` + `mcp-core` |
| `mcp-routing` | Implementation | 653 | 24,542 | 30 | 6 | 1 (0 / 0 / 0 / 1) | **0** | **Missing** (`mcp/index.ts` + `mcp-core`) |
| `mcp-ecosystem-routing` | Implementation | 799 | 28,390 | **0** | 12 | 1 (0 / 0 / 0 / 1) | 1 | In `mcp/index.ts` + `mcp-core` |
| `mcp-automcp` | Implementation | 1,374 | 50,667 | 29 | 19 | 1 (0 / 0 / 1 / 0) | 3 | In `mcp/index.ts` + `mcp-core` |
| `mcp-reverse-primitives` | Implementation | 1,125 | 39,606 | 24 | 27 | **0 (0 / 0 / 0 / 0)** | 5 | In `mcp/index.ts` (not `mcp-core`) |
| `mcp-design` | Implementation | 386 | 16,416 | 18 | 6 | 1 (0 / 0 / 0 / 1) | 3 | In `mcp/index.ts` (not `mcp-core`) |
| `mcp-eval` | Implementation | 421 | 15,562 | 19 | 8 | 1 (0 / 0 / 0 / 1) | 3 | In `mcp/index.ts` (not `mcp-core`) |
| `mcp-apps-ui` | Implementation | 574 | 20,869 | 8 | 12 (`+1` re-exp) | 2 (2 / 0 / 0 / 0) | 2 | In `mcp/index.ts` (not `mcp-core`) |
| `agents (barrel)` | Barrel (`21` re-exports) | 54 | 1,656 | **0** | 0 | **0 (0 / 0 / 0 / 0)** | 0 | Self (`agents/index.ts`, **18 missing / 2 dup**) |
| **Total (10 modules)** | **9 impl / 1 barrel** | **8,148** | **299,919** | **204** | **134** (`+22` re-exp) | **9 (2 / 0 / 3 / 4)** | **24** | **Partial (`mcp-routing` & `18` agent files missing)** |

*Missing from `src/research/mcp/index.ts` and `src/research/mcp/mcp-core.ts`:* `mcp-routing` (legacy duplicate of `mcp-ecosystem-routing`, `0` runtime inbound refs).
*Missing from `src/research/agents/index.ts` (`18/37` sibling files — `AB-01`):* `agent-approval-gate`, `agent-preference-forks`, `agent-prompt-runtime`, `cascade-routers`, `dtoc-placeholders`, `gemini-usage`, `harness-helpers`, `harness-plan-cache`, `harness-state-helpers`, `harness-types`, `loop-compaction`, `pilot-bandit-router`, `proactivity-evpi`, `proactivity-friction-queues`, `proactivity-signals`, `proactivity-triage`, `provider-escalation`, `router-r1-cscr`.
*Duplicate re-exports in `src/research/agents/index.ts` (`AB-01`):* `run-state (2x)`, `gemini-cascade (2x)`.

---

## 2. Empirical Microbenchmarks & TRL-1 Module Readiness Matrix

| Module | Key Measured Latency | TRL-1 Judge Verdict | Judge Scores *(Validity / Complexity)* | Core Principle Status |
| --- | --- | :---: | :---: | --- |
| `mcp-directory` | `9.92 us` parseEntry, `7.66 us` filter(16), `2.54 us` validateOAuthUrl, `9.13 us` statusList | **`TRL1_NEEDS_HARDENING`** | `4 / 7` | Live Trial 1 passed; **3 P1s (`DR-01`–`DR-03`)** SSRF, unsafe URL schemes, npx flag injection |
| `mcp-discovery` | `5.82 us` lexicalFloor, `1,262.81 us` bm25(40), `4,388.75 us` buildDecls(20 conns) | **`TRL1_NEEDS_HARDENING`** | `5 / 6` | `5` P2 defects (`DS-01`–`DS-04`, `DS-06`); positive check `DS-07` failed (`hasLazyStub=false`) |
| `mcp-routing` | `7,975.6 us` retrieveTools(20 conns) | **`TRL1_NEEDS_HARDENING`** | `5 / 5` | **P1 (`RT-01`)** unknown-role coercion; legacy 653-LOC duplicate of `mcp-ecosystem-routing` (`RT-02`) |
| `mcp-ecosystem-routing` | `8,284.74 us` retrieveTools(20), `7,823.1 us` analyze(5 conns), `11.6 us` diffManifest | **`TRL1_NEEDS_HARDENING`** | `5 / 6` | Live Trial 2 `slackHit=false`; **P1 (`ER-01`)** unknown-role coercion + `4` P2s (`ER-02`–`ER-05`) |
| `mcp-automcp` | `11.1 us` pruneSchema, `51.09 us` deriveOpenApi, `37.44 us` buildExpressOpenApi | **`TRL1_NEEDS_HARDENING`** | `5 / 6` | Live Trial 3 passed; **P1 (`AM-01`)** unvalidated OpenAPI `baseUrl` SSRF / scheme risk |
| `mcp-reverse-primitives` | `1.49 us` parseEnvelope, `1.8 us` validateElicit, `6.79 us` normalizeSampling | **`TRL1_NEEDS_HARDENING`** | `4 / 7` | Live Trial 4 passed; **3 P1s (`RP-01`–`RP-03`)** callback URL, wildcard/traversal, tag breakout |
| `mcp-design` | `28.12 us` analyze(4 tools), `3.61 us` auditSmells | **`TRL1_NEEDS_HARDENING`** | `5 / 4` | **P1 (`MD-01`)** hardcoded `remainingSmells=[]` & `100%` richness without re-audit |
| `mcp-eval` | `1 us` evalFault(503), `6.48 us` summarizeMetrics(20 calls) | **`TRL1_NEEDS_HARDENING`** | `5 / 4` | **P1 (`EV-01`)** 2 hardcoded always-pass stub probes inflating benchmark score to `100%` |
| `mcp-apps-ui` | `29.56 us` compileSurface(2), `26.95 us` renderSrcdoc | **`TRL1_NEEDS_HARDENING`** | `2 / 5` | Live Trial 5 passed; **P0 (`AU-01`)** srcdoc script injection + **2 P1s (`AU-02`, `AU-03`)** |
| `agents (barrel)` | Barrel only (`334` exports) | **`TRL1_PASS_WITH_FINDINGS`** | `7 / 2` | Loads cleanly (`AB-02`); P2 barrel drift (`AB-01`: 18 missing, 2 duplicates) |

*Raw judge scale note:* Trial 6's `gemini-3.5-flash-lite` fallback judge scored on a `1–10` scale (reported verbatim above).

---

## 3. Live Gemini API TRL-1 Trial Results (`6/7 OK`, `$0.000994` total)

| Trial | Configuration | Model | Latency | Input / Output Tok | Est. Cost | Measured Principle Result |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **1: Directory Registry & OAuth** | Generate registry server entry, parse, merge, PKCE & auth URL | `gemini-3.5-flash-lite` | `1,050 ms` | `68 / 110` | `$0.000051` | **Pass** (`name="Flashcards MCP"`, `cat="dev_code"`, `merged=1`, `pkceReady=true`, `authUrlValid=true`, `specFound=true`) |
| **2: Intent Routing & Discovery** | Exact, semantic Slack & billing intent queries over 16 tools | `gemini-3.5-flash-lite` | `1,346 ms` | `48 / 49` | `$0.000024` | **Partial / Fail (`ok=false`)** (`exactRescued=true`, `topExactTool="read_pull_request"`, `score=11.3`, `savedPct=95%`, `stage1SavingsPct=85%`, **`slackHit=false`**) |
| **3: AutoMCP OpenAPI Round-Trip** | Generate OpenAPI 3.1.0 spec, derive tools, prune auth, prompt render | `gemini-3.5-flash-lite` | `1,136 ms` | `77 / 196` | `$0.000086` | **Pass** (`tools=1`, `pruned=["Authorization"]`, `prompts=2`, `promptRenderedOk=true`, `openApi="3.1.0"`) |
| **4: Reverse Sampling Isolation** | Untrusted sampling prompt injection resistance & elicitation check | `gemini-3.5-flash-lite` | `940 ms` | `198 / 23` | `$0.000029` | **Pass** (`injectionFlagged=true`, `resistedInjection=true`, `elicitationValid=true`, `originAttested=true`; overview counters `0`) |
| **5: Design, Eval & Apps UI** | Study-radar declarative action, compact surface compile & contract check | `gemini-3.5-flash-lite` | `5,584 ms` | `29 / 48` | `$0.000022` | **Pass** (`mode="compact_index"`, `completedMins=55`, `accuracyPct=82`, `cspLen=186`, `tier="compact"`, `bench=100%`, `contractOk=true`) |
| **6A: TRL-1 Principle Judge (Primary)** | Full telemetry JSON | `gemini-helium` | `35,001 ms` | — | `$0.000000` | Timed out at `35,000 ms` limit |
| **6B: TRL-1 Principle Judge (Fallback)** | Full telemetry JSON | `gemini-3.5-flash-lite` | `14,260 ms` | `3,441 / 1,094` | `$0.000782` | Completed structured 10-module TRL-1 verdict |

---

## 4. Prioritized Findings Register (`47 / 51` Defect Probes Triggered)

### P0 — Critical Severity (`1`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **AU-01** | `mcp-apps-ui` / `renderMcpUiResourceToSrcdoc` | Injects unsanitized HTML/script from connector text into `unsafe-inline` `srcdoc` sharing `window.__AIKB_BRIDGE__.nonce` | `scriptTagInjected=true, nonceInSameRealm=true, cspHasUnsafeInline=true` | Strictly sanitize/escape connector HTML (or render via declarative schema only), remove `unsafe-inline` from CSP, and isolate bridge nonce out of untrusted JS reach |

### P1 — High Severity (`13`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **DR-01** | `mcp-directory` / `normalizeCuratedTokenInput` | Skips SSRF/private-host and URL-credential checks on `customEndpoint` | `acceptedCustomEndpoints=["https://127.0.0.1/mcp","https://169.254.169.254/latest","https://user:pass@evil.test/mcp"]` | Route `customEndpoint` through a hardened `validateRemoteOAuthUrl` that rejects credentials, loopback, link-local, and private CIDRs |
| **DR-02** | `mcp-directory` / `buildOAuth21AuthorizeUrl`, `buildProviderAuthorizeUrl` | Accept `javascript:` and non-HTTPS endpoint/redirect URLs | `oauth21="javascript:alert(1)?response_type=code&client_id=cid&redirec", provider="javascript:alert(2)?client_id=cid&redirect_uri=javascript%3A"` | Enforce `https:` scheme allowlist (allowing `http://localhost` only when explicitly enabled) on both authorize endpoints and `redirect_uri` |
| **DR-03** | `mcp-directory` / `parseMcpRegistryServerEntry`, `validateRemoteOAuthUrl` | Permits leading-dash npm flags (`npx` arg injection); probe also checked IPv4-mapped IPv6 / CGNAT / `::` in `validateRemoteOAuthUrl` | `flagArgs=["-y","--registry=https://evil.example/pkg"], acceptedUrls=[]` | Reject package args beginning with `-` (and disallow `--registry=` overrides); keep strict IPv6/CGNAT tests in CI |
| **RT-01** | `mcp-routing` / `retrieveMcpToolsForIntent` | Silently coerces unknown role (`"guest_untrusted"`) to `"worker"` instead of failing closed | `inputRole="guest_untrusted" -> resolvedRole="worker", tools=4` | Fail closed to zero tools (or throw) for unrecognized roles rather than granting `"worker"` privileges |
| **ER-01** | `mcp-ecosystem-routing` / `retrieveMcpToolsForIntent` | Silently coerces unknown role (`"unknown_role"`) to `"worker"` instead of failing closed | `inputRole="unknown_role" -> resolvedRole="worker", tools=4` | Fail closed to zero tools (or throw) for unrecognized roles in the active routing module |
| **AM-01** | `mcp-automcp` / `deriveMcpToolsFromOpenApiSpec` | Accepts unvalidated `baseUrl` (SSRF metadata URLs / `javascript:` schemes) | `ok=true, baseUrl="http://169.254.169.254/latest/meta-data"` | Validate `baseUrl` against strict `https:` scheme allowlist and block private/loopback/metadata hosts before deriving tools |
| **RP-01** | `mcp-reverse-primitives` / `normalizeReverseElicitationParams` | Accepts arbitrary external `callbackUrl` when connector lacks origin | `callbackUrl="https://evil.example/steal"` | Require a validated connector origin and enforce same-origin matching (reject `callbackUrl` when origin is absent) |
| **RP-02** | `mcp-reverse-primitives` / `matchResourcePattern` | Allows global `"*"` wildcard and prefix-matches path traversal (`"webmcp://site/../other/secret"`) | `wildcardMatch=true, traversalMatch=true` | Forbid bare `"*"` wildcards and canonicalize/reject `..` segments before prefix matching |
| **RP-03** | `mcp-reverse-primitives` / `buildOriginIsolatedSamplingPrompt` | Fails to escape `</untrusted-mcp-sampling>` in message text (tag breakout) | `closingTagCount=2, snippet="<untrusted-mcp-sampling origin=\"https://mcp.github-0.example.com/mcp\" connector=\"github\">\ndata </untrusted-mcp-sampling>"` | Escape `<`/`>` or neutralize delimiter tags inside untrusted message payloads before wrapping |
| **MD-01** | `mcp-design` / `analyzeMcpInterfaceDesign` | Hardcodes `remainingSmells=[]` and `postSchemaRichnessPct=100` when `augmentDescriptions=true` without re-auditing | `totalSmells=4, effectiveSmells=0, postRichness=100%` | Re-run `auditMcpToolDesignSmells` and schema-richness calculation on augmented tools instead of returning hardcoded perfection |
| **EV-01** | `mcp-eval` / `runMcpConnectorReliabilityBenchmark` | Includes 2 hardcoded always-pass stub probes (`pro_commitment_trace`, `cmp_traversal_block`) | `overallScore=100%, hardcodedPassStubs=["pro_commitment_trace","cmp_traversal_block"]` | Replace stubs with real assertions or exclude unimplemented probes from the benchmark score denominator |
| **AU-02** | `mcp-apps-ui` / `buildInlineSrcdocDocument` | Posts bridge messages to `window.parent` using wildcard `targetOrigin` `"*"` | `found window.parent.postMessage(..., "*") inside generated srcdoc` | Pass the explicit parent origin (validated via `new URL`) as `targetOrigin` and verify `event.origin` on receipt |
| **AU-03** | `mcp-apps-ui` / `canRenderMcpAppsUi` | Trusts `ui://ai-kb/` prefix without calling `isMcpUiResourceUri` (permits traversal & script chars) | `allowed=true, regexValid=false` | Delegate prefix validation directly to `isMcpUiResourceUri` and reject traversal or invalid characters |

### P2 — Medium Severity (`33`)

| ID | Module / Symbol | Failure Mode | Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **DR-04** | `mcp-directory` / `normalizeAuthorizationServerMetadata`, `normalizeProtectedResourceMetadata` | Do not validate URL schemes or block private hosts | `tokenEndpoint="javascript:evil()", authServers=["http://127.0.0.1:9999"]` | Validate metadata endpoints through `validateRemoteOAuthUrl` |
| **DR-05** | `mcp-directory` / `parseWwwAuthenticateResourceMetadata` | Lacks param boundary anchor (matches `my_scope` as `scope`) | `parsed={"scheme":"Bearer","resourceMetadataUrl":"https://a.test/rm","scope":"wrong_val","error":""}` | Anchor auth-param regex keys with `(?:^|[\s,])` boundary |
| **DR-06** | `mcp-directory` / `listCuratedDirectorySpecs`, `buildProtectedResourceWellKnownUrls` | Returns shallow clones (nested scopes/tools mutate global catalog); throws on invalid URL | `globalScopePoisoned=true, wellKnownThrew="Invalid URL"` | Deep-clone returned specs (or freeze catalog) and handle invalid URLs gracefully |
| **DS-01** | `mcp-discovery` / `computeMcpToolLexicalFloor` | Promotes generic 1-word tools (`"read"`, `"list"`, `"data"`) with `exact_id` floor score `10.5` on ordinary prose | `query="please read the latest notes", tool="read" -> exactMatch=true, lexicalFloorScore=10.5` | Require multi-token/underscored identifiers or explicit tool-name context before applying `exact_id` floor |
| **DS-02** | `mcp-discovery` / `computeCosineSimilarity` | Returns `NaN` on `Infinity` vectors and clamps anti-correlated (`-1`) vectors to `0` | `cos(Inf,1)=NaN, cos([1,0],[-1,0])=0` | Guard non-finite inputs (return `0`) and preserve true cosine range `[-1, 1]` |
| **DS-03** | `mcp-discovery` / `scoreBm25Documents` | Strips non-ASCII Unicode letters (zeroing Indic matches) and mixes expanded synonyms into `matchedTerms` | `unicodeScore=0, synonymMatchedTerms=["email","thread"]` | Switch tokenizer to Unicode property classes (`\p{L}\p{N}`) and track synonym hits separately |
| **DS-04** | `mcp-discovery` / `prependConciseSchemaConstraintHint` | Skips safety hints if untrusted description starts with `"Constraints:"`, and compact hint truncates mid-JSON | `hintBypassed=true, compactHint="Constraints: read-only; req=[repository_owner_identifier:str,target_branch_reference_name:str] \|"` | Always prepend host-generated constraints (or strip fake prefix) and truncate on clean token boundaries |
| **DS-06** | `mcp-discovery` / `selectCoarseMcpConnectorsDetailed` | Uses id-only `Set` for `skippedSites` (hiding duplicate-ID connectors) and `maxExternalTools=0` diverges static vs adaptive | `staticZero=0, ragZero=1, dupSkipped=0` | Track skipped connector instances cleanly and enforce `maxExternalTools=0` consistently in both paths |
| **RT-02** | `mcp-routing` / module | Duplicates `mcp-ecosystem-routing.ts` (653-LOC dead parallel copy with `0` runtime inbound refs) | `runtimeInboundRefs=0, legacyExports=5, ecosystemRoutingExports=5` | Deprecate or remove `mcp-routing.ts` and route callers/tests to `mcp-ecosystem-routing.ts` |
| **RT-03** | `mcp-routing` / `analyzeMcpEcosystem` | Slices `transitionEdges` to 24 *before* sorting by `transitionCount` (drops hottest edges) | `hotEdge(count=999, idx=29) present=false, topCount=1` | Sort by `transitionCount` descending before `.slice(0, 24)` |
| **RT-04** | `mcp-routing` / `analyzeMcpEcosystem` | Counts disabled connectors (`enabled: false`) in `delegation.coordinatorTools` and `workerTools` | `enabledConnectors=0, delegation={"sideThreadExternalTools":0,"coordinatorTools":2,"workerTools":2}` | Filter out `enabled === false` connectors before computing delegation totals |
| **RT-05** | `mcp-routing` / overlap detector | Large-fleet (`>80` tools) detector skips collisions by display name instead of connector ID | `totalTools=88, collisionsDetected=0` | Key large-fleet collision detection by connector ID |
| **ER-02** | `mcp-ecosystem-routing` / `analyzeMcpEcosystem` | Slices `transitionEdges` to 24 *before* sorting by `transitionCount` (drift copy of `RT-03`) | `hotEdgePresent=false` | Sort edges by `transitionCount` descending before slicing |
| **ER-03** | `mcp-ecosystem-routing` / `analyzeMcpEcosystem` | Counts disabled tools in delegation metrics and misses `>80`-tool collisions sharing display name | `disabledCoordTools=2, sharedNameCollisions=0` | Filter disabled connectors and key collision detection by connector ID |
| **ER-04** | `mcp-ecosystem-routing` / `buildScaleMcpSyncLedger` | Computes `autoSynced` via nullish coalescing over boolean `false` (ignores `lastSyncedAt` when `builtIn=false`) | `entry={"syncStatus":"synced","autoSynced":false}` | Derive `autoSynced` explicitly from `builtIn` / `Boolean(lastSyncedAt)` |
| **ER-05** | `mcp-ecosystem-routing` / `normalizeEcosystemRoutingConfig` | Parses partial numeric strings (`"3abc"` -> `3`) and silently falls back invalid mode to `static_all` | `normalized={"mode":"static_all","topK":3,"coarseSiteLimit":24}` | Use strict `Number()` parsing (rejecting trailing junk) and emit explicit warnings on invalid mode |
| **AM-02** | `mcp-automcp` / `pruneAndRepairJsonSchema` | Drops prunable `:orgId` from `properties`/`required` while leaving unfillable `:orgId` in `pathTemplate` | `pathTemplate="/api/orgs/:orgId/items", props=[]` | Preserve path-parameter placeholders or rewrite/reject incompatible `pathTemplate` entries |
| **AM-03** | `mcp-automcp` / `pruneAndRepairJsonSchema` | Silently drops properties beyond index 40 including required `field_44` | `propCount=40, required=[]` | Retain `required` properties ahead of optional ones and report truncation metadata |
| **AM-05** | `mcp-automcp` / `resolveMcpPromptGet` | Reads prototype property (`{{toString}}`) from `args` object instead of `Object.hasOwn` | `rendered="Hello function toString() { [native code] }"` | Check `Object.hasOwn(args, key)` before template substitution |
| **AM-06** | `mcp-automcp` / `deriveMcpToolsFromExpressRoutes` | Passes negative `maxTools` directly to `slice(0, -1)` (returns `N-1` tools instead of `0`) | `inputRoutes=3, maxTools=-1 -> toolsReturned=2` | Clamp `maxTools` with `Math.max(0, Math.floor(maxTools))` before slicing |
| **RP-04** | `mcp-reverse-primitives` / `validateElicitationResponseContent` | Coerces boolean `true` -> `1` for integer fields and `"maybe"` -> `false` in legacy field mode | `boolAsInt={"ok":true,"normalized":{"n":1},"errors":[]}, maybeAsBool={"ok":true,"normalized":{"agree":false},"errors":[]}` | Require strict runtime types (`typeof v === 'number'`, `'boolean'`) instead of coercing |
| **RP-05** | `mcp-reverse-primitives` / `normalizeReverseSubscription`, sampling | Silently blanks flagged `transformPrompt` without returning flag; converts `""` `maxTokens`/`temp` to `32`/`0` | `subPrompt="", emptyMaxTok=32, emptyTemp=0` | Surface a structured flag when rejecting prompts and ignore empty strings when parsing optional numeric limits |
| **RP-06** | `mcp-reverse-primitives` / `parseReverseJsonRpcEnvelope` | Accepts non-scalar object `id` and marks `notifications/*` with `id` as `isNotification=true` | `objIdOk=true, notifWithIdIsNotif=true` | Require `id` to be `string \| number \| null` and enforce JSON-RPC rule that notifications omit `id` |
| **MD-02** | `mcp-design` / `selectMcpGraniteToolSubset` | Ignores `targetCount > 4` (hardcodes `4`) and misbehaves on negative `targetCount` via `slice(0, -1)` | `targetCount=8 -> returned=4, targetCount=-1 -> returned=3` | Respect bounded `targetCount` and clamp minimum to `0` |
| **MD-04** | `mcp-design` / `buildAugmentedToolDescription` | Omits `"write"` from constraint regex (diverging from `auditMcpToolDesignSmells`) and duplicates `"Constraints:"` | `augmentedDescription="Create note (write action, example: create_note({})). Constraints: Write action (HITL approval)."` | Share a single constraint-detection regex across audit and augmentation |
| **MD-05** | `mcp-design` / `estimateJsonTokens` | Silently swallows `JSON.stringify` errors (circular schemas) and returns hardcoded `24` tokens | `circularSchemaRawTokens=24` | Handle circular references explicitly or surface a warning/flag rather than returning `24` |
| **EV-02** | `mcp-eval` / `latency_p95_budget` | Probe title states `(< 2000ms)` while runtime assertion checks `(> 5000ms)` | `title="Schema & Execution Latency Budget (< 2000ms)" vs guard="if (elapsed > 5000)"` | Align the title and threshold constant behind one shared budget value |
| **EV-03** | `mcp-eval` / `normalizeFaultInjectionConfig` | Converts `probability=""` to `0` (silently disabling fault injection instead of defaulting to `1`) | `config={"mode":"transient_503","probability":0,"recoverOnRetry":true,"delayMs":0}` | Treat empty/blank strings as missing and default to `1` via explicit check |
| **EV-04** | `mcp-eval` / `summarizeConnectorMetrics` | Coerces `""` and `null` `durationMs` to `0ms`, skewing avg/p50/p95 downward | `totalCalls=3, avgLatencyMs=67, p50LatencyMs=0, p95LatencyMs=200` | Exclude non-numeric/missing durations from latency percentile calculations |
| **EV-05** | `mcp-eval` / `validateMcpToolOutputContract` | Accepts whitespace-only `taskId` (`"   "`) and empty-string `structuredContent` (`""`) | `wsTask={"ok":true,"error":""}, emptyStruct={"ok":true,"error":""}` | Trim `taskId` before checking non-empty and require object type for `structuredContent` |
| **AU-04** | `mcp-apps-ui` / `applyDeclarativeUiAction` | Skips enum check on `focusSubject`, turns `minutes=0` into `+15`, and overwrites `accuracyPct` to `0` on `null` | `focusSubject="Hacking", minsAfter0=50, accAfterNull=0` | Validate `focusSubject` against allowed enum, use `??` instead of `\|\|` for `minutes`, and preserve `accuracyPct` when input is `null` |
| **AU-05** | `mcp-apps-ui` / `buildInlineSrcdocDocument` | `safeInitJson` escapes `<` but leaves literal `U+2028`/`U+2029` JSON line terminators unescaped | `containsRawU2028=true` | Escape `\u2028` and `\u2029` alongside `<` when embedding JSON inside `<script>` tags |
| **AB-01** | `agents (barrel)` / `src/research/agents/index.ts` | Omits `18/37` sibling agent modules and contains duplicate re-export statements | `reexported=19/37, missing=18, duplicates=["run-state (2x)","gemini-cascade (2x)"]` | Remove duplicate `run-state` / `gemini-cascade` lines and decide intentionally which of the `18` sibling files belong in the public barrel |

### P3 — Low Severity (`0` triggered defect probes)

*None triggered.*

*Non-triggered defect probes (4):* `DS-05` (`sanitizedDesc=""`), `RT-06` (`flatTokens(full)=9360 vs flatTokens(lazy)=9360`), `AM-04` (`batchProps={}, promptArgs=[{"name":"_","description":"!!!","required":true}]`), `MD-03` (`preDescScore=100, postDescScore=100, addedLen=3`).

*Positive principle checks:* **`9/10` passed** — `DR-07` (`pkceLen=43, method=S256, loopbackBlocked=true, dbMatches=6`), `RT-07` (`sideCount=0, diff added/removed/changed`), `ER-06` (`clamped topK=16, coarseSiteLimit=1, collisions=1`), `AM-07` (`badJsonRejected=true, pruned=["authToken"], CR/LF stripped`), `RP-07` (`errorCode=-32601, requiresPasskey=true`), `MD-06` (`profile=full, pinnedLen=16, overlap=true`), `EV-06` (`attempt1Inject=true, attempt2Recovered=true, emptyContentBlocked=true`), `AU-06` (`driftBlocked=true, compactMode=compact_index, htmlEscaped=true`), `AB-02` (`exports=334`). **1 failed:** `DS-07` (`sideTools=0, hasLazyStub=false, topExact=true` — `lazySchemas` did not emit expected stub in probe).

---

## 5. Top Three Pre-TRL-2 Actions

1. **Fix the P0 & 13 P1 security/correctness blockers first:** eliminate unsanitized `srcdoc` HTML/script injection, wildcard `postMessage`, and prefix-only URI validation in `mcp-apps-ui` (`AU-01`–`AU-03`); harden SSRF, scheme allowlists, and `npx` flag guards in `mcp-directory` & `mcp-automcp` (`DR-01`–`DR-03`, `AM-01`); fail closed on unknown roles in `mcp-routing` & `mcp-ecosystem-routing` (`RT-01`, `ER-01`); tighten callback origin, wildcard/traversal, and delimiter-tag escaping in `mcp-reverse-primitives` (`RP-01`–`RP-03`); and remove hardcoded pass/perfection results from `mcp-design` & `mcp-eval` (`MD-01`, `EV-01`).
2. **Eliminate routing duplication & reconcile barrel parity:** deprecate or consolidate the 653-LOC dead copy `mcp-routing.ts` into `mcp-ecosystem-routing.ts` (`RT-02`), remove duplicate `run-state` / `gemini-cascade` re-exports and audit the `18` omitted sibling files in `src/research/agents/index.ts` (`AB-01`), and investigate the Trial 2 semantic miss (`slackHit=false`) alongside the `DS-07` `hasLazyStub=false` check.
3. **Remediate P2 edge cases, silent catches & `any` debt before TRL-2:** fix sort-before-slice, disabled-tool counting, and ID-keyed collision checks across ecosystem routing (`ER-02`–`ER-05`, `RT-03`–`RT-05`); fix Unicode BM25, vector `NaN`, and generic 1-word floor promotion in `mcp-discovery` (`DS-01`–`DS-04`, `DS-06`); tighten `Object.hasOwn` and clamping in `mcp-automcp` (`AM-02`, `AM-03`, `AM-05`, `AM-06`); fix JSON-RPC/elicitation coercions (`RP-04`–`RP-06`), eval latency/probability parsing (`EV-02`–`EV-05`), and declarative UI action guards (`AU-04`, `AU-05`); and burn down `204` `any` annotations plus `2` empty / `4` silent catches.
