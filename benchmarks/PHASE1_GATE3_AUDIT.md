# Phase 1, Gate 3 Audit — Real Subtraction & Dogfooding Status

- **Status:** **`PENDING_DOGFOOD`** (`dependable: false`)
- **Gate-2 Status Dependency:** `SIMPLIFY_DEFERRED` (5 surviving modules `>400 LOC` still have 0 dead exports and await architectural collapse)
- **Dogfooding Evidence:** **0 real multi-session AI-KB study/research logs** in runtime state (`.data/workspace-local.sqlite`: `agent_runs=0`, `study_chats=0`, `threads=0`, `browser_sessions=0`). Prior same-day checks on `_ai_bundles/hot-core.md` / `hot-recent.md` and 4 synthetic Hinglish prompts (`2026-12-29T08:13Z`) are scripted checks and are explicitly excluded under Gate-3 anti-theater rules.
- **Blind A/B LLM-as-Judge:** **N/A** (all Phase-1 security guard, DLP, provenance, capability-isolation, vault, tenancy, and budget checks are deterministic and assertion-verified).
- **Phase-1 Net LOC Delta (All 10 Original Modules):** **6,963 -> 5,817 LOC** (**-1,146 net LOC**; `-19` LOC in Gate-3 DRY branch subtraction).
- **Surviving 8 Non-Deleted Modules LOC Delta:** **5,812 -> 5,817 LOC** (**+5 net LOC** — explained below).
- **Immutable Baselines Preserved:**
  - `benchmarks/phase1-gate1-report.json` (`e2229fc1c767283a78ffcc70e2017859de19be045be8b035e9c9b898f0239c0c`)
  - `benchmarks/phase1-gate1-retest-report.json` (`014944d2a045ed44baa3226fd869e73ecc6183145fe4442ccad2046b8144c0f3`)
  - `benchmarks/phase1-gate1-postfix-report.json` (`37c14f7254e3aaee749f5f78d333298540966ce26052371e0e070c8a69609a5b`)
  - `benchmarks/phase1-gate2-report.json` (`b451e42e3e572598650945b2a09946b9009cf419e05b24aa13688f811ca177a6`)

---

## 1. Per-Module Subtraction Ledger (Real Deletions Only — No Unexport/JSDoc Counts)

| Module | `gate1Loc` | `gate2Loc` | `gate3Loc` | Gate-3 Step Delta | Net Delta (`gate3 - gate1`) | Notes / Mandatory Addition Explanation |
|---|---:|---:|---:|---:|---:|---|
| `security-guard` | 1,442 | 1,461 | 1,461 | 0 | **+19** | Mandatory `P2-SG-02` fix (base64 inbound injection scan, 10/10 vs 3/10 baseline) |
| `capability-isolation` | 1,423 | 1,424 | 1,424 | 0 | **+1** | Mandatory `P1-CI-01`/`P1-CI-02` sanitization fixes, partially offset by -4 dead export |
| `credential-vault` | 700 | 699 | 693 | **-6** | **-7** | Gate-2 `-1` dead export + Gate-3 `-6` (`sanitizeConnectOrigin` deduplication) |
| `agent-libos` | 940 | 0 | 0 | 0 | **-940** | Deleted legacy module (canonicalized on `security-libos.ts`) |
| `security-libos` | 1,133 | 1,124 | 1,124 | 0 | **-9** | Gate-2 `-7` dead exports (`minTrustRole`, `isSelfAuthoredExecutionTarget`) + header cleanup |
| `tenancy` | 195 | 195 | 195 | 0 | **0** | Unchanged lean module (`<=400 LOC`) |
| `coma-budget` | 610 | 624 | 611 | **-13** | **+1** | Mandatory `P1-CB-01` untrusted-wrapper exclusion (+14), offset by Gate-3 `safeStringifyPart` (-13) |
| `financial-policy` | 211 | 0 | 0 | 0 | **-211** | Deleted legacy module (canonicalized on `progent-policy.ts`) |
| `primitives` | 304 | 304 | 304 | 0 | **0** | Unchanged lean `KEEP` module (`<=400 LOC`) |
| `security-core` | 5 | 5 | 5 | 0 | **0** | Pure barrel (`<=400 LOC`) |
| **Total (All 10)** | **6,963** | **5,836** | **5,817** | **-19** | **-1,146** | Net `-1,146 LOC` overall |
| **Surviving 8** | **5,812** | **5,836** | **5,817** | **-19** | **+5** | Mandatory bug fixes (`P2-SG-02`, `P1-CI-01/02`, `P1-CB-01`) minus `-33` dead/DRY deletions |

### Real Dead Code & Duplicated Branches Deleted (Excluding Unexports & JSDoc Trims)

1. `src/research/security/agent-libos.ts` (-940 LOC, Gate 1/2): deleted entire duplicate libOS module with 5 P0/P1 bugs.
2. `src/research/security/financial-policy.ts` (-211 LOC, Gate 1/2): deleted entire duplicate financial guardrail module (`P1-FP-01`).
3. Dead exports (-12 LOC, Gate 2): `summarizeCapabilityVarsForCheckpoint` (-4), `CREDENTIAL_PROVIDERS` (-1), `minTrustRole` (-3), `isSelfAuthoredExecutionTarget` (-4).
4. `src/research/security/coma-budget.ts` (-16 LOC body / -13 net step LOC, Gate 3): collapsed 4 duplicated `try { JSON.stringify(...) } catch { logSwallowed(...) }` blocks across `serializeTurnPartsForInspection` and `formatTurnSummaryLine` into `safeStringifyPart`.
5. `src/research/security/credential-vault.ts` (-6 net step LOC, Gate 3): collapsed duplicated 1Password Connect host URL/localhost origin checks across `parseOnePasswordConnectConfig` and `connectApiFetchJson` into `sanitizeConnectOrigin`.
6. Note: The earlier same-day Gate-3 script only unexported 13 internal symbols; unexports are explicitly excluded from real subtraction counts.

---

## 2. Dogfooding Requirements to Exit `PENDING_DOGFOOD`

- Log real multi-session AI-KB study/research usage across separate sessions (`date`, `task`, `actual prompt/query`, `friction observed`, `outcome`) exercising wired Express/Worker security paths (`security-guard`, `capability-isolation`, `credential-vault`, `security-libos`, `tenancy`, `coma-budget`).
- Resolve `SIMPLIFY_DEFERRED` on the 5 `>400 LOC` modules (or achieve `>=25%` real body-LOC collapse per module) so Gate 2 reaches `PASS`.
- Structured evidence: `benchmarks/phase1-gate3-report.json`.

---

## REPORTING HONESTY CHECKLIST

- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (`phase1-gate1-report.json` SHA-256 `e2229fc1...` and `phase1-gate1-retest-report.json` SHA-256 `014944d2...` verified untouched)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **YES** (`P0-AL-01`, `P1-AL-02`, `P1-AL-03`, `P0-AL-04`, `P1-AL-05`, `P1-FP-01`, `P1-SG-01`, `P2-SG-02`, `P1-CI-01`, `P1-CB-01`)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **YES** (`agent-libos.ts` and `financial-policy.ts` absent on disk; 0 hits in barrels/direct imports)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **-19 LOC DRY deduplication in Gate 3 (`coma-budget.ts` `-13`, `credential-vault.ts` `-6`) plus `-1,163 LOC` deleted modules/dead exports across Gate 1–2; 5 `>400 LOC` modules remain honestly `SIMPLIFY_DEFERRED`**
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (all Phase-1 security behaviors are deterministic; LLM-as-Judge not applicable)
- [x] Were real multi-session study logs used (not same-hour scripts)? **`PENDING_DOGFOOD`** (`0` logged multi-session AI-KB study/agent sessions on disk; same-day scripted checks excluded)
