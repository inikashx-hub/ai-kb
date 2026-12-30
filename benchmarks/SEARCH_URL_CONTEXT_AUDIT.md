# Comprehensive Audit: Search & Retrieval Architecture (In-Project + External URL Context)

**Date:** 2026-12-30  
**Live API Key:** `GEMINI_API_KEY` (only key configured; `TAVILY`, `EXA`, `BRAVE`, `SEARXNG` all UNSET)  
**Artifacts:**
- Baseline live run: `benchmarks/search-url-context-audit-report.json` (`payloadSha256: 6f8ebeb23f5d2d95`, 31 calls: 21 OK / 10 timeout, 1,301 reported tokens)
- Supplemental isolation probes: `benchmarks/search-url-context-audit-supplement.json` (verified `embedContent` batching, `url_context` on `gemini-3.5-flash-lite`, `google_search` HTTP 429 quota, and clause negation bug)
- **Production Code Changed:** NONE (read-only diagnostic audit)

---

## Executive Verdict

**NOT OPTIMISED — 2 live-verified P0 bugs, 3 P1 architectural defects, and 2 P2 hygiene/default gaps:**

1. **P0 — `gemini-embedding-2` batching returns 1 fused vector instead of `N` (`src/server/services/ai-runtime.ts:264`, `src/server/routes/search-pack.ts:113`).**  
   Both files pass `contents: cleanClauses.map(c => ...)` (`string[]`) to `client.models.embedContent`. On live `gemini-embedding-2`, `string[]` is treated as a single multimodal content and returns **`embeddings.length === 1`**, silently collapsing multi-clause queries, document chunks, and external passage reranking to one fused vector! Wrapping each item as `{ parts: [{ text }] }` returns all `N` distinct vectors (`6 -> 6` in `691–884 ms`).
2. **P0 — `extractGeminiInteractionSearchResult` reads `interaction.outputs` instead of `interaction.steps` (`src/research/mcp/web-search-normalize.ts:916-975`).**  
   Verified live on `@google/genai` 3.7.0 across **3/3 `gemini-3.5-flash-lite` filter trials**, `gemini-3.5-flash-lite` `url_context`, and plain `gemini-4-hydrogen`: every Interactions API response has `hasSteps: true, hasOutputs: false` and `output_text`. The legacy extractor silently returned **`0` chars / invalid JSON on 3/3 filter trials**, even though the calls succeeded and consumed 215–221 tokens each.
3. **P1 — Zero use of native Gemini `{ type: "url_context" }`, and wrong model choices time out.**  
   External URL reading (`lib/web-search-read-passage.mjs`) has zero `url_context` calls and uses only HTTP HTML/PDF scraping (with Chromium disabled when absent). Live `gemini-3.5-flash-lite` + `{ type: "url_context" }` worked on **3/3 URLs** (`1,594 ms` arxiv, `2,012 ms` mcp.io, `8,186 ms` wikipedia), while `gemini-4-hydrogen` and `gemini-helium` timed out at 25s. Keep the fast zero-token HTTP scraper (`99–762 ms`, 61–93% token reduction) as primary and add `gemini-3.5-flash-lite` `url_context` as a structured fallback for JS-rendered/blocked URLs.
4. **P1 — `google_search` grounding is quota-exhausted (`429`) on this API key and hangs Interactions calls to 25–30s.**  
   All 6 Suite-1 `google_search` calls (`gemini-4-hydrogen`, `gemini-helium`) plus `gemini-3.5-flash-lite` `google_search` and combined `google_search` + `url_context` timed out at 25–30s. Direct `ai.models.generateContent` (`googleSearch: {}`) returned **`429: You exceeded your current quota`** in **`153 ms`**. End-to-end `web_search_realtime` (`scope: "hybrid"`) stalled **`29,961.3 ms`** before falling back to `public_federated` (`webHits: 6, localHits: 6, answerSummaryChars: 0`).
5. **P1 — Negation handling defects in in-project search (`decomposeQueryClausesDetailed`).**  
   - False positive on `"percentage base shift error kaise avoid kare DI mein"`: `"avoid"` splits `"kare DI mein"` as a **negated (`sign: -1`)** clause (`hasNegation: true`).
   - Leakage on `"banking current affairs without sports news"`: `hasNegation: true` with `"sports news"` negated, yet **`Part 26/35 · 11. Sports & Championships`** remained **rank #3** in both `lexOnly` and `liveHybrid` (compounded by the `string[]` → 1-vector embedding bug + BM25F positive lexical match).
6. **P2 — In-project hybrid defaults, silent truncation, and `www.` dedup.**  
   - `/api/project/search` defaults `useVectors` to `false` when omitted (`src/server/routes/search-pack.ts:221`), and `/api/project/dispatch` (`src/server/routes/project-chat.ts:740-744`) calls `search_kb_hybrid` with no embeddings and `filterEnabled: false`.
   - `embedClausesServer` silently truncates inputs via `.slice(0, 6)` (`src/server/services/ai-runtime.ts:251`) and lacks `abortSignal`, while `lib/web-search-kb-bridge.mjs:769-772` wraps calls in `1200ms`/`1500ms` timers with `catch {}`.
   - `canonicalizeWebSearchUrl` preserves `www.`, so `https://www.rbi.org.in/...` and `https://rbi.org.in/...` do **not** deduplicate (`deduplicatedEqual: false`).
   - `runGeminiFilterPass` fallback (`lib/web-search-providers.mjs:199-207`) omits `response_format` and `thinking_level`; structured JSON schema + `thinking_level: "minimal"` returned valid structured JSON on **3/3 trials**.

> **Note on previously hypothesized prefix bug (honest update):** When tested properly with `Content[]` (`6 -> 6` vectors) on the 6-pair benchmark, both query-prefix-on-docs and proper `title: ... | text: ...` scored **Top-1 = 1.0, MRR = 1.0** (`meanMargin: 0.2294` vs `0.2228`) — **INCONCLUSIVE (saturated)** on ranking accuracy. Proper doc prefix did lower `topNegSim` across every query (Hinglish `q4_di_hi` margin improved `+0.0273` from `0.0933` → `0.1206`), so fixing the prefix alongside `Content[]` is still clean hygiene, but the **actual catastrophic bug** is `string[]` returning only 1 vector.

---

## Live Evidence Summary

### Suite 1 — External Grounded Search (`google_search`)
- Baseline script (`gemini-4-hydrogen` default & `gemini-helium` `low`): **6/6 TIMEOUT at 25,000 ms** (`statusCode: 504`).
- Supplemental probes:
  - `gemini-4-hydrogen` plain (no tools): **OK in 2,019 ms** (`hasSteps: true, hasOutputs: false`).
  - `gemini-helium` plain (`low`): **TIMEOUT at 20,001 ms**.
  - `gemini-3.5-flash-lite` + `google_search` (Interactions): **TIMEOUT at 30,006 ms**.
  - `gemini-3.5-flash-lite` + `googleSearch` (`models.generateContent`): **HTTP 429 (`quota exceeded`) in 153 ms**.

### Suite 2 — External URL Context (`url_context`) vs Current HTTP Scraper (`web_read_passage`)

| Target | HTTP Scraper OK | Scraper ms | Scraper Chars | Scraper Recall | `gemini-helium` `url_context` | `gemini-3.5-flash-lite` `url_context` |
|---|---:|---:|---:|---:|---|---|
| `url_arxiv_2410` | true (`http_html`) | 99.0 | 1,849 (61% cut) | 0.50 | TIMEOUT 25s | **OK 1,594 ms**, 338 chars, 1,715 tok |
| `url_wiki_rbi` | true (`http_html`) | 761.8 | 2,144 (69% cut, 5 tables) | 1.00 | TIMEOUT 25s | **OK 8,186 ms**, 281 chars, 1,167 tok |
| `url_mcp_spec` | true (`http_html`) | 224.7 | 1,705 (93% cut) | 1.00 | TIMEOUT 25s | **OK 2,012 ms**, 859 chars, 1,386 tok |

- Combined `google_search` + `url_context`: **TIMEOUT at 25s** on both `gemini-helium` and `gemini-3.5-flash-lite` (blocked by `google_search` quota).

### Suite 3 — Filter Pass (`gemini-3.5-flash-lite`, 3 paired trials)

| Trial | Legacy `.outputs` Chars / Valid JSON | Steps Extractor Chars | Structured `minimal` Valid JSON | Latency ms (cur / fix) | Tokens (cur / fix) |
|---:|---|---:|---:|---|---|
| 1 | `0` / `false` | 302 | `true` (`c1,c3` / drop `c2`) | 851.7 / 916.8 | 221 / 218 |
| 2 | `0` / `false` | 267 | `true` (`c1,c3` / drop `c2`) | 812.5 / 1439.7 | 215 / 214 |
| 3 | `0` / `false` | 297 | `true` (`c1,c3` / drop `c2`) | 4704.3 / 14218.0 | 219 / 214 |

### Suite 4 — Embedding Architecture (`gemini-embedding-2`, 256d)
- **Baseline `string[]` calls (`inputCount: 6`):** **ALL 5 calls returned `returnedCount: 1`** (p50 = `414.5 ms`, p95 = `585.6 ms`, 0/5 >1200ms).
- **Supplemental `Content[]` fix (`{ parts: [{ text }] }[]`):** returned **exact `6/6` vectors** (`queries`: `751.4 ms`, `docsWrongPrefix`: `884.2 ms`, `docsProperPrefix`: `691.0 ms`).
- **Prefix comparison (6-pair set, saturated):** Wrong prefix Top-1 = `1.0`, MRR = `1.0`, meanMargin = `0.2294`; Proper doc prefix Top-1 = `1.0`, MRR = `1.0`, meanMargin = `0.2228` (Hinglish `q4_di_hi` margin rose `0.0933` → `0.1206`).

### Suite 5 — In-Project KB & End-to-End Hybrid MCP
- All 6 KB queries returned 3–5 hits (`lexOnly`: `223–633 ms`; `liveHybrid`: `277–763 ms`), but multi-clause `liveHybrid` calls (`kb_02`, `kb_03`, `kb_05`, `kb_06`) silently received **only 1 vector** from `gemini-embedding-2` due to the `string[]` bug.
- `kb_02_hinglish` falsely triggered `hasNegation: true` on `"avoid"` and ranked `Adjectives` #2–#3.
- `kb_03_negation` kept `Part 26/35 · 11. Sports & Championships` at rank #3 in both modes despite `"without sports news"`.
- End-to-end `web_search_realtime` (`scope: "hybrid"`): `isError: false`, `backend: "public_federated"`, **`latency: 29,961.3 ms`**, `webHits: 6`, `localHits: 6`, `answerSummaryChars: 0`, warning: `Gemini grounded search timed out after 25000ms.`
- `code/repo-graph.mjs`: indexed 4 files cleanly via AST + BM25 + PPR (no semantic embeddings used).

### Suite 6 — Safety & URL Hygiene (Deterministic)
- **SSRF Guard:** **PASS** (`4/4` blocked: `127.0.0.1`, `169.254.169.254`, `[::1]`, `file:///etc/passwd`; `filterSafePublicWebHits` blocked bad hit).
- **Prompt Injection Guard:** **PASS** (`flagged: true`, `risk: "high"`, `neutralizedCount: 1`, `leaksIgnoreDirective: false`).
- **UTM Dedup:** **PARTIAL FAIL** (stripped `utm_*` and `fbclid`, did **not** strip `www.` → `deduplicatedEqual: false`).

---

## Prioritized Optimization Plan

1. **Fix `gemini-embedding-2` batching (`P0`)**: Change `contents: cleanClauses.map(c => ...)` to `contents: cleanClauses.map(c => ({ parts: [{ text: ... }] }))` in `src/server/services/ai-runtime.ts:264` and `src/server/routes/search-pack.ts:113`, add `abortSignal`, stop silent `.slice(0, 6)` truncation (or chunk batches explicitly), and support an explicit `role: 'query' | 'document'` prefix parameter.
2. **Fix `extractGeminiInteractionSearchResult` (`P0`)**: Parse `interaction.steps` (`model_output`, `google_search_call`, `google_search_result`, `url_context_result`, `url_citation`) with `interaction.output_text` fallback, while keeping `.outputs` only if backwards-compat is desired; update `src/research/mcp/web-search-mcp.test.ts` to test the real `@google/genai` 3.x `{ steps: [...] }` schema.
3. **Add `gemini-3.5-flash-lite` `{ type: "url_context" }` fallback (`P1`)**: Keep `http_html` scraping as the fast zero-token primary path for clean HTML pages; invoke `gemini-3.5-flash-lite` + `url_context` (`store: false`, `thinking_level: "minimal"`) only when scraping fails, hits JS shells, or needs focused external extraction.
4. **Fail fast on `google_search` quota exhaustion (`P1`)**: Add a short circuit-breaker / cooldown on `429`/quota errors instead of stalling 25–30s per call before falling back to `public_federated`. Check API billing/tier for `google_search` grounding.
5. **Fix `runGeminiFilterPass` fallback & `decomposeQueryClausesDetailed` negation (`P1`)**: Pass structured `response_format` JSON schema + `thinking_level: "minimal"` in `lib/web-search-providers.mjs:199-207`; exclude instructional verbs like `"kaise avoid kare"` from negation triggers; apply hard negative penalty/filtering in BM25F/RRF when negated terms match.
6. **Defaults & hygiene (`P2`)**: Strip leading `www.` in `canonicalizeWebSearchUrl`; decide whether `/api/project/dispatch` should opt into hybrid vectors once batching is fixed; remove silent `catch {}` around embed timeouts.

---

## Reporting Honesty Checklist
- [x] Were any Gate-1 reports overwritten instead of creating `-retest` files? **NO** (standalone diagnostic audit; original baseline JSON preserved intact alongside supplemental probe JSON)
- [x] Do all Gate-2 "closed Gate-1 bug IDs" exist verbatim in Gate 1? **N/A** (diagnostic audit)
- [x] Are all `ARCHIVE`/`DELETE` modules physically gone from `src/research/` and barrels? **N/A** (read-only audit)
- [x] Did `SIMPLIFY` cut real body LOC (not just `export` keywords)? **N/A** (read-only audit)
- [x] Were Gate-3 judge inputs captured verbatim from real code runs (not hardcoded)? **N/A** (zero LLM-judge calls)
- [x] Were real multi-session study logs used (not same-hour scripts)? **N/A** (`PENDING_DOGFOOD` not modified)
