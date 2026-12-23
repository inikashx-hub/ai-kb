# Visually Interactive Artifact Stress Test & Optimisation Report

**Date:** 2026-12-23  
**Fallback Chain Tested:** `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` (plus `gemini-3.5-flash-lite` fast-tier baseline)  
**Raw Telemetry:** `benchmarks/stress-fallback-report.json`  
**Harness:** `scripts/bench-stress-fallback-chain.ts`

---

## 1. Executive Summary

Across **5 tough visually interactive scenarios** (4 DI/Puzzle + 1 out-of-domain STEM Dijkstra graph), a **3× parallel concurrency burst**, **adversarial prompt-injection payloads**, **real headless Chromium rendering**, and **live multimodal VLM screenshot critique**, the primary model **`gemini-helium`** delivered **9/9 successful calls (100%)** with **5/5 valid canonical schemas**, **5/5 passing Symbol Ledger checks**, **5/5 zero-error Chromium renders**, and **0/5 domain-inappropriate analogies**.

However, live probing of the **fallback chain** revealed **severe upstream tail-latency and parameter-compatibility hazards** on `gemini-4-hydrogen` and `gemini-3.8-flash`, while live multimodal VLM review and OOD stress testing surfaced **6 concrete visual/pedagogy optimisation targets**.

---

## 2. Live Model Reliability & Latency Telemetry

| Model | Role | Thinking Level | Probe / Stress Calls | Success Rate | p50 Latency | p95 / Max Latency | Tokens (In / Out) | Observed Failure Mode |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **`gemini-helium`** | Primary | `minimal` | 9 stress + 1 probe | **100%** (10/10) | **5,270 ms** | **21,045 ms** | 8,447 / 5,180 | High tail spike (17.9s cold first call, 21.0s under 3× burst); free tier 20 req/day |
| **`gemini-4-hydrogen`** | Fallback #1 | `low` (`minimal` = 400) | 1 probe | **0%** (0/1) | — | **33,057 ms** | — | `503 high demand` after 33s stall; earlier hit `429` (20 req/day Free Tier) |
| **`gemini-3.8-flash`** | Fallback #2 | `low` (`minimal` = 400) | 2 probes | **0%** (0/2) | — | **163,707 ms** | — | `400` on `minimal`; **`503` after 2.7 min** on `low` |
| **`gemini-3.5-flash-lite`** | Baseline ref | `minimal` | 1 probe + 1 full JSON | **100%** (2/2) | **752 ms** (ping) / **11,958 ms** (JSON) | 11,958 ms | 43 / 753 | Slightly weaker nuance vs Helium, fast ping, separate quota bucket |

### Per-Scenario Authoring Breakdown (`gemini-helium`)

| Scenario | Kind | Latency (ms) | Tokens | Schema | Edges Rendered | Domain SVG | Hint Scrubs | Render OK | HTML Size |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `di-missing-margin` | DI | 17,886 | 1,672 | Pass | 3/3 | Yes (Waterfall) | 0 | Pass | 166 KB |
| `di-mixture-alligation` | DI | 4,216 | 1,966 | Pass | 3/3 | Yes (Vessel) | 0 | Pass | 165 KB |
| `pz-circular-facing` | PUZZLE | 4,744 | 1,990 | Pass | 3/3 | Yes (Ring) | 1* | Pass | 165 KB |
| `pz-floor-vacant` | PUZZLE | 4,909 | 2,018 | Pass | 3/3 | Yes (Tower) | 0 | Pass | 164 KB |
| `cs-dijkstra-relax` | STEM_OOD | 5,270 | 1,975 | Pass | 3/3 | **No** (Binary Search) | 0 | Pass | 164 KB |

*\*Flagged by `scrubAnswerLeak`: `"With your back to the center at B's seat, your left hand points toward smaller seat number"` (protective scrub on possessive `B's` vs option `b` — subtle false-positive edge case, non-destructive).*

### Concurrency Burst (3 Parallel Calls on `gemini-helium`)
- Burst #1: **2,821 ms** (360 tokens)
- Burst #2: **8,803 ms** (442 tokens)
- Burst #3: **21,045 ms** (424 tokens)
- **Wall time:** **21,046 ms** (7.5× spread between fastest and slowest call!)

---

## 3. Live Multimodal VLM Critique Findings (`gemini-helium`, 7,944 ms)

On the real Chromium screenshots of `stress-pz-circular-facing`:
- **Visual Clarity:** `7 / 10`
- **Domain Fit:** `7 / 10`
- **Symbol Consistency:** `6 / 10`
- **Top Strength:** *"The interactive circular seating diagram clearly shows facing polarity and active movement steps."*
- **Top Weakness:** *"The generic linear parameters chart in the Concept Map view feels disconnected from circular seating logic."*
- **Optimisation Tip:** *"Replace the generic bar chart with a domain-relevant metric and align the IN color across the ledger and timeline legend."*

---

## 4. Prioritised Optimisation Roadmap

### P0 — Resilience & Latency (Saves up to 160 seconds per outage)
1. **Hard per-tier timeouts + circuit breaker:** Do NOT let `gemini-4-hydrogen` or `gemini-3.8-flash` stall for 33s / 163s before returning `503`. Cap attempts (`helium: 15s`, `hydrogen: 12s`, `3.8-flash: 12s`) and open a 60s circuit breaker after 2 consecutive `503`/`429` errors.
2. **Promote `gemini-3.5-flash-lite` as Fallback #3 (after `3.8-flash`)** when `helium`, `hydrogen`, and `3.8-flash` are all overloaded or quota-capped — it succeeded 2/2 with valid structured JSON on a separate quota pool.
3. **Model-aware `thinking_level` map:** Never pass `'minimal'` to `gemini-4-hydrogen` or `gemini-3.8-flash` (both return HTTP `400`). Centralise `{ 'gemini-helium': 'minimal', 'gemini-3.5-flash-lite': 'minimal', 'gemini-4-hydrogen': 'low', 'gemini-3.8-flash': 'low' }`.
4. **Concurrency hedging / request deduplication:** Because 3× parallel `helium` calls showed a **7.5× tail spread (2.8s → 21.0s)**, hedge slow requests past p90 (~10s) to `gemini-3.5-flash-lite` for interactive preview rendering while keeping full response caching by normalized prompt hash.

### P1 — Visual Explanation & Pedagogy Quality (Raises VLM scores from 6–7/10 → 9+/10)
5. **Bind domain SVG colors to the live `symbolLedger`:** Currently `circular_seating` hardcodes `IN` as `#38bdf8` (blue) even when the LLM assigns `IN` to `teal` in the Symbol Ledger (exact cause of VLM `symbolConsistencyScore: 6`). Read `findLedgerEntryForConcept` inside `renderDomainTraceVisual`.
6. **Hide or replace the generic `y = k·x₀ + b` bar chart on non-linear puzzle/graph artifacts:** On `pz-circular-facing`, showing `x₀=10 → y₁=80` actively confuses students. Replace it with a domain KPI card (e.g., seat count / facing symmetry / total floors / vacant slots).
7. **Add SVG visual renderers for `binary_search` & `dijkstra_shortest_path`:** Out-of-domain STEM tests (`cs-dijkstra-relax`) currently show `domainSvg=false` or fall back to generic bars. Adding a sorted-array pointer strip (`lo/mid/hi`) and a small weighted node-edge relaxation SVG generalizes visual explanation beyond DI/Puzzles.
8. **Fix Concept Map node truncation at 132px width:** Two live Helium-generated labels (`Circular Seat Inde…`, `Facing Out Directi…`) hit the 19-char cap; wrap to 2 short SVG `<tspan>` lines instead of truncating mid-word.

### P2 — Payload, Security & Token Efficiency
9. **Shrink rendered artifact HTML payload (164–166 KB → ~35–45 KB):** Inline CSS/JS is repeated verbatim inside every `ui://study/<id>` document. Minifying the embedded runtime script/styles (plus Brotli/gzip on `/api/mcp/apps/study/*`) cuts transfer size ~4× and speeds iframe hydration.
10. **Trim system/prompt tokens on `gemini-helium`:** Scenario calls averaged **~1,690 input tokens** and **~1,036 output tokens**. Passing compact JSON schema descriptions + capping concept summaries to 18 words can reduce output latency ~25–35%.
11. **Refine `scrubAnswerLeak` single-letter option detection:** Avoid flagging harmless possessive references like `B's seat` as option-`b` leaks while preserving strict protection against `"pick B"`, `"choice b"`, and exact answer strings.
12. **Verify `inspectGeneratedArtifactHtml` return shape in tests:** Return field is `passed` (not `.ok`); standardise security helper return contracts to avoid `undefined` checks in monitoring scripts.
