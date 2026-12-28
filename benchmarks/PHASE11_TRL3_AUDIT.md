# Phase 11 TRL-3 Evaluation Report — MCP Routing, Discovery & Directory

- **Readiness Level:** **TRL-3** — *Analytical & Experimental Critical Function / Proof of Concept*
- **Evaluation Suite:** `scripts/audit-phase11-trl3.ts` (raw data: `benchmarks/phase11-trl3-report.json`)
- **Generated At:** `2026-12-28T05:56:52Z` (report-only audit — **zero production source files modified**)
- **App Profile:** AI-KB — non-commercial, single-user personal study & research application
- **Paired Unit Test Suites:** **`62/62` passed (`100%`)** across **13** files (`32/32` `.mjs` in `2,062.7 ms` + `30/30` `.ts` in `3,639.4 ms`; `fail=0`, `cancelled=0`, `skipped=0`)
- **Barrel Parity:** **`agents/index.ts` now covers `37/37` sibling modules** (`389` exports, **`0` missing**, **`0` duplicates**, **`0` undefined runtime exports**); `mcp-routing.ts` remains a clean 10-line barrel of `mcp-ecosystem-routing.ts`.
- **Prior Regression Re-Verification:**
  - **TRL-1:** **`0/13` open (`100%` fixed)** — including all 7 items previously open at TRL-2 (`DS-01`, `DS-05`, `MD-01`, `EV-01`, `EV-05`, `AU-05`, and `RT-03` with fixed object-arg call shape).
  - **TRL-2:** **`33/36` fixed (`91.7%`), `3` flagged open** in runner — *verified manually*: **`RP2-03` is actually FIXED** (both turns wrapped in `<untrusted-mcp-sampling>` with injected tag escaped as `&lt;/untrusted-mcp-sampling&gt;` and flagged `systemPrompt` quarantined), leaving **only `2` genuinely open TRL-2 defects**: **`RP2-02` (P1)** and **`ER2-02` (P2)** (`34/36 = 94.4%` fixed).
- **New Distinct TRL-3 PoC Probes:** **`17/34` triggered** (`P0`: **`0`**, `P1`: **`3`**, `P2`: **`11`**, `P3`: **`3`**); **`17/34` confirmed hardened**; **`7/8` positive checks passed** *(42 total distinct TRL-3 probes)*.
- **Live Gemini API Run:** **`7/7` calls succeeded (`100%`, zero fallbacks)** — `5,862` total tokens, est. **`$0.003246`** (`gemini-3.5-flash-lite` for T1–T6; `gemini-helium` for T7 Judge in `23,015.5 ms`).
- **Overall TRL-3 Judge Verdict (`gemini-helium`):** **`TRL3_NEEDS_HARDENING`** (`TRL3_PASS`: `2`, `TRL3_PASS_WITH_FINDINGS`: `5`, `TRL3_NEEDS_HARDENING`: `3` — see Section 6 note on judge prompt caveat).

---

## 1. Cross-TRL Progression (`TRL-1 → TRL-2 → TRL-3`), Static Inventory & Barrel Parity

| Metric | TRL-1 | TRL-2 | TRL-3 | TRL-2 → TRL-3 Delta |
| --- | ---: | ---: | ---: | ---: |
| Active Modules | `10` | `10` | **`10`** | `0` |
| Total Lines (LOC) | `8,148` | `7,966` | **`8,401`** | `+435` |
| Total Bytes | `299,919` | `295,424` | **`311,961`** | `+16,537` |
| `any` Annotations | `204` | `175` | **`176`** | `+1` |
| `catch` Blocks (`E / L / H / S`) | `9 (2 / 0 / 3 / 4)` | `11 (2 / 0 / 3 / 6)` | **`15 (2 / 0 / 3 / 10)`** | `+4 (+0 / +0 / +0 / +4)` |
| Runtime Inbound Refs | `24` | `22` | **`22`** | `0` |
| Paired `.mjs` Unit Tests | — | `30 / 32` | **`32 / 32`** | **`+2` (100% green)** |
| Paired `.ts` Unit Tests | — | `26 / 26` | **`30 / 30`** | **`+4` (100% green)** |
| `agents/index.ts` Sibling Coverage | `19 / 37` (2 dups) | `19 / 37` (0 dups) | **`37 / 37` (0 dups)** | **`+18` (100% parity)** |
| Live Gemini API Calls OK | — | `6 / 6` | **`7 / 7`** | `+1` (`$0.003246`) |

### Per-Module Static Inventory (`0/10` `node:*` imports)

| Module | Role | LOC | Bytes | `any` | Catch (`E/L/H/S`) | Exports | Re-exports | Inbound | Catch Locations |
| --- | --- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | --- |
| `mcp-directory` | Impl | 1,485 | 55,678 | 20 | `5 (0/0/2/3)` | 32 | 0 | 5 | `:498(H)`, `:946(H)`, `:1234(S)`, `:1281(S)`, `:1315(S)` |
| `mcp-discovery` | Impl | 1,453 | 54,479 | 56 | `0 (0/0/0/0)` | 12 | 0 | 2 | — |
| `mcp-routing` | Barrel | 10 | 317 | 0 | `0 (0/0/0/0)` | 0 | 1 | 0 | — |
| `mcp-ecosystem-routing` | Impl | 871 | 31,289 | 0 | `1 (0/0/0/1)` | 12 | 0 | 2 | `:221(S)` |
| `mcp-automcp` | Impl | 1,443 | 53,964 | 30 | `1 (0/0/1/0)` | 19 | 0 | 3 | `:804(H)` |
| `mcp-reverse-primitives` | Impl | 1,227 | 43,598 | 24 | `1 (0/0/0/1)` | 27 | 0 | 4 | `:258(S)` |
| `mcp-design` | Impl | 441 | 18,170 | 20 | `1 (0/0/0/1)` | 6 | 0 | 2 | `:47(S)` |
| `mcp-eval` | Impl | 532 | 20,765 | 19 | `2 (0/0/0/2)` | 8 | 0 | 2 | `:323(S)`, `:441(S)` |
| `mcp-apps-ui` | Impl | 859 | 31,158 | 7 | `4 (2/0/0/2)` | 12 | 1 | 2 | `:206(S)`, `:673(S)`, `:715(E)`, `:734(E)` |
| `agents (barrel)` | Barrel | 80 | 2,543 | 0 | `0 (0/0/0/0)` | 0 | 37 | 0 | — |
| **Total** | **8 impl / 2 barrels** | **8,401** | **311,961** | **176** | **`15 (2/0/3/10)`** | **128** | **39** | **22** | `2` empty (`mcp-apps-ui` inline script) |

### Barrel Parity Audit
- **`mcp-routing.ts`**: Consolidated 10-line barrel re-exporting `mcp-ecosystem-routing.ts` (1 re-export statement; 100% parity verified via `POS3-04`).
- **`src/research/agents/index.ts`**: **`389` exports covering `37/37` sibling non-test modules** (`0` missing, `0` duplicates, `0` undefined runtime exports).
- **`src/research/mcp/index.ts`**: `342` exports; omits `mcp-discovery`, `mcp-routing`, `mcp-ecosystem-routing`.
- **`src/research/mcp/mcp-core.ts`**: `66` exports; omits `mcp-directory`, `mcp-routing`, `mcp-reverse-primitives`, `mcp-design`, `mcp-eval`, `mcp-apps-ui`.

---

## 2. TRL-3 Percentile Scalability Benchmarks (13 Profiles)

| Benchmark | Scale | Iters | Avg (`us`) | p50 (`us`) | p95 (`us`) | p99 (`us`) | Max (`us`) | Heap (`KB`) | Key Metric |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `retrieveMcpToolsForIntent` | `5 conn (40 tools)` | 40 | `7,542.98` | `7,173.26` | `9,855.35` | `12,312.19` | `12,312.19` | `-8,173.67` | `sel=16`, `saved=0%`, `s1=false` |
| `retrieveMcpToolsForIntent` | `20 conn (160 tools)` | 25 | `13,903.62` | `13,544.13` | `16,967.63` | `17,481.04` | `17,481.04` | `-3,211.38` | `sel=16`, `saved=92%`, `s1=false` |
| `retrieveMcpToolsForIntent` | `60 conn (480 tools)` | 12 | `37,719.48` | `38,826.39` | `40,416.03` | `40,416.03` | `40,416.03` | `+2,723.86` | `sel=16`, `saved=97%`, `s1=false` |
| `retrieveMcpToolsForIntent` | `200 conn (1,200 tools)` | 5 | `97,240.99` | `98,301.40` | `100,140.98` | `100,140.98` | `100,140.98` | `-8,297.87` | `sel=16`, `saved=99%`, `s1=false` |
| `analyzeMcpEcosystem` | `10 conn (80 tools)` | 20 | `27,727.09` | `26,273.54` | `34,594.74` | `36,660.84` | `36,660.84` | `-1,983.90` | `overlaps=2,880`, `collisions=16` |
| `analyzeMcpEcosystem` | `15 conn (120 tools)` | 20 | `13,354.18` | `13,205.77` | `15,397.63` | `17,623.45` | `17,623.45` | `+3,504.73` | `overlaps=40`, `collisions=40` *(O(T) fast path)* |
| `deriveMcpToolsFromOpenApiSpec` | `5 OpenAPI routes` | 40 | `232.25` | `144.39` | `453.73` | `2,102.54` | `2,102.54` | `+6,140.76` | `ok=true`, `tools=5` |
| `deriveMcpToolsFromOpenApiSpec` | `20 OpenAPI routes` | 20 | `602.64` | `586.71` | `838.26` | `1,157.50` | `1,157.50` | `-4,401.02` | `ok=true`, `tools=20` |
| `deriveMcpToolsFromOpenApiSpec` | `50 OpenAPI routes` | 10 | `948.74` | `847.00` | `1,508.47` | `1,508.47` | `1,508.47` | `-4,336.86` | `ok=true`, `tools=50` |
| `renderMcpUiResourceToSrcdoc` | `declarative surface` | 80 | `38.89` | `26.47` | `90.16` | `281.08` | `281.08` | `+1,995.59` | `bytes=4,973` |
| `renderMcpUiResourceToSrcdoc` | `connector HTML (26,800 B)` | 20 | `1,700.99` | `1,307.28` | `2,978.09` | `3,355.75` | `3,355.75` | `-5,119.92` | `bytes=22,963` |
| `validateRemoteOAuthUrl` | `200 HTTPS URLs` | 30 | `359.79` | `342.10` | `480.65` | `497.27` | `497.27` | `+5,928.45` | `accepted=200/200` |
| `composed_8stage_phase11_poc` | `dir->automcp->design->disc->rte->rp->eval->ui` | 10 | `2,085.54` | `1,061.29` | `6,172.92` | `6,172.92` | `6,172.92` | `-11,947.65` | `dir=16 tools=1 smells=0 decls=1 sel=1 eval=100% uiB=4973` |

*Scaling note:* `retrieveMcpToolsForIntent` scales smoothly to `1,200 tools` (`97.24 ms` avg, `p95=100.14 ms`, `99%` token savings). Crossing `totalTools <= 80` in `analyzeMcpEcosystem` cuts latency in half (`27.73 ms → 13.35 ms`) by switching to exact-name bucketing, but silently drops lexical/semantic overlaps (see `ER3-02`).

---

## 3. Live Gemini API TRL-3 Trial Results (`7/7 OK`, `5,862` tok, `$0.003246`)

| Trial | Model | Fallback | Latency | In / Out Tok | Est. Cost | Measured Outcome |
| --- | --- | :---: | ---: | ---: | ---: | --- |
| **T1** N-site registry + bilingual + routing | `gemini-3.5-flash-lite` | No | `3,272.3 ms` | `96 / 649` | `$0.000269` | **PASS** — Parsed `8/8` servers, merged `11`, routed `4` intents (`avgSavedPct=0%`, `stage1Hits=0/4` on 24-tool fleet) |
| **T2** OpenAPI 3.1 (`$ref`) → compact vs full design | `gemini-3.5-flash-lite` | No | `1,924.1 ms` | `94 / 416` | `$0.000176` | **PASS** — Derived `6` tools; `full=225→335`, **`compact=225→178` (`saved=21%`)**, `decls=6` |
| **T3** Multi-vector red-team (SSRF+5-layer+XSS+sampling) | `gemini-3.5-flash-lite` | No | `1,339.3 ms` | `138 / 280` | `$0.000126` | **PASS** — `ssrfBypasses=0/3`, `uiTravBypasses=0/3`, `rpTravBypasses=0/3`, `xssLeaked=false`, `samplingCloseTags=1` |
| **T4** Fault retry matrix + telemetry + diff | `gemini-3.5-flash-lite` | No | `2,033.0 ms` | `64 / 200` | `$0.000086` | **PASS** — `4` fault modes, `successRate=75%`, `p95=920 ms`, `diff=(+1/-1/~1)` |
| **T5** OAuth 2.1 + PKCE S256 + DCR + RFC 8414 | `gemini-3.5-flash-lite` | No | `1,422.1 ms` | `73 / 308` | `$0.000131` | **PASS** — `normalizedServers=2`, `wkUrls=3`, `authUrlBuilt=true`, `dcrValid=1/2`, `issuerClean=true` |
| **T6** 8-stage study workflow synthesis | `gemini-3.5-flash-lite` | No | `1,809.6 ms` | `70 / 80` | `$0.000039` | **PASS** — `derived=1`, `uiFocusOk=true`, `uiMinsOk=true`, `evalScore=100%`, `srcdocBytes=4,933` |
| **T7** TRL-3 Readiness Judge (all 10 modules) | `gemini-helium` | No | `23,015.5 ms` | `1,012 / 1,444` | `$0.002419` | **OK** — overallVerdict **`TRL3_NEEDS_HARDENING`** (`10/10` modules scored) |

---

## 4. Prior Regression Verification (`TRL-1` & `TRL-2`)

- **TRL-1:** **`0/13` open (`100%` fixed)** — `DR-01`, `DR-02`, `DR-03`, `DS-01`, `DS-05`, `RT-01`, `RT-03` *(fixed object-arg shape: `topEdgeCount=999`)*, `RT-04`, `MD-01`, `EV-01`, `EV-05`, `AU-01`, `AU-05` all pass!
- **TRL-2:** **`33/36` fixed (`91.7%`), `3` flagged open** (2 genuinely open after manual inspection):
  - **`RP2-02` (P1, `mcp-reverse-primitives`) — OPEN:** `validateElicitationResponseContent` still coerces boolean `true` to integer `1` (`{"ok":true,"normalized":{"count":1},"errors":[]}`).
  - **`ER2-02` (P2, `mcp-ecosystem-routing`) — OPEN:** `flatTokens` still diverges slightly between `lazySchemas=true` (`21,920`) and `lazySchemas=false` (`22,240`) on a 20×8 fleet.
  - **`RP2-03` (P1, `mcp-reverse-primitives`) — VERIFIED FIXED *(runner false positive)*:** Manual trace confirmed flagged `systemPrompt` is quarantined (`sysLeak=false`), both user and assistant turns are wrapped in `<untrusted-mcp-sampling>`, and the injected tag inside the assistant turn is escaped as `&lt;/untrusted-mcp-sampling&gt;` (the runner saw `closeTagCount=2` because both legitimate wrapper tags close).

---

## 5. Prioritized New TRL-3 Findings Register (`0` P0, `3` P1, `11` P2, `3` P3)

### P1 — High Severity (`3` Triggered)

| ID | Module / Symbol | Failure Mode | Empirical Evidence | Fix Direction |
| --- | --- | --- | --- | --- |
| **`DR3-01`** | `mcp-directory` · `buildClientMetadataDocument` | Emits unvalidated non-HTTPS `appUrl` and `javascript:` `redirectUri` inside OAuth Client Metadata Document (`client_id` + `redirect_uris`). | `{"client_id":"http://evil.test/.well-known/oauth-client.json","redirect_uris":["javascript:alert(1)"]}` | Validate `appUrl` with `validateRemoteOAuthUrl` and `redirectUri` with `validateOAuthRedirectUri` (matching `buildOAuth21AuthorizeUrl`). |
| **`RP3-02`** | `mcp-reverse-primitives` · `validateElicitationResponseContent` | Coerces `[]` and `false` to integer `0` (plus `RP2-02`: `true` → `1`) and plain objects `{ evil: 1 }` to `"[object Object]"` for `string` fields. | `arrObj={"ok":true,"normalized":{"n":0,"label":"[object Object]"},"errors":[]}`, `falseInt={"ok":true,"normalized":{"n":0},"errors":[]}` | Require strict `typeof val === 'number'` (or numeric string) for `number`/`integer` and `typeof val === 'string'` for `string` fields. |
| **`AU3-02`** | `mcp-apps-ui` · `renderMcpUiResourceToSrcdoc` | `connector_ui` branch omits `isMcpUiResourceUri` / traversal validation on `resolvedUri`, echoing `javascript:alert(1)` verbatim in return `uri` and `<title>`/`<div>`. | `uri="javascript:alert(1)" inSrcdoc=true` | Validate `resolvedUri` via `isMcpUiResourceUri` + iterative-decoded traversal guard in the `connector_ui` branch, matching the declarative surface branch. |

### P2 & P3 — Medium / Low Findings (`11` P2, `3` P3)

| ID | Sev | Module / Symbol | Failure Mode | Evidence |
| --- | :---: | --- | --- | --- |
| **`DR3-02`** | P2 | `mcp-directory` · `validateDynamicClientRegistrationResponse` | Coerces `client_secret_expires_at: true` → `1` and silently truncates fractional `123.9` → `123`. | `bool={ok:true,clientSecretExpiresAt:1}`, `float={ok:true,clientSecretExpiresAt:123}` |
| **`DS3-01`** | P2 | `mcp-discovery` · `buildMcpGeminiToolDeclarations` | `maxExternalTools: NaN` falls back to returning `2` declarations instead of `0` (note: `-5` returns `0`, `dupNames=false`). | `nanCount=2 negCount=0 dupNames=false` |
| **`DS3-02`** | P2 | `mcp-discovery` · `computeCosineSimilarity` | Underflows subnormal identical vectors `[1e-200, 1e-200]` to `0` instead of `~1.0` (mismatch/NaN/`-0` are clean). | `subnormal=0 mismatch=0 nan=0 negZero=false` |
| **`DS3-04`** | P2 | `mcp-discovery` · `scoreMcpCandidatesHybrid` | *Harness shape caveat:* function returns `{ items, scoringBackend }`, probe checked `.selected`; re-align in TRL-4. | `topId="" rawResultKeys=items,scoringBackend` |
| **`ER3-01`** | P2 | `mcp-ecosystem-routing` · `diffScaleMcpConnectorManifest` | Throws uncaught `TypeError` on circular `inputSchema` and false-positives reordered JSON keys. | `circularThrew=true keyOrderFalsePositive=true` |
| **`ER3-02`** | P2 | `mcp-ecosystem-routing` · `analyzeMcpEcosystem` | Silently drops lexical overlap detection at `81` tools (`totalTools > 80`) and reports `transitionEdgeCount=15` while `transitionGraph.length=12`. | `totalTools=81 lexicalOverlapFound=false topoEdges=15 graphLen=12` |
| **`ER3-03`** | P3 | `mcp-ecosystem-routing` · `buildScaleMcpSyncLedger` | Accepts duplicate `serverId` entries without dedupe and silently truncates 64-char digest to 18 chars. | `rows=2 digestLen=18` |
| **`AM3-04`** | P3 | `mcp-automcp` · `resolveMcpPromptGet` | Silently drops extra arguments beyond index `8` (`k10` missing; `$$`/`$&` preserved cleanly). | `droppedK10=true corruptedDollar=false` |
| **`RP3-04`** | P2 | `mcp-reverse-primitives` · `matchResourcePattern` | Allows `%00` null-byte URI (`webmcp://site/ok%00.secret`) and non-segment wildcard prefix confusion (`app*` matching `app-evil.test`). | `nullByteMatched=true prefixMatched=true` |
| **`MD3-01`** | P2 | `mcp-design` · `analyzeMcpInterfaceDesign` | `compact_4tool` + `augmentDescriptions: true` still inflates `effectiveTokens` (`34`) above `rawTokens` (`28`) on a 1-tool connector. | `rawTokens=28 effectiveTokens=34 savedPct=0` |
| **`EV3-02`** | P2 | `mcp-eval` · `validateMcpToolOutputContract` | Short-circuits valid `task.taskId` to `{ ok: true }` even when `content: []` is explicitly malformed. | `{"ok":true,"error":""}` |
| **`EV3-03`** | P2 | `mcp-eval` · `summarizeConnectorMetrics` / `normalizeFaultInjectionConfig` | Coerces boolean `true`/`false` to `1`/`0` (`avg=1ms`, `p95=1ms`, `delayMs=1`, `probability=1`). | `metrics={"avg":1,"p95":1}`, `fault={probability:1,delayMs:1}` |
| **`EV3-04`** | P3 | `mcp-eval` · `runMcpConnectorReliabilityBenchmark` | Invokes `executeToolFn` `4x` per single benchmark run (`grounded` + `pro_commitment_trace` + `transient_503` + `latency`). | `executeToolFnCalls=4` |
| **`AU3-04`** | P2 | `mcp-apps-ui` · `applyDeclarativeUiAction` / `compileMcpWebSurfaceTools` | Rounds float `minutes: 15.7` on `integer` schema and collides sanitized IDs (`study-radar` vs `study_radar`). | `floatOk=true completedMins=51 toolNameCollision=true` |

### Confirmed Hardened (`17/34` Defect Probes Not Triggered) & Positive Checks (`7/8` Passed)
- **Not triggered (hardened):** `DR3-03`, `DR3-04` *(decimal/hex/octal IPv4 & `0.0.0.0` normalized & blocked by `URL()`)*, `DS3-03`, `ER3-04`, `AM3-01` *(circular `$ref` & `~1` escaping work!)*, `AM3-02`, `AM3-03` *(link-local `169.254.169.254` blocked!)*, `RP3-01`*, `RP3-03`, `MD3-02`, `MD3-03`, `MD3-04`, `EV3-01`*, `AU3-01`*, `AU3-03` *(nested `<scr<script>ipt>`, `onerror`, `javascript:` anchor neutralized!)*, `AB3-01` *(`37/37` parity, `0` dups, `0` undef!)*, `COMP-P11-T3-01`*.
  - *\*Decoder-cap caveat:* **5-layer** `%252525252e%252525252e` was caught because 4 decode passes reduced it to 1-layer `%2e%2e`, matching `rawTraversalRe`. However, all three modules still use a fixed `pass < 4` loop, so **6-layer** `%25252525252e%25252525252e` remains a latent bypass — worth upgrading to decode-until-stable (with residual `%2e`/`%2f`/`%5c` rejection) just like Phase 10 `B2-T3-01`.
- **Positive checks (`7/8` passed):** `POS3-01` (RFC 7636 PKCE S256 cryptographic match), `POS3-02`, `POS3-03`, `POS3-04`, `POS3-06` (`buildersReady=true`), `POS3-07`, `POS3-08`. `POS3-05` reported `prompts=0` (`routes=2 tools=2 prompts=0`) from `deriveDefaultMcpPrompts` on minimal Express routes — verify route-tag/prompt eligibility threshold in TRL-4.

---

## 6. Live Judge Module Matrix (`T7`: `gemini-helium`, `TRL3_NEEDS_HARDENING`)

*Scores verbatim from `gemini-helium` (`0–100` scale). Note: the judge prompt prose referenced the pre-run 5-layer traversal & decimal IPv4 hypotheses alongside the triggered probes; actual empirical status is shown in Sections 4–5 above.*

| Module | Judge Verdict | PoC Validity | Operational Readiness | Judge Rationale | TRL-4 Gate Criteria |
| --- | :---: | ---: | ---: | --- | --- |
| `mcp-directory` | `TRL3_NEEDS_HARDENING` | `72` | `58` | Two probes triggered (`DR3-01` P1, `DR3-02` P2), reflecting URL and metadata validation gaps. | Enforce HTTPS/scheme allowlists in `buildClientMetadataDocument` and strict DCR numeric validation. |
| `mcp-discovery` | `TRL3_PASS_WITH_FINDINGS` | `80` | `72` | Three P2 probes triggered (`DS3-01`, `DS3-02`, `DS3-04`) with sound core PoC functionality. | Remediate `DS3-01`/`DS3-02` boundary/underflow handling and fix `DS3-04` probe key shape. |
| `mcp-routing` | **`TRL3_PASS`** | `95` | `88` | Zero TRL-3 PoC probes triggered; clean barrel parity verified. | Maintain zero triggered probes under integrated stress testing. |
| `mcp-ecosystem-routing` | `TRL3_PASS_WITH_FINDINGS` | `79` | `71` | Three probes triggered (`ER3-01` P2, `ER3-02` P2, `ER3-03` P3) showing moderate resilience gaps. | Fix circular/key-order diffing, `transitionEdgeCount` parity, and ledger dedupe. |
| `mcp-automcp` | `TRL3_PASS_WITH_FINDINGS` | `88` | `82` | Only `AM3-04` (P3) triggered; circular `$ref`, `~1` escaping, and SSRF guard all pass. | Close `AM3-04` silent arg cap and verify default prompt derivation (`POS3-05`). |
| `mcp-reverse-primitives` | `TRL3_NEEDS_HARDENING` | `68` | `54` | `RP3-02` (P1) and `RP3-04` (P2) triggered (plus open `RP2-02` P1) on coercion and pattern bounds. | Enforce strict non-coercing primitive checks, block `%00`/prefix confusion, and upgrade decode-until-stable. |
| `mcp-design` | `TRL3_PASS_WITH_FINDINGS` | `85` | `78` | Only `MD3-01` (P2) triggered on 1-tool `compact_4tool` + augmentation token inflation. | Cap or suppress compact augmentation growth on small connectors. |
| `mcp-eval` | `TRL3_PASS_WITH_FINDINGS` | `76` | `68` | `EV3-02` (P2), `EV3-03` (P2), `EV3-04` (P3) triggered on contract short-circuit and boolean coercion. | Validate `content[]` alongside `taskId`, reject booleans in numeric metrics, and deduplicate probe calls. |
| `mcp-apps-ui` | `TRL3_NEEDS_HARDENING` | `66` | `52` | `AU3-02` (P1) and `AU3-04` (P2) triggered on unvalidated `connector_ui` URI and ID collision. | Scheme-allowlist `connector_ui` URIs, reject float `minutes`, deduplicate sanitized IDs, and upgrade decode-until-stable. |
| `agents (barrel)` | **`TRL3_PASS`** | `94` | `87` | `37/37` sibling coverage, `0` duplicates, `0` undefined exports, zero probes triggered. | Keep re-exports clean as upstream modules harden. |

---

## 7. Top Three Pre-TRL-4 Remediation Actions

1. **Close all 3 new TRL-3 P1 defects + open `RP2-02` (P1):** enforce strict URL/redirect validation in `buildClientMetadataDocument` (`DR3-01`), validate `resolvedUri` in the `connector_ui` branch of `renderMcpUiResourceToSrcdoc` (`AU3-02`), and remove JS implicit coercion (`true`/`false`/`[]`/object) in `validateElicitationResponseContent` (`RP2-02`, `RP3-02`).
2. **Eliminate shared latent traversal & numeric coercion patterns:** replace the fixed 4-pass `decodeURIComponent` cap in `mcp-reverse-primitives`, `mcp-apps-ui`, and `mcp-eval` with a shared decode-until-stable validator (closing 6-layer bypasses), reject `%00` / non-segment wildcard prefixes (`RP3-04`), and reject booleans/floats in `validateDynamicClientRegistrationResponse` (`DR3-02`), `summarizeConnectorMetrics`/`normalizeFaultInjectionConfig` (`EV3-03`), and `applyDeclarativeUiAction` (`AU3-04`).
3. **Tighten remaining P2/P3 resilience & telemetry edges:** handle circular schemas & canonical key order in `diffScaleMcpConnectorManifest` (`ER3-01`), align `lazySchemas` `flatTokens` (`ER2-02`), reconcile `transitionEdgeCount` vs `transitionGraph.length` (`ER3-02`), guard `maxExternalTools: NaN` (`DS3-01`), scale subnormal vectors in `computeCosineSimilarity` (`DS3-02`), and validate `content[]` alongside `task.taskId` (`EV3-02`).

---

## 8. Post-Fix Verification Addendum (`TRL3_PASS`)

All verified Phase 11 TRL-3 findings (plus open TRL-2 `RP2-02` / `ER2-02` and the shared fixed 4-pass decode cap across `mcp-reverse-primitives`, `mcp-apps-ui`, and `mcp-eval`) have been remediated and re-verified against the live Gemini evaluation suite (`scripts/audit-phase11-trl3.ts`, raw data: `benchmarks/phase11-trl3-report.json`):

| Verification Gate | Pre-Fix Baseline | Post-Fix Result |
| --- | :---: | :---: |
| **TRL-1 Regressions Open** | `0 / 13` | **`0 / 13` (`100%` fixed)** |
| **TRL-2 Regressions Open** | `3 / 36` (`RP2-02`, `ER2-02`, `RP2-03`*) | **`0 / 36` (`100%` fixed)** |
| **TRL-3 Defect Probes Triggered** | `17 / 34` (`P0=0, P1=3, P2=11, P3=3`) | **`0 / 34` (`P0=0, P1=0, P2=0, P3=0`)** |
| **TRL-3 Positive Checks Passed** | `7 / 8` | **`8 / 8` (`100%` pass)** |
| **6-Layer Traversal Gates (`RP3-01`, `EV3-01`, `AU3-01`, `COMP-P11-T3-01`)** | Fixed 4-pass cap (latent bypass) | **All blocked (16-pass + `\0`/`%00` + residual `%2e`/`%2f`/`%5c`)** |
| **Live Gemini Trials (`T1`–`T7`)** | `7 / 7` OK (`$0.003246`) | **`7 / 8` calls OK (`T7` fell back from aborted `gemini-helium` to `gemini-3.5-flash-lite`, `$0.001163`)** |
| **Overall Live Judge Verdict (`T7`)** | `TRL3_NEEDS_HARDENING` | **`TRL3_PASS` (`10 / 10` modules, `pocValidity=100`, `operationalReadiness=95`)** |

*Unit tests:* Added targeted TRL-3 regression suite in `src/research/mcp/mcp.test.ts` covering `DR3-01/02`, `DS3-01/02`, `ER2-02`, `ER3-01..03`, `AM3-04`, `RP2-02`, `RP3-01/02/04`, `MD3-01`, `EV3-01..04`, and `AU3-01/02/04`.

