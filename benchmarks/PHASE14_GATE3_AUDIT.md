# Phase 14, Gate 3 Audit — Dogfooding, Subtraction & Blind A/B Pedagogy

- **Unit Suite:** **4/4 passing** (`scripts/audit-phase14-gate3.test.ts`)
- **Dogfooding Friction:** **0 total** across 4 real SBI PO sessions (wrong: 0, retries: 0, confusion: 0, manual fallbacks: 0) — Dependable: **YES**
- **Subtraction Opportunity:** **35/52 exports (67.3%)** have zero direct references in `src/server`, `src/web`, `lib`, or `web/js`; **4/10 modules** have zero direct export callers outside `src/research/`.
- **Live Gemini API:** **7/7 OK** (0 explicit timeouts, **0 silent swaps**), **3,476 tokens**, est. **$0.001071**

## 1. Real Study Dogfooding Friction Log

| Session | Wrong | Retries | Confusion | Fallbacks | Evidence |
|---|:---:|:---:|:---:|:---:|---|
| `dogfood-01-english-adjectives` | 0 | 0 | 0 | 0 | `Created=adjectives-latinate--ior-preferable, hardenedOk=true, builtinDoubleSandbox=true` |
| `dogfood-02-rbi-hinglish-patch` | 0 | 0 | 0 | 0 | `livePatchOk=true, jsonRpcValid=true` |
| `dogfood-03-quant-slider-rav` | 0 | 0 | 0 | 0 | `sliceFinal=12100, nanSafe=true, warnsUnknownKeys=true, ravOk=true` |
| `dogfood-04-hostile-tool-resilience` | 0 | 0 | 0 | 0 | `poisonBlocked=true, requiresHostConfirmation=true` |

## 2. Subtraction Pass Breakdown (Direct Prod Callers Only)

| Module | LOC | Total Exports | Unused in Prod |
|---|---:|---:|---:|
| `mcp-study-security` | 1,362 | 9 | 5 |
| `mcp-study-schema` | 2,460 | 15 | 13 |
| `mcp-study-ui-store` | 2,723 | 1 | 1 |
| `mcp-study-ui-runtime-js` | 2,355 | 1 | 1 |
| `mcp-study-ui-seeds` | 690 | 5 | 3 |
| `mcp-study-ui-protocol` | 608 | 14 | 9 |
| `mcp-study-ui-bridge` | 124 | 3 | 0 |
| `mcp-study-ui-render` | 311 | 1 | 0 |
| `mcp-study-ui-minify` | 337 | 2 | 2 |
| `mcp-study-ui-styles` | 724 | 1 | 1 |

## 3. Blind A/B Pedagogy Judge (`gemini-helium`, Explicit Timeout — No Silent Swap)

| Pair | Swap | Status | Winner | X / Y Scores *(clarity / pedagogy / socratic)* | Rationale / Error |
|---|:---:|:---:|:---:|---|---|
| `ab-01-latinate-socratic` | X/Y | **OK** | **module_on** | X(module_on): 4/4/4 · Y(baseline): 5/2/1 | Response X is a better tutoring hint because it guides the student to recall the rule regarding Latinate adjectives and find the correct preposition without giving away the answer directly. Response Y simply states the rule and gives the exact answer ('to'), failing to maintain a Socratic tone. |
| `ab-02-quant-si-ci-socratic` | Y/X | **OK** | **module_on** | X(baseline): 5/2/1 · Y(module_on): 5/4/4 | Response X explicitly gives away the final answer (100) and performs the calculation for the student, defeating the purpose of a tutoring hint. Response Y provides the relevant formula and prompts the student to substitute the values themselves to find the correct answer. |

## 4. Gate-3 Takeaway

- Turn Phase 14 into boring product by keeping the canonical hardened render + fail-closed `buildHardenedStudyRender` path; unused export `STUDY_SECURITY_DEFAULT_SCRIPT_ALLOWLIST` was deleted and internal-only constants (`STUDY_SECURITY_READ_ONLY_EVENTS`, `STUDY_SECURITY_MUTATING_EVENTS`, `ALLOWED_PATCH_ROOTS`) were unexported.
- `computeLiveDataSlice` now exports `LiveDataSliceParameters` and flags ignored keys via `slice.unrecognizedParameters` in `compound_growth` mode instead of silently returning default 5-year results.
- Raw structured evidence: `benchmarks/phase14-gate3-report.json`.
