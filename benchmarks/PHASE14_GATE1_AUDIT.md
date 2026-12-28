# Phase 14, Gate 1 Audit — Value & Baseline Ablation

- **Scope:** 10 modules in `src/research/mcp/` (**11,649 LOC** vs. **276 LOC** boring baseline — **+11,373 LOC** added)
- **Golden Corpus:** `benchmarks/golden-corpus-phase14.json` (3 real AI-KB notes, 6 EN/Hinglish/Quant live QA tasks, 14 HTML/tool security cases, 6 URI/escaping cases)
- **Live Gemini API:** `gemini-3.5-flash-lite` via `ai.interactions.create` (`store: false`) — **14/14 calls OK**, **10,239 tokens**, est. **$0.001282**
- **Gate-1 Discipline:** Zero fuzzing, zero `any` cleanup, zero LLM-judge scoring, zero silent model fallback.
- **Verdict Summary:** **KEEP: 1** · **SIMPLIFY: 3** · **ARCHIVE: 6** · **DELETE: 0**

## 1. Module ON vs. Boring Baseline Matrix (3 Gate-1 Metrics Only)

| Module | Verdict | Accuracy (ON vs Base / Δ) | Tokens (ON vs Base / Save%) | Latency ms (ON vs Base) | LOC (ON vs Base / +Added) | Callers |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `mcp-study-security` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 337 vs 8 (-4112.5%) | 10.42 vs 1.18 | 1,364 vs 32 (+1,332) | 0 |
| `mcp-study-schema` | **SIMPLIFY** | 100.0% vs 100.0% (+0.0 pp) | 2,793 vs 2,691 (-3.8%) | 12773.00 vs 22951.00 | 2,443 vs 28 (+2,415) | 1 |
| `mcp-study-ui-store` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 14,544 vs 13 (-111776.9%) | 14.10 vs 0.33 | 2,693 vs 30 (+2,663) | 0 |
| `mcp-study-ui-runtime-js` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 27,588 vs 201 (-13625.4%) | 2.79 vs 0.08 | 2,355 vs 30 (+2,325) | 0 |
| `mcp-study-ui-seeds` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 7,346 vs 12 (-61116.7%) | 2.63 vs 0.16 | 690 vs 28 (+662) | 0 |
| `mcp-study-ui-protocol` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 1 vs 1 (+0.0%) | 0.22 vs 0.09 | 608 vs 26 (+582) | 0 |
| `mcp-study-ui-bridge` | **SIMPLIFY** | 100.0% vs 100.0% (+0.0 pp) | 1 vs 1 (+0.0%) | 0.29 vs 0.24 | 124 vs 26 (+98) | 1 |
| `mcp-study-ui-render` | **SIMPLIFY** | 75.0% vs 75.0% (+0.0 pp) | 36,378 vs 427 (-8419.4%) | 1107.71 vs 1117.32 | 311 vs 30 (+281) | 1 |
| `mcp-study-ui-minify` | **KEEP** | 100.0% vs 66.7% (+33.3 pp) | 27,451 vs 32,258 (+14.9%) | 33.50 vs 0.76 | 337 vs 18 (+319) | 0 |
| `mcp-study-ui-styles` | **ARCHIVE** | 100.0% vs 100.0% (+0.0 pp) | 5,873 vs 95 (-6082.1%) | 0.01 vs 0.01 | 724 vs 28 (+696) | 0 |

## 2. Verdict Rationale

- **`mcp-study-security` — ARCHIVE:** No clear win (0.0 pp acc, -4112.5% tok savings) with 0 non-research callers (+1332 LOC).
- **`mcp-study-schema` — SIMPLIFY:** Marginal delta (0.0 pp acc, -3.8% tok savings) with 1 caller(s); replace with ~28-LOC helper.
- **`mcp-study-ui-store` — ARCHIVE:** No clear win (0.0 pp acc, -111776.9% tok savings) with 0 non-research callers (+2663 LOC).
- **`mcp-study-ui-runtime-js` — ARCHIVE:** No clear win (0.0 pp acc, -13625.4% tok savings) with 0 non-research callers (+2325 LOC).
- **`mcp-study-ui-seeds` — ARCHIVE:** No clear win (0.0 pp acc, -61116.7% tok savings) with 0 non-research callers (+662 LOC).
- **`mcp-study-ui-protocol` — ARCHIVE:** No clear win (0.0 pp acc, 0.0% tok savings) with 0 non-research callers (+582 LOC).
- **`mcp-study-ui-bridge` — SIMPLIFY:** Marginal delta (0.0 pp acc, 0.0% tok savings) with 1 caller(s); replace with ~26-LOC helper.
- **`mcp-study-ui-render` — SIMPLIFY:** Marginal delta (0.0 pp acc, -8419.4% tok savings) with 1 caller(s); replace with ~30-LOC helper.
- **`mcp-study-ui-minify` — KEEP:** Clear win over boring baseline (33.3 pp acc, 14.9% tok savings, -4280.1% latency savings).
- **`mcp-study-ui-styles` — ARCHIVE:** No clear win (0.0 pp acc, -6082.1% tok savings) with 0 non-research callers (+696 LOC).

## 3. Live Gemini A/B Call Log (Deterministic Substring Recall)

| Task / Arm | Status | Latency ms | Input / Output Tok | Total Tok | Score | Note / Error |
|---|:---:|---:|:---:|---:|:---:|---|
| `qa-01-eng-latinate:schema` | OK | 923 | 428 / 62 | 490 | 100% | — |
| `qa-01-eng-latinate:raw` | OK | 1887 | 417 / 59 | 476 | 100% | — |
| `qa-02-hi-latinate:schema` | OK | 847 | 422 / 74 | 496 | 100% | — |
| `qa-02-hi-latinate:raw` | OK | 6445 | 411 / 62 | 473 | 100% | — |
| `qa-03-en-rbi-thresholds:schema` | OK | 1109 | 436 / 72 | 508 | 100% | — |
| `qa-03-en-rbi-thresholds:raw` | OK | 11932 | 425 / 61 | 486 | 100% | — |
| `qa-04-hi-rbi-portals:schema` | OK | 8389 | 423 / 55 | 478 | 100% | — |
| `qa-04-hi-rbi-portals:raw` | OK | 882 | 412 / 52 | 464 | 100% | — |
| `qa-05-quant-ci-si:schema` | OK | 914 | 249 / 85 | 334 | 100% | — |
| `qa-05-quant-ci-si:raw` | OK | 1013 | 238 / 81 | 319 | 100% | — |
| `qa-06-en-osascomp:schema` | OK | 591 | 420 / 67 | 487 | 100% | — |
| `qa-06-en-osascomp:raw` | OK | 792 | 409 / 64 | 473 | 100% | — |
| `render-extract:module` | OK | 1071 | 3996 / 39 | 4035 | 50% | — |
| `render-extract:baseline` | OK | 1117 | 695 / 25 | 720 | 50% | — |

## 4. Gate-1 Action Recommendation

- **Promote to Gate 2** only modules marked **KEEP** (or **SIMPLIFY** after collapsing to minimal core).
- **Archive / Delete immediately** modules marked **ARCHIVE** or **DELETE** — do not spend Gate-2 hardening or Gate-3 dogfooding effort on code that fails to beat a ~30-line helper.
- Raw structured evidence: `benchmarks/phase14-gate1-report.json`.
