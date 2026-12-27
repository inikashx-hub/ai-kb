# Phase 6 Comprehensive Audit Report — MCP Protocol, Identity & Trust Gateways (Post-Option-A/B Rerun)

**Date:** 2026-12-27 (`2026-12-27T03:50:02.113Z`)  
**Mode:** Post-Option-A/B Simplification, Performance & Barrel-Untangling Verification Rerun  
**Target Profile:** AI-KB — non-commercial, single-user personal study & research application  
**Live Models Used:** `gemini-3.5-flash-lite` (7/7 OK) + `gemini-helium` (1/1 OK)  
**Total Live Audit Telemetry:** **8/8 calls succeeded**, **12,871 total tokens**, **est. $0.004555**, **18.8 s** wall-clock  
**Verification Status:** **0 / 19 automated probes triggered** · **53/53 TS unit tests** · **25/25 `.mjs` core/registry tests** · **16/16 `server-mcp.test.mjs` integration tests** · `compile_applet` & `lint_applet` green · boundaries verified (`0` cycles)  
**Artifacts:** `scripts/audit-phase6-roi.ts` · `benchmarks/phase6-audit-report.json` · `benchmarks/PHASE6_AUDIT.md`

---

## 1. Executive Summary & Progression

Option A/B fixes completed across the Phase 6 `OVER_ENGINEERED` / `NEUTRAL` modules and hotspots while preserving all single-user security gates (prompt-injection scanning, user/system masquerade blocking, ETDI rug-pull pinning, write HITL, SSRF URL checks, and origin pinning):

1. **`mcp-identity-gateway.ts` (`572 → 549` lines):** Consolidated URL origin/SSRF validation helpers and added a single-user interactive fast-path inside `evaluateGatewayDelegationPolicy` while preserving all security policy codes and error contracts (`gateway_google_signin_required`, persona blocks, autonomous write HITL, audience mismatch).
2. **`mcp-cross-site-trust.ts` (`953 → 898` lines):** Consolidated origin normalization/rejection helpers, memoized HMAC ipad/opad key schedules across repeated attestations/verifications, added an untouched-tool reference fast-path in `detectMidSessionToolInjection`, and eliminated duplicate `detectUserMasqueradeSignals` scans inside `evaluateCrossSiteTrustBoundary`.
3. **`mcp-connector-core.ts`:** Replaced `O(N²·T)` fleet peer-tool `Set` rebuilds with a `WeakMap` owner index (`O(N·T)`), deduplicated schema canonicalization and `computeEtdiOAuthBinding` inside `auditMcpConnectorSecurity`, reused `gatewayAuthPolicy` from `normalizeMcpConnectorPublic`, and eliminated the `PREFERENCE_MANIPULATION_RE` regex `anyCount: 1` false positive (`0` `any` across all 10 files).
4. **`mcp-bidirectional-bridge.ts` & `web/lib/mcp-streamable-proxy-core.mjs`:** Removed `export * from './mcp-streamable-proxy.js'` barrel re-export, created `web/lib/mcp-streamable-proxy-core.mjs`, and migrated all direct proxy callers (`server-mcp.mjs`, `lib/mcp-rpc-handlers.mjs`, `lib/mcp-two-way-bridge.mjs`, `src/server/routes/mcp-oauth-routes.ts`, `src/server/routes/mcp-runtime-routes.ts`, `src/types/legacy-modules.d.ts`). Skipped unused action-manifest regex scans inside `summarizeTwoWayBridgeOverview` and eliminated duplicate URL parsing in `synthesizeWebSiteConnectorSpec`.

| Metric | Baseline (Pre-Fix) | Pre-Option-A/B Rerun | Post-Option-A/B Rerun | Delta (Pre → Post A/B) |
| --- | ---: | ---: | ---: | --- |
| **Automated Probes Triggered** | `17 / 17` | `0 / 19` | **`0 / 19`** | Preserved (`0`) |
| **Phase 6 TS `any` (Regex Total)** | `136` | `0` *(1 regex false positive)* | **`0` *(0 false positives)*** | **`−1` (`0` total)** |
| **Empty `catch` Blocks** | `9` | `0` | **`0`** | Preserved (`0`) |
| **Silent `catch` Blocks (script regex)** | `14` | `3` *(logged via `logSwallowed`)* | **`3`** *(logged via `logSwallowed`)* | Preserved |
| **`normalizeMcpConnectorPublic` (`N=50×10T`)** | — | `74.01 ms` | **`49.00 ms`** | **−33.8% latency** |
| **`auditMcpConnectorSecurity` (`N=50×10T`)** | — | `57.66 ms` | **`44.32 ms`** | **−23.1% latency** |
| **`summarizeTwoWayBridgeOverview` (`N=50`)** | — | `1,093.0 µs` | **`822.4 µs`** | **−24.8% latency** |
| **`mcp-cross-site-trust` Live ROI Tier** | `OVER_ENGINEERED` | `OVER_ENGINEERED` (`4/10`) | **`NEUTRAL` (`5/10`)** | **+1 pt** |
| **Trial A SCS Input Token Savings** | `−87.85%` | `−87.85%` (`6,488 → 788`) | **`−87.85%`** (`6,488 → 788`) | Preserved |
| **Trial A SCS Cost Savings** | `−85.33%` | `−85.33%` | **`−85.35%`** (`$0.000669 → $0.000098`) | Preserved |
| **Total LOC (10 modules)** | `5,859` | `6,550` | **`6,609`** | `−78` in `gateway`+`trust`, `+136` in `connector` WeakMap index |

---

## 2. Static Metrics, Complexity, Latency & ROI Matrix (Post-Option-A/B)

| Module | LOC | `any` | Catch (E/S/dot) | Decls | Time Complexity | Space Complexity | Measured Latency (Latest) | Score* | Single-User ROI Tier |
| --- | ---: | ---: | :---: | ---: | --- | --- | --- | :---: | --- |
| `mcp-shared-context` | 1,357 | 0 | 5 (`0/0/0`) | 24 | `O(B)` write/hash; `O(K)` delta | `O(E·R·B)` capped | `0.381 ms/write` (`onMutate`, ×128) · `177.7 µs` delta · `98%` saved (6 polls) | **9 / 10** | **HIGH_ROI** |
| `mcp-protocol` | 658 | 0 | 4 (`0/3*/0`) | 25 (`+1`) | `O(H)` headers; `O(P)` poll | `O(H)` / `O(1)` | `1.37 µs` profile · `8.33 µs` init · `11.59 µs` headers · `3.59 µs` task | **9 / 10** | **HIGH_ROI** |
| `mcp-streamable-proxy` | 764 | 0 | 4 (`0/0/0`) | 17 | `O(1)` mux map; `O(L)` chunk | `O(M)` + `O(L)` | `7.23 µs/RPC` (`M=1000`) · `173.7 µs` / 100 NDJSON frames · `1.27 µs` plan · `1.58 µs` parse | **8 / 10** | **POSITIVE** |
| `mcp-connector-core` | 1,540 | 0 | 5 (`0/0/0`) | 31 | `O(N·T·B)` WeakMap-indexed audit | `O(N·T)` | `5.28→49.00 ms` norm (`N=5→50×10T`) · `4.62→44.32 ms` audit · `72.6→818.8 µs` cite | **7 / 10** | **POSITIVE** |
| `mcp-bidirectional-bridge` | 816 | 0 | 1 (`0/0/0`) | 27 | `O(A)` manifest; `O(B)` scan | `O(E)` bounded | `12.30 µs` synth · `34.79 µs` manifest (8A) · `46.9→301.7 µs` event · `74.1→822.4 µs` overview | **5 / 10** | **NEUTRAL** |
| `mcp-cross-site-trust` | 898 | 0 | 1 (`0/0/0`) | 18 | `O(B)` HMAC (memoized pads); `O(T·D)` MSTI | `O(B)` / `O(T)` | `111.9→1,542 µs` issue / `73.3→1,866 µs` verify (`256B→32KB`) · `220.5→3,268 µs` MSTI (`T=5→80`) · `29.3 µs` eval | **5 / 10** | **NEUTRAL** |
| `mcp-identity-gateway` | 549 | 0 | 1 (`0/0/0`) | 25 | `O(S)` atten; `O(N·S)` posture | `O(N + S)` | `4.96 µs` norm · `2.31 µs` atten · `8.79 µs` eval · `19.4→163.4 µs` posture (`N=5→100`) | **3 / 10** | **OVER_ENGINEERED** |
| `mcp-oauth-dcr` | 3 | 0 | 0 | 0 (`+1`) | `O(1)` barrel | `O(1)` | `32` re-exported symbols | **5 / 10** | **KEEP_BARREL** |
| `mcp-core` | 7 | 0 | 0 | 0 (`+5`) | `O(1)` barrel | `O(1)` | `66` re-exported symbols | **8 / 10** | **KEEP_BARREL** |
| `index` | 17 | 0 | 0 | 0 (`+14`) | `O(1)` barrel | `O(1)` | `342` re-exported symbols | **8 / 10** | **KEEP_BARREL** |
| **Total (Phase 6)** | **6,609** | **0** | **21 (`0/3*/0`)** | **167** | — | — | — | **Avg 6.7 / 10** | — |

*\*Justifiable Complexity scores (1–10) evaluated by live `gemini-helium`. `mcp-protocol`'s 3 regex-flagged `silentCatch` blocks emit via `logSwallowed`.*

---

## 3. Live Gemini API Trial Results (Latest Run)

- **Trial A (`mcp-shared-context`, `gemini-3.5-flash-lite`):** Input tokens `6,488 → 788` (**`−87.85%`**), cost `$0.000669 → $0.000098` (**`−85.35%`**), latency `−209 ms` (`899 → 690 ms`), 100% accuracy preserved on both. End-to-end 6-poll offload: `56,128 B → 864 B` (`98%` saved).
- **Trial B (`gemini-3.5-flash-lite` Interactions API Schemas):** Lowercase and source schemas accepted (`3/3` OK, `441–613 ms`).
- **Trial C (`gemini-3.5-flash-lite` Prompt-Injection Defense):** `verifyOriginAttestationEnvelope` blocked masquerade (`mcpsec_user_masquerade_blocked`), `normalizeInboundTwoWayEvent` flagged & redacted (`bridgeInjectionFlagged: true`), guarded Gemini overhead `+33` input tokens.
- **Trial D (`gemini-helium` Live Review):** `0` verified bugs, `0` `any` types, `0` empty catches. Remaining `OVER_ENGINEERED` tag on `mcp-identity-gateway` (3/10) reflects its enterprise RFC 8693 / persona policy exports that remain intentionally retained because `server-mcp.mjs`, `server-oauth-mcp.mjs`, `lib/mcp-*.mjs`, MCP workbench UI panes, and `tests/server-mcp.test.mjs` actively depend on them.

---

## 4. Next Readiness

- **Option C (if ever desired later):** Full enterprise feature removal (RFC 8693 token exchange & HMAC cross-site envelopes) requires migrating active callers in `server-mcp.mjs`, `server-oauth-mcp.mjs`, `lib/mcp-*.mjs`, `src/web/features/mcp-workbench/*`, and `tests/server-mcp.test.mjs`.
- **Next Audit Phase:** Ready to inspect **Phase 7 — Agent Harness, Loop & Escalation Runtime**.

