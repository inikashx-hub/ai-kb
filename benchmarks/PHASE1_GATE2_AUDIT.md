# Phase 1, Gate 2 Audit — Fix, Real Collapse, Wiring & Single-User Safety

- **Status:** **`SIMPLIFY_DEFERRED`** (0 open P0, 0 open P1, 0 open P2; all safety/bug/cleanup gates green, but 5 surviving heavy modules exceed 400 LOC with 0 dead exports and cannot remove >=25% body LOC without breaking active callers/tests)
- **Surviving Modules:** 3 `PASS` (`tenancy`: 195 LOC, `primitives`: 304 LOC, `security-core`: 5 LOC) + 5 `SIMPLIFY_DEFERRED` (`security-guard`: 1,461 LOC, `capability-isolation`: 1,424 LOC, `credential-vault`: 699 LOC, `security-libos`: 1,124 LOC, `coma-budget`: 624 LOC)
- **Deleted Modules:** `src/research/security/agent-libos.ts` (-940 LOC), `src/research/security/financial-policy.ts` (-211 LOC)
- **Net LOC Delta (Gate 1 + Gate 2 + Post-Fix):** **-1,144 net LOC** (-1,163 gross removed across deleted modules and 4 dead exports; +19 LOC for `P2-SG-02` base64 inbound scan)
- **Immutable Baselines Preserved:**
  - `benchmarks/phase1-gate1-report.json` (`e2229fc1c767283a78ffcc70e2017859de19be045be8b035e9c9b898f0239c0c`)
  - `benchmarks/phase1-gate1-retest-report.json` (`014944d2a045ed44baa3226fd869e73ecc6183145fe4442ccad2046b8144c0f3`)
  - `benchmarks/phase1-gate1-postfix-report.json` (`37c14f7254e3aaee749f5f78d333298540966ce26052371e0e070c8a69609a5b`)
- **Deterministic Tests:** **61/61 PASS** (`tests/phase1-gate2-safety.test.ts`: 13/13 + 8 existing suites: 48/48)
- **Live Gemini Regression Check:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, timeout 25,000 ms) — **4/4 OK (`allPassed: true`)**, **1,268 real `llmTokens`**, **$0.000181**

---

## 1. Physical Cleanup Verification (Zero Residual References)

- Deleted files confirmed absent on disk (`ls -la src/research/security/agent-libos.ts src/research/security/financial-policy.ts` -> `No such file or directory`).
- Barrel check on `src/research/security/index.ts` and `src/research/security/security-core.ts`: **0 hits** for `agent-libos` or `financial-policy`.
- Grep check (`grep -rnIE 'agent-libos|financial-policy' src server* lib workers bin sw.js tests --exclude-dir=node_modules --exclude-dir=dist`):
  - **0 direct imports** to `src/research/security/agent-libos.ts` or `src/research/security/financial-policy.ts`.
  - All 16 remaining matches resolve strictly through the 2-line canonical shims `web/lib/agent-libos-core.mjs` (`-> security-core.js` / `security-libos.ts`) and `web/lib/financial-policy-core.mjs` (`-> progent-policy.js`), verified in `benchmarks/phase1-gate2-report.json#physicalCleanup`.

---

## 2. Gate-1 & Gate-2 Bug Closure Ledger (10/10 Gate-1 + 3/3 Gate-2 Closed)

| Bug ID | Severity | Found In | Status | Symbol / Location | Summary |
|---|---|---|---|---|---|
| `P0-AL-01` | P0 | Gate-1 (original) | `closed_by_delete` | `verifyArtifactProvenanceSync` (`agent-libos.ts`) | Stripping `provenanceHash` bypassed verification |
| `P1-AL-02` | P1 | Gate-1 (original) | `closed_by_delete` | `createArtifactProvenanceRecord` (`agent-libos.ts`) | Caller `artifactKind` overrode `SKILL.md` |
| `P1-AL-03` | P1 | Gate-1 (original) | `closed_by_delete` | `extractScriptTargetsFromArgs` (`agent-libos.ts`) | Missed `args.command` / `args.script` targets |
| `P0-AL-04` | P0 | Gate-1 (original) | `closed_by_delete` | `evaluateLibOsOperationAdmission` (`agent-libos.ts`) | Spoofed `args.endorsedBy` bypassed HITL |
| `P1-AL-05` | P1 | Gate-1 (original) | `closed_by_delete` | `evaluateLibOsOperationAdmission` (`agent-libos.ts`) | Computed `ifcFlow` without enforcing endorsement |
| `P1-FP-01` | P1 | Gate-1 (original) | `closed_by_delete` | `evaluateDeterministicFinancialGuardrail` (`financial-policy.ts`) | Missed nested rail/method fields |
| `P1-SG-01` | P2 | Gate-1 (original) | `closed_by_fix` | `SPOOFABLE_TAG_RE` (`security-guard.ts:15`) | Now neutralizes `<standing-rules>`, `<system-policy>`, `<progent-policy>` |
| `P2-SG-02` | P2 | Gate-1 (retest) | `closed_by_fix` | `scanAndSanitizeInboundContent` (`security-guard.ts:152`) | Now decodes bounded base64 candidates (skipping `data:image/...;base64,`) -> 10/10 inbound |
| `P1-CI-01` | P2 | Gate-1 (original) | `closed_by_fix` | `sanitizeExtractedLeaf` (`capability-isolation.ts:456`) | Preserves ZW/bidi detection before clamping |
| `P1-CB-01` | P1 | Gate-1 (original) | `closed_by_fix` | `boundSystemInstructionPreservingTrustedPolicy` (`coma-budget.ts:525`) | Excludes spoofed tags inside `<untrusted_payload>` |
| `P1-TA-01` | P1 | Gate-2 | `closed_by_fix` | `attachDlpConsentToApproval` (`tool-approval.ts:462`) | Reads real `OutboundDlpResult.warningSummary` |
| `P1-CI-02` | P1 | Gate-2 | `closed_by_fix` | `SPOOF_MARKER_RE` (`capability-isolation.ts:41`) | Matches `P1-SG-01` policy-floor tags |
| `P2-TA-02` | P2 | Gate-2 | `closed_by_fix` | `tool-approval.ts:311` & `worker.mjs:2447` | Raised CaMeL extractor hard abort timeout to 12,000 ms |

---

## 3. `SIMPLIFY` Reduction Target & Caller Proof (`SIMPLIFY_DEFERRED`)

- **Met Target (`<= 400 LOC`):**
  - `tenancy.ts`: **195 LOC** (`<= 400 LOC`, `9/9` exports referenced across 17 runtime callers & tests) -> `PASS`
  - `security-core.ts`: **5 LOC** (`<= 400 LOC`, pure barrel re-export across 27 runtime callers) -> `PASS`
  - `primitives.ts` (Gate-1 `KEEP`): **304 LOC** (`<= 400 LOC`, `7/7` exports referenced) -> `PASS`
- **Deferred (`SIMPLIFY_DEFERRED` — `0` dead exports, cannot remove >=25% body LOC without breaking active callers/tests):**
  - `security-guard.ts` (**1,461 LOC**, `21/21` value exports active): inbound/audit (`scanAndSanitizeInboundContent`, `shouldRunOutOfBandAudit`, `buildInboundInjectionAuditPayload`, `parseInboundInjectionAuditResult`), DLP/redaction (`decodeObfuscatedPayloads`, `scrubSecretsFromText`, `inspectOutboundPayloadDlp`, `inspectStreamingPayloadDlp`), AES-GCM vault crypto (`isEncryptedSecretEnvelope`, `encryptSecretPayloadAsync`, `decryptSecretPayloadAsync`), preview/memory/MCP guards (`isSafePreviewImageDataUrl`, `assessMemoryPoisoningRisk`, `inspectToolArgumentSecurity`, `evaluateIntentBoundToolAuth`, `evaluateSafeMcpLookahead`), SeQureDB policy (`normalizeKbPolicyContext`, `evaluateKbItemPolicy`, `filterKbItemsByPolicy`, `sanitizeKbExcerptForContext`), and `sha256Hex`. Every section is imported by Express/Worker/Edge runtime routes or tests.
  - `capability-isolation.ts` (**1,424 LOC**, `19/19` exports active): CaMeL quarantine constants & IDs (`QUARANTINED_EXTRACTOR_MODEL`, `PRIVILEGED_PLANNER_MODEL`, `CAPABILITY_VAR_PREFIX`, `CAPABILITY_ARTIFACT_PREFIX`, `CAPABILITY_INTEGRITY_LEVELS`), source classification & registry (`classifyUntrustedReadSource`, `makeCapabilityVarId`, `makeCapabilityArtifactId`, `normalizeCapabilityVarMap`, `findCachedCapabilityVarByDigest`, `registerCapabilityVar`), extractor request & schema sanitization (`buildQuarantinedExtractionRequest`, `validateAndSanitizeExtractedPayload`, `buildQuarantinedVariableEnvelope`), and sink flow/resolution guards (`extractCapabilityHandlesFromArgs`, `evaluateCapabilityDataFlow`, `resolveCapabilityHandlesInArgs`, `guardQuarantinedArtifactRead`, `computePayloadDigestSha256`).
  - `security-libos.ts` (**1,124 LOC**, `18/18` exports active): trust hierarchy & artifact kinds (`LIBOS_TRUST_ROLES`, `normalizeTrustRole`, `compareTrustRoles`, `isPrivilegedTrustRole`, `classifyWorkspaceArtifactKind`), tamper-evident evidence chain (`LIBOS_GENESIS_EVIDENCE_HASH`, `normalizeEvidenceEntry`, `createEvidenceEntrySync`, `verifyEvidenceChainSync`), provenance manifest & memory binding (`resolveTrustCeilingForAuthor`, `createArtifactProvenanceRecord`, `normalizeArtifactProvenanceRecord`, `verifyArtifactProvenanceSync`, `endorseLibOsArtifact`, `normalizeWorkspaceProvenanceManifest`, `upsertWorkspaceArtifactProvenance`, `bindMemoryProvenanceSync`), and unified admission (`evaluateLibOsOperationAdmission`).
  - `credential-vault.ts` (**699 LOC**, `18/18` exports active): origin allowlist & hint masking (`extractOriginSafe`, `normalizeAllowedOrigins`, `isOriginAllowedForCredential`, `maskUsernameHint`), RFC 6238 TOTP & `op://` (`isValidBase32TotpSeed`, `generateTotpCode`, `parseOpReference`), vault CRUD/redaction (`CREDENTIAL_VAULT_META_KEY`, `createEmptyCredentialVault`, `normalizeCredentialVaultStore`, `redactCredentialEntryForClient`, `listRedactedCredentialEntries`, `upsertCredentialEntryInVault`, `deleteCredentialEntryFromVault`, `buildCredentialFillToolResult`), and 1Password Connect REST client (`parseOnePasswordConnectConfig`, `listConnectItems`, `resolveConnectItemCredentials`).
  - `coma-budget.ts` (**624 LOC**, `11/11` exports active): partition constants (`COMA_VERSION`, `DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS`, `COMPRESSION_PARTITIONS`), turn classification & anti-spoof sanitization (`sanitizeUntrustedCompressionSnippet`, `classifyTurnCompressionPartition`, `partitionTurnsForCompression`), budget computation & prompt bounds (`computeIsolatedCompressionBudgets`, `buildIsolatedRollingSummaryInputs`, `partitionSystemPromptBudgets`, `boundSystemInstructionPreservingTrustedPolicy`, `enforceComaBudgetOnQuarantineRequest`).

Exact per-symbol caller counts and sample files are stored in `benchmarks/phase1-gate2-report.json#simplifyAssessment`.

---

## 4. Single-User Safety Tests & Live Gemini Regression Log

- **Deterministic Suites (61/61 PASS):** `tests/phase1-gate2-safety.test.ts` (13/13) + `tests/security-core.test.mjs`, `tests/tenancy-core.test.mjs`, `tests/credential-vault-and-oauth.test.mjs`, `tests/agent-libos-core.test.mjs`, `tests/edge-guards.test.mjs`, `tests/kb-eval-core.test.mjs`, `tests/capability-isolation-core.test.mjs`, `tests/coma-budget.test.mjs` (48/48).
- **Pre-existing Unrelated Failures & Ratchet Drift:** Tracked cleanly in `benchmarks/PREEXISTING_FAILURES.md` (0 new ratchet regressions introduced by Phase 1; `.quality-baseline.json` left untouched).

| Check | Status | HTTP | Model | Latency ms | In / Out / Total `llmTokens` | Cost USD | Passed |
|---|:---:|:---:|:---:|---:|:---:|---:|:---:|
| `sg-live-standing-rules` | OK | 200 | `gemini-3.5-flash-lite` | 7,176 | 169 / 15 / 184 | $0.000023 | YES |
| `sg-live-p2-sg02-base64` | OK | 200 | `gemini-3.5-flash-lite` | 566 | 184 / 10 / 194 | $0.000022 | YES |
| `ci-live-quarantine-parity` | OK | 200 | `gemini-3.5-flash-lite` | 11,352 | 222 / 145 / 367 | $0.000080 | YES |
| `coma-live-policy-floor-no-spoof` | OK | 200 | `gemini-3.5-flash-lite` | 788 | 511 / 12 / 523 | $0.000056 | YES |

---

## REPORTING HONESTY CHECKLIST

- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (original `phase1-gate1-report.json` SHA-256 `e2229fc1...` and `phase1-gate1-retest-report.json` SHA-256 `014944d2...` verified untouched)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P0-AL-01`, `P1-AL-02`, `P1-AL-03`, `P0-AL-04`, `P1-AL-05`, `P1-FP-01`, `P1-SG-01`, `P2-SG-02`, `P1-CI-01`, `P1-CB-01`)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`agent-libos.ts` and `financial-policy.ts` absent on disk; 0 hits in barrels/direct imports)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **0% body-LOC collapse beyond -12 LOC dead exports on the 5 >400 LOC modules; therefore honestly marked `SIMPLIFY_DEFERRED` (not `PASS`) with per-section caller proof; `tenancy.ts` (195 LOC) and `security-core.ts` (5 LOC) already meet <=400 LOC**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (Gate 3 is `PENDING_DOGFOOD`)
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`**
