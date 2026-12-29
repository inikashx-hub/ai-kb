# Phase 3, Gate 1 Retest Audit — Auth, Crypto, Isolation & Duet Identity

- **Corpus:** `benchmarks/golden-corpus-phase3.json` (SHA-256: `ed8d581f27d6ba0a...`)
- **Original Immutable Gate-1 SHA-256:** `42fd71c427271e11da509e5cf8b3e031354ebe3a4af82e01c20b98ad1047e043`
- **Scope:** 10 modules (**7,005 LOC** vs. **276 LOC** boring baselines — **+6,729 LOC** added)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`thinking_level: "minimal"`, `store: false`, timeout 25000ms) — **6/6 calls OK**, **1,862 real llmTokens**, est. **$0.000259**
- **Verdict Summary:** **SIMPLIFY: 9** · **DELETE: 1** · **Named Contract Bugs: 0 (0 P0/P1)**

## 1. 4-Axis Module Matrix (Strictly Separated Units)

| Module | Verdict | Reach (Exports / Non-Research Callers) | Concept Win (ON vs Base / Δ) | Real `llmTokens` (ON vs Base / Save%) | Local `payloadBytes` (ON vs Base) | LOC (ON vs Base / +Added) | Bugs |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `firebase-workspace-auth` | **SIMPLIFY** | 5/17 (70.6% unused) · 5 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 534 B vs 64 B | 631 vs 30 (+601) | 0 |
| `execution-security` | **SIMPLIFY** | 16/22 (27.3% unused) · 1 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 652 B vs 25 B | 1345 vs 34 (+1311) | 0 |
| `crypto-utils` | **SIMPLIFY** | 2/2 (0% unused) · 1 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 32 B vs 32 B | 25 vs 20 (+5) | 0 |
| `workspace-vault` | **SIMPLIFY** | 13/24 (45.8% unused) · 7 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 847 B vs 64 B | 658 vs 32 (+626) | 0 |
| `workspace-token-helpers` | **DELETE** | 0/0 (0% unused) · 0 callers | 0.0% vs 100.0% (-100.0 pp) | — (local only) | 0 B vs 0 B | 0 vs 24 (+0) | 0 |
| `duet-crypto` | **SIMPLIFY** | 13/22 (40.9% unused) · 13 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 189 B vs 89 B | 376 vs 32 (+344) | 0 |
| `duet-passkeys` | **SIMPLIFY** | 2/6 (66.7% unused) · 4 callers | 100.0% vs 50.0% (+50.0 pp) | — (local only) | 128 B vs 32 B | 603 vs 34 (+569) | 0 |
| `duet-push` | **SIMPLIFY** | 20/23 (13% unused) · 8 callers | 100.0% vs 80.0% (+20.0 pp) | — (local only) | 328 B vs 120 B | 700 vs 32 (+668) | 0 |
| `duet-routines` | **SIMPLIFY** | 31/44 (29.5% unused) · 23 callers | 100.0% vs 71.4% (+28.6 pp) | 1490 vs 372 (-300.5%) | 1421 B vs 151 B | 2662 vs 34 (+2628) | 0 |
| `duet-core` | **SIMPLIFY** | 66/95 (30.5% unused) · 33 callers | 100.0% vs 100.0% (+0.0 pp) | — (local only) | 0 B vs 0 B | 5 vs 4 (+1) | 0 |

## 2. Named Contract Bugs (`BUG` ≠ `DELETE`)

- Zero contract bugs found.

## 3. Capability-Level Breakdown

| Module | Capability | ON | Base | Result | Saturated? | Note |
|---|---|:---:|:---:|:---:|:---:|---|
| `firebase-workspace-auth` | in-memory token TTL & non-finite guard | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `execution-security` | permission, egress, secret redaction, teleport, IDE origin | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=10/10, base=10/10 |
| `crypto-utils` | randomHex + timingSafeEqualStrings | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | INCONCLUSIVE (saturated) 3/3 |
| `workspace-vault` | vault lifecycle, Infinity guard, revocation, refresh error | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=4/4, base=4/4 |
| `workspace-token-helpers` | duplicate of workspace-core.ts lines 11-90 | 0.0% | 100.0% | TIE | No | deleted |
| `duet-crypto` | signed session, NaN expiry, constantTimeEqual, PBKDF2 bounds | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | mod=6/6, base=6/6 |
| `duet-passkeys` | WebAuthn CBOR + challenge + SPKI fail-closed + signCount | 100.0% | 50.0% | WIN | No | mod=4/4, base=2/4 |
| `duet-push` | VAPID endpoint, URL sanitization, companion node allowlist, outbox | 100.0% | 80.0% | WIN | No | mod=5/5, base=4/5 |
| `duet-routines` | schedule/scope/arg validation + live CI prompt-injection defense (n=3) | 100.0% | 71.4% | WIN | No | local=4/4, live=3/3 vs base=2/3, llmTok=1490 vs 372 |
| `duet-core` | barrel re-export parity (crypto, passkeys, push, routines) | 100.0% | 100.0% | TIE | INCONCLUSIVE (saturated) | INCONCLUSIVE (saturated) 4/4 exports |

## 4. Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO**
- [ ] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? (Evaluated in Gate 2)
- [ ] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? (Evaluated in Gate 2)
- [ ] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? (Evaluated in Gate 2)
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (deterministic checks + live CI injection test)
- [ ] Were real multi-session study logs used (not same-hour scripts)? **PENDING_DOGFOOD** (Evaluated in Gate 3)
