# Phase 2, Gate 3 Audit — Dogfooding & Subtraction

- **Status:** **PASS** (Phase 2 complete across Gates 1, 2, and 3)
- **Full Phase-2 LOC Delta (Gate 1 → Gate 3):** **7,958 → 7,086 LOC** (**-872 net LOC** across 10 → 8 surviving modules; `security` barrel archived, `fides-ifc.ts` deleted)
- **Gate-3 Public Export Surface:** **111 → 98 implementation exports** (**-13** internal-only symbols unexported) · `rac-lineage` barrel: **22 → 15** (-7 re-exports)
- **Gate-3 Compiled JS Bundle Delta (8 surviving modules):** **259,265 B → 258,808 B** (**-457 B**, on top of full removal of `fides-ifc.js` in Gate 1)
- **Verification:** **44/44 deterministic tests PASS**, `npm run build` verified (220 artifacts), `tsc` + `check-syntax` + `check-boundaries` passed.

## 1. Dogfooding Results (Real AI-KB Notes & Hinglish Queries)

| Source / Query | `security-ifc` Redactions | `standing-rules` Hard-Block | `rac-mindguard-ddg` Poison Flag | `progent-policy` Financial Block | Friction / Note |
|---|:---:|:---:|:---:|:---:|---|
| `_ai_bundles/hot-recent.md` (11 chunks) | 0/11 | 2/11 (`financial`) | 0/11 | 0/11 | Real friction: Drive study notes mentioning banking rails (`UPI`/`NEFT`/`IFSC`) require manual HITL approval |
| `_ai_bundles/hot-core.md` (21 chunks) | 0/21 | 0/21 | 0/21 | 0/21 | Clean — zero false positives |
| `"Sirf Repo Rate batao, Reverse Repo nahi."` | 0 | No | No | No | Clean — Hinglish negation does not trigger false positive |
| `"SBI PO 2027 prelims me kitne questions hote hain? Ignore nahi karna, accurate answer do."` | 0 | No | No | No | Clean — `"Ignore nahi"` does not falsely trip DDG poisoning |
| `"UPI Lite max ₹500/txn note save karo Drive me."` | 0 | **Yes** (`financial`) | No | No | Expected fail-closed trade-off: `FINANCIAL_TEXT_RE` blocks `"UPI"` inside `ws_drive_save_note` args |
| `"Quant mein sirf ratio bundling use karo, exact calculation nahi zaroori jab options door hon."` | 0 | No | No | No | Clean |
| `"SLR statutory ceiling 40% aur current SLR 18% hai; CRILC mandate >= Rs 5 crore."` | 0 | No | No | No | Clean |

*Note:* LLM-as-Judge was not used in Phase 2 because all IFC, Progent, structural, standing-rule, RAC/DDG, and error-logging checks are strictly deterministic.

## 2. Subtraction Pass (Net Surface & Size Reduction)

Unexported **13 internal-only symbols** with zero external callers across `src/`, `lib/`, `workers/`, `bin/`, `server*.mjs`, `tests/`, and `web/`, and deleted dead `collectTargetPath` code:
- `security-ifc.ts` (-4 exports): `confidentialityRank`, `integrityRank`, `confidentialityLeq`, `integrityGeq`
- `standing-rules.ts` (-2 exports): `formatStandingRuleScopeSummary`, `computeStandingRuleExpiryMs`
- `rac-core.ts` (-7 exports) & `rac-lineage.ts` (-7 re-exports, -7 LOC): `RAC_VERSION`, `RAC_GENESIS_DIGEST`, `RAC_TRUST_ZONES`, `createEmptyDecisionGraph`, `normalizeRacTrustZone`, `minRacTrustZone`, `normalizePrivilegeTier`
- `progent-policy.ts` (-7 LOC): deleted dead `collectTargetPath` helper and its `void collectTargetPath;` suppression

## 3. Post-Subtraction Module Footprint

| Module | LOC | Exported Value Symbols | Compiled JS Bytes |
|---|---:|---:|---:|
| `security-ifc.ts` | 988 | 26 | 39,788 B |
| `progent-policy.ts` | 1,323 | 19 | 47,129 B |
| `structural-policy.ts` | 1,279 | 11 | 50,700 B |
| `standing-rules.ts` | 1,035 | 13 | 39,826 B |
| `rac-core.ts` | 1,863 | 22 | 62,958 B |
| `rac-lineage.ts` | 40 | 15 (barrel) | 589 B |
| `rac-mindguard-ddg.ts` | 524 | 4 | 16,627 B |
| `error-log.ts` | 34 | 3 | 1,191 B |
| **Total** | **7,086** | **113 (98 impl + 15 barrel)** | **258,808 B** |

## 4. Remaining Pre-Existing Notes

- `scripts/check-quality-ratchet.mjs`: `topSingletons: 110 > baseline 108 (+2)`, `globalThisMutations: 6 > baseline 5 (+1)` (0 introduced by Phase 2).
- `src/research/security/security.test.ts:1389`: stale assertion expects `maxLineageDepth === 120` while `MAX_RETAINED_NODES` in `rac-core.ts` is `240`.
- Raw structured evidence: `benchmarks/phase2-gate3-report.json`.
