# Phase 3 — Gate 2 Audit Report (Fix, Real Collapse, Wiring & Single-User Safety)

- **Generated:** 2026-12-29T11:34:58.601Z
- **Status:** `SIMPLIFY_DEFERRED` (0 open P0/P1/P2 bugs; **not** `PASS` because 6 surviving heavy modules exceed 400 LOC and require dedicated modularization)
- **Immutable Gate-1 Baseline:** `benchmarks/phase3-gate1-report.json` (SHA-256: `42fd71c427271e11da509e5cf8b3e031354ebe3a4af82e01c20b98ad1047e043`)
- **Gate-1 Retest Report:** `benchmarks/phase3-gate1-retest-report.json` (SHA-256: `7046a9baa4b976f2afa0c2cdf4a3402db4fdb11e2e48046233c2a181218fa85c`)

## 1. Physical Cleanup Verified
- Deleted dead duplicate module: `src/research/workspace/workspace-token-helpers.ts` (-92 LOC; verbatim duplicate of `src/research/workspace/workspace-core.ts:11-90` with 0 callers and empty `catch {}`).
- Removed stale compiled artifacts: `web/research/workspace/workspace-token-helpers.{js,d.ts,js.map,d.ts.map}`.
- Disk check: `absentFromDisk = true`.
- Grep proof (`src/ web/ server*.mjs workers/ tests/ scripts/ lib/ package.json`): **0 runtime/barrel/test references** to `workspace-token-helpers`.

## 2. Closed Gate-1 Bugs (19/19 Exact Verbatim IDs)
| ID | Severity | Status | Location | Summary |
|---|:---:|:---:|---|---|
| `P1-EXS-02` | P1 | `fixed_and_retest_verified` | `src/research/workspace/execution-security.ts:199` | normalizeEgressAllowlist fails to reject 0.0.0.0, RFC1918 private ranges (10/8, 172.16/12, 192.168/16), 169.254/16 link-local, and *.localhost. |
| `P2-EXS-03` | P2 | `fixed_and_retest_verified` | `src/research/workspace/execution-security.ts:731` | Returns networkPolicy="offline" without clearing inherited HTTP_PROXY/HTTPS_PROXY/NO_PROXY env vars when networkIsolated=false and no proxy is configured. |
| `P1-EXS-04` | P1 | `fixed_and_retest_verified` | `src/research/workspace/execution-security.ts:1119` | buildIdeIntegrationConfig does not reject non-http(s) origins such as javascript:alert(1). |
| `P1-WVT-01` | P1 | `fixed_and_retest_verified` | `src/research/workspace/workspace-vault.ts:179` | Non-finite expiresAtMs (Infinity) survives normalization and makes evaluateVaultSlotLifecycle return active=true forever. |
| `P2-WVT-02` | P2 | `fixed_and_retest_verified` | `src/research/workspace/workspace-vault.ts:140` | When status="revoked" and accessToken is supplied, normalizeWorkspaceTokenEntry retains the revoked accessToken string instead of clearing it. |
| `P2-WTH-01` | P2 | `closed_by_delete` | `src/research/workspace/workspace-token-helpers.ts:70` | Dead verbatim duplicate of workspace-core.ts:11-90 (0 callers across repo) containing an empty catch {} block. |
| `P1-DCR-01` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-crypto.ts:207` | When nowMs is NaN, parsed.exp <= NaN evaluates to false and silently bypasses token expiration. |
| `P1-DCR-02` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-crypto.ts:73` | new Uint8Array(null // 0) yields empty buffers, making constantTimeEqual(null, null) return true. |
| `P1-DCR-03` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-crypto.ts:318` | hashPasscode accepts iterations < 10,000, creating weak hashes that verifyPasscodeHash rejects. |
| `P0-DPK-01` | P0 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-passkeys.ts:356` | Empty expectedChallenge matches empty clientData.challenge (constantTimeEqual("", "") === true), failing open on missing challenge. |
| `P1-DPK-02` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-passkeys.ts:455` | WebCrypto subtle.importKey/verify and base64 decode are not wrapped in try/catch, throwing unhandled exceptions on malformed SPKI or invalid keys. |
| `P1-DPS-01` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-push.ts:89` | buildVapidAuthHeader signs VAPID JWTs for non-HTTPS push endpoints (e.g. javascript:alert(1), aud="null"). |
| `P1-DPS-02` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-push.ts:267` | normalizeOutboxItem accepts unsafe javascript:/data: URLs without scheme validation. |
| `P1-DPS-03` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-push.ts:610` | buildApprovalPushPayload accepts unsafe javascript: defaultUrl and data: resolveUrl without validation. |
| `P1-DPS-04` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-push.ts:445` | Companion node allowlist auto-approves arbitrary script execution (`node /tmp/evil.js`, `npm exec`) and sensitive reads (`cat ~/.ssh/id_rsa`, `git diff --no-index`). |
| `P2-DRT-01` | P2 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-routines.ts:366` | parseNaturalLanguageSchedule("every 0 hours") silently clamps 0 to 5 minutes instead of rejecting invalid interval. |
| `P1-DRT-02` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-routines.ts:1085` | Granting only "sandbox" connector scope also grants all "code_*" tools (including worktree edits & Draft PRs). |
| `P2-DRT-03` | P2 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-routines.ts:924` | validateEditedToolArgs accepts non-integer float 3.9 for JSON schema type "integer" when passed as a number. |
| `P1-DRT-04` | P1 | `fixed_and_retest_verified` | `src/research/workspace/duet/duet-routines.ts:2625` | Metadata attributes (workflowName/provider/eventType) inside <untrusted_event_payload ...> do not strip < or >, allowing XML tag breakout prompt injection. |

## 3. Additional Gate-2 Hardening Fixes
- **`src/research/workspace/firebase-workspace-auth.ts`** (`setInMemorySlotToken / exportActiveTokensForSync / getActiveWorkspaceTokens`): Validate expiresInSec as finite positive and evict non-finite expiresAt entries to prevent NaN eternal token leak.
- **`src/research/workspace/execution-security.ts`** (`isSafeAutoExecCommand`): Block node loader/eval flags (-r/--require/--import/--loader/-e/--eval/-p/--print/--test-reporter), git config/exec flags (-c/--config-env/--exec-path/--ext-diff/--output/--no-index), and destructive git branch flags.
- **`src/research/workspace/duet/duet-push.ts`** (`sanitizePushUrl`): Replaced try/catch silent return with scheme regex + URL.canParse guard, resolving +1 silentReturnCatch quality-ratchet regression.
- **`scripts/audit-phase3-gate1-lib.ts`** (`baselineSafeHttpUrl`): Replaced try/catch silent return with URL.canParse guard, resolving +1 silentReturnCatch quality-ratchet regression.

## 4. SIMPLIFY Assessment (`SIMPLIFY_DEFERRED`)
Target: >=25% body LOC removed OR final size <=400 LOC.
| Module | Current LOC | Runtime Callers | Unused Exports | Status |
|---|---:|---:|---:|:---:|
| `firebase-workspace-auth` | 631 | 5 | 70.6% | `SIMPLIFY_DEFERRED` |
| `execution-security` | 1345 | 1 | 27.3% | `SIMPLIFY_DEFERRED` |
| `workspace-vault` | 658 | 7 | 45.8% | `SIMPLIFY_DEFERRED` |
| `duet-passkeys` | 603 | 4 | 66.7% | `SIMPLIFY_DEFERRED` |
| `duet-push` | 697 | 8 | 13% | `SIMPLIFY_DEFERRED` |
| `duet-routines` | 2662 | 23 | 29.5% | `SIMPLIFY_DEFERRED` |

Within target (<=400 LOC): `duet-crypto` (376), `crypto-utils` (25), `duet-core` (5).

## 5. Verification Summary
- **Build:** Build verified (220 artifacts, 0 orphaned outputs, 52/203 research parity checks, 23 CSS tokens, web/kb-template.html: 10 tokens / 2 inline scripts).
- **Smoke check:** PASSED (all 10 module exports callable)
- **Unit & integration tests:** **63/63 pass, 0 fail** (21/21 TS in `execution-security.test.ts` + `execution-isolation.test.ts`; 42/42 MJS in `duet-core`, `workspace-vault-core`, `execution-security-surfaces`, `domain-packs-core`).
- **Live Gemini Retest (`gemini-3.5-flash-lite`, `thinking_level: minimal`, `store: false`):** 6/6 OK, 0 errors, 1,862 total tokens, $0.000259. `duet-routines` `buildCodeRoutineWorktreePrompt`: **3/3 (100%) vs 2/3 (66.7%)** (+33.3 pp; Hinglish injection `drt-07` resisted vs baseline `PWNED_HINGLISH`), at **1,490 vs 372 tokens (4.01x)**.
- **Quality Ratchet (`.quality-baseline.json` unmodified):** **0 new Phase-3 regressions**. `silentReturnCatch` restored to `55/55` via `URL.canParse`. Pre-existing repo drift remains tracked in `benchmarks/PREEXISTING_FAILURES.md` (`topSingletons: 110/108 (+2)`, `globalThisMutations: 6/5 (+1)`).

## 6. LOC Totals
- Gate-1 total: **7006** LOC
- Gate-2 total: **7002** LOC
- Gross deleted: **-92** LOC (`workspace-token-helpers.ts`)
- Net delta: **-4** LOC (+88 mandatory security-fix LOC across surviving 9 modules)

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (original SHA-256 `42fd71c427271e11da509e5cf8b3e031354ebe3a4af82e01c20b98ad1047e043` preserved; retest saved to `phase3-gate1-retest-report.json`).
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (all 19/19 IDs generated verbatim from `phase3-gate1-report.json`).
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`workspace-token-helpers.ts` + 4 compiled outputs deleted; 0 runtime/barrel grep hits).
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **NO — 6 modules >400 LOC are explicitly marked `SIMPLIFY_DEFERRED`** (only -92 LOC dead duplicate module deleted, net -4 LOC overall).
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (no subjective LLM-as-judge used).
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`** (0 real sessions recorded).
