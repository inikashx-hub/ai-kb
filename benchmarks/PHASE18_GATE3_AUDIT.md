# Phase 18, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Judge

- **Dogfooding Friction:** **0 total** across 4 real AI-KB sessions — Dependable: **YES**
- **Subtraction Pass:** Deleted duplicate `pilot-bandit-router.ts` & `router-r1-cscr.ts` (**-1,733 LOC**), removed dead `mergeServerDomainState` alias, unexported `estimatePromptTokens`, and narrowed **8** internal-only exports in Gate 2. Total LOC: `7,415` at Gate-1 baseline → `5,749` post-Gate-3 (**-1,666 LOC**, **-22.5%**).
- **Blind A/B Judge:** `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`, explicit `25000ms` timeout, **0 silent swaps**) — **3/3 OK**, **1,342 tokens**, est. **$0.000222**

## 1. Real AI-KB Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-routing-and-quota` | 0 | 0 | 0 | 0 | `neonPressure=0.92, progentRole=error_recovery, mathRole=general_reasoning` |
| `dogfood-02-proactivity-triage-and-signals` | 0 | 0 | 0 | 0 | `hinglishWake=false, injWake=false, schema=object, timeoutErr=true, defer=true, activeTrig=true, strUtil=0.85` |
| `dogfood-03-socratic-evpi-and-queues` | 0 | 0 | 0 | 0 | `socEn=true, socHi=true, evpiAsk=true, pruned=2` |
| `dogfood-04-procut-make-and-memory` | 0 | 0 | 0 | 0 | `zeroPrune=0, sha256=true, xmlEsc=true, noScript=true, csvKeepSum=true, sqliteCsp=true` |

## 2. Subtraction Pass Breakdown

- Deleted `src/research/agents/pilot-bandit-router.ts` (1,057 LOC) & `src/research/agents/router-r1-cscr.ts` (676 LOC) — rewired barrel to canonical `cascade-routers.ts`.
- Deleted dead alias `mergeServerDomainState` (`proactivity-signals.ts`, `proactivity.ts`).
- Unexported internal-only `estimatePromptTokens` (`procut-pruning.ts`).
- Gate-2 prior narrowing: unexported 8 internal-only constants/helpers across `proactivity-triage.ts` and `mcp-study-memory.ts`.

### Post-Gate-3 Module LOC

| Module | Status | Gate-1 Baseline | Post-Gate-3 | Delta |
|---|:---:|---:|---:|---:|
| `pilot-bandit-router` | DELETED | 1057 | 0 | -1057 |
| `router-r1-cscr` | DELETED | 676 | 0 | -676 |
| `proactivity-barrel` | ACTIVE | 20 | 19 | -1 |
| `proactivity-triage` | ACTIVE | 944 | 1004 | +60 |
| `proactivity-signals` | ACTIVE | 657 | 657 | +0 |
| `proactivity-friction-queues` | ACTIVE | 942 | 958 | +16 |
| `proactivity-evpi` | ACTIVE | 647 | 647 | +0 |
| `procut-pruning` | ACTIVE | 686 | 672 | -14 |
| `prompts-diff` | ACTIVE | 707 | 713 | +6 |
| `mcp-study-memory` | ACTIVE | 1079 | 1079 | +0 |
| **Total** | — | **7,415** | **5,749** | **-1,666** |

## 3. Blind A/B Judge (Anonymized X/Y, Randomized Order, Explicit Timeout)

| Pair | Swap | Status | Winner | Module ON / Baseline *(clarity / accuracy / utility)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-socratic-friction-prompt` | `X=module_on,Y=baseline` | **OK** | **module_on** | 5/5/5 · 1/2/1 | Response X provides a detailed, actionable prompt with exact phrasing and Socratic constraints tailored to the error, whereas Y is overly vague. |
| `ab-02-make-studio-creation-prompt` | `X=baseline,Y=module_on` | **OK** | **module_on** | 5/5/5 · 1/2/1 | Response Y follows all prompt constraints regarding the exact title, safety handling of special characters, and previewable markdown artifact format, unlike X. |
| `ab-03-lector-contrast-spec` | `X=module_on,Y=baseline` | **OK** | **module_on** | 4/5/5 · 1/1/1 | Response X provides a detailed, accurate side-by-side comparison tailored for an SBI PO aspirant. Response Y is severely incomplete. |

## 4. Gate-3 Takeaway

- All 4 end-to-end Phase-18 sessions completed with **0 total friction** and net LOC dropped sharply (**-1,666 LOC**).
- Raw structured evidence: `benchmarks/phase18-gate3-report.json`.
