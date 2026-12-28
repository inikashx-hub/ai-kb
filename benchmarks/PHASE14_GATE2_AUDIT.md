# Phase 14, Gate 2 Audit — Real Wiring & Single-User Safety

- **Overall Verdict:** **`PASS_WITH_P1_FIXES`**
- **Deterministic Unit/Integration Suite:** **10/10 passing** (`3293 ms`, `scripts/audit-phase14-gate2.test.ts`)
- **Wired-Path Checks:** **12/14 PASS**, **2 FAIL** (**P0: 0 · P1: 1 · P2: 1**)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`store: false`) — **62 tokens**, est. **$0.000010**
- **Out of Scope (ignored per Gate-2 rule):** multi-tenant IAM/RFC 8693, exotic IPv6 SSRF ranges, 6-layer percent-encoding, trusted-input float overflow.
- **Mode:** Report-only (zero production files modified).

## 1. Wired-Path Safety Checks

| ID | Sev | Surface | Check | Status | Evidence |
|---|:---:|---|---|:---:|---|
| `G2-P0-SANDBOX-CANONICAL` | P0 | `src/server/routes/mcp.ts (buildHardenedStudyRender)` | Canonical render + security gate + double-sandbox srcdoc blocks XSS & U+2028 | **PASS** | `blocked=false innerBytes=140633 outerBytes=179174 hasCsp=true` |
| `G2-P0-RUNTIME-ROUTE-PARITY` | P0 | `src/server/routes/mcp-runtime-routes.ts:791` | Runtime resources/read route enforces bridgeNonce + double-sandbox + fail-closed gate | **PASS** | `canonicalHelper=true passesNonce=true failOpen=false` |
| `G2-P0-BUILTIN-STUDY-FAILCLOSED` | P0 | `lib/mcp-builtin-study.mjs:223` | renderInspectedStudyArtifactHtml fails closed when store inspector is missing | **PASS** | `builtinFailOpen=false builtinDoubleSandbox=true hasReport=true` |
| `G2-P0-PROMPT-INJ-EXFIL` | P0 | `mcp-study-security.ts` | Prompt-injected tool metadata and obfuscated JS exfil are blocked | **PASS** | `poisonBlocked=true exfilBlocked=true requiresHostConfirm=true` |
| `G2-P0-HYDRATE-NO-WIPE` | P0 | `src/research/mcp/mcp-study-ui-store.ts:2558` | Corrupt/invalid persisted snapshot does not wipe live in-memory artifacts | **PASS** | `wipedLiveArtifact=false` |
| `G2-P0-API-KEY-LEAK` | P0 | `mcp.ts + study-rav-runner.ts + rendered HTML` | Live GEMINI_API_KEY never appears in rendered HTML or logs | **PASS** | `apiKeyInHtml=false rawKeyLogging=false` |
| `G2-P1-SINGLE-CANONICAL-RENDER` | P1 | `src/server/routes/mcp-governance-routes.ts:482` | Single canonical study-render helper wired across routes (no drift copy) | **PASS** | `mcpGovDuplicatesRenderPipeline=false` |
| `G2-P1-RAV-ERROR-PROPAGATION` | P1 | `src/server/services/study-rav-runner.ts:444-455` | Gemini 429/503/JSON parse errors are surfaced (not masked as ok:true) and circuit records outcome after parse | **PASS** | `surfacesVlmErr=true marksSuccessBeforeParse=false` |
| `G2-P1-BARREL-HYGIENE` | P1 | `src/research/mcp/index.ts` | Gate-1 ARCHIVE modules removed from research-only barrel | **FAIL** | `archiveModulesStillExported=["mcp-study-security","mcp-study-ui-store","mcp-study-ui-runtime-js","mcp-study-ui-seeds","mcp-study-ui-protocol","mcp-study-ui-styles"]` |
| `G2-P2-VLM-MODEL-AND-TIMEOUT` | P2 | `src/server/services/study-rav-runner.ts:293-302,415-429` | Fallback models are valid, timeouts abort in-flight requests, and RAV cache is bounded | **PASS** | `invalidModelGemini38Flash=false hasAbortController=true cacheBounded=true` |
| `G2-P2-RENDER-PAYLOAD-BUDGET` | P2 | `mcp-study-ui-render.ts + mcp-study-ui-minify.ts` | Rendered study HTML stays under 32 KB (preventing token/latency blowups) | **FAIL** | `renderedBytes=140633 minSavedPct=17.9% (rawCss=23491->18679, rawJs=110482->91255)` |
| `G2-LIVE-01-PATCH-RENDER-SEC` | P1 | `Live Gemini -> patchArtifactSchema -> renderStudyArtifactHtml -> evaluateStudyArtifactSecurity` | Live Gemini structured JSON patch flows cleanly through wired render + security gate | **PASS** | `patchOk=true title="RBI Policy Updates" secBlocked=false 14534ms` |
| `G2-LIVE-02-RAV-FALLBACK-BOUNDED` | P2 | `runClosedLoopStudyRavVerification` | RAV runner static fallback completes cleanly within 10s | **PASS** | `ok=true runner=headless_chromium latencyMs=810 maxChain=18s(2 models+AbortController)` |
| `G2-LIVE-03-HARD-TIMEOUT-PATH` | P2 | `Live Gemini API hard timeout wrapper` | Hard timeout wrapper fails explicitly within bound without returning fabricated output | **PASS** | `timedOutExplicitly=true latencyMs=4` |

## 2. Prioritized Gate-2 Findings

### `P14G2-P1-03` (P1) — `src/research/mcp/index.ts`
- **Issue:** 6/6 Gate-1 ARCHIVE modules still re-exported from mcp/index.ts
- **Evidence:** `Still exported: mcp-study-security, mcp-study-ui-store, mcp-study-ui-runtime-js, mcp-study-ui-seeds, mcp-study-ui-protocol, mcp-study-ui-styles`
- **Fix Direction:** After Gate-2 consolidation, drop unused barrel re-exports for archived modules so only canonical wired helpers stay public.

### `P14G2-P2-02` (P2) — `src/research/mcp/mcp-study-ui-render.ts`
- **Issue:** Rendered study card is 137.3 KB (~35,159 tokens) per artifact
- **Evidence:** `Inline runtime JS (89 KB minified) + CSS (18 KB minified) drive ~90% of payload size.`
- **Fix Direction:** Move static JS/CSS out of inline srcdoc or shrink to a lightweight template so single-artifact renders stay under 32 KB.

## 3. Recommended Pre-Gate-3 Actions

1. Extract one canonical fail-closed `renderHardenedStudyArtifact(...)` helper and wire it into `mcp.ts`, `mcp-governance-routes.ts`, `mcp-runtime-routes.ts`, and `lib/mcp-builtin-study.mjs` (closes **`P14G2-P0-01`**, **`P14G2-P0-02`**, **`P14G2-P1-01`**).
2. Fix `study-rav-runner.ts` to parse Gemini JSON *before* marking circuit success, surface VLM errors explicitly, remove `gemini-3.8-flash`, and attach an `AbortController` to timed-out calls (closes **`P14G2-P1-02`**, **`P14G2-P2-01`**).
3. Prune the 6 Gate-1 `ARCHIVE` modules from `src/research/mcp/index.ts` and trim inline rendered HTML below 32 KB (closes **`P14G2-P1-03`**, **`P14G2-P2-02`**).

- Raw structured evidence: `benchmarks/phase14-gate2-report.json`.
