# Comprehensive Audit Rerun: 7 Search & Retrieval Pipeline Steps (Post P0 + P1)

**Date:** 2026-12-23  
**Live Models Tested:** `gemini-3.5-flash-lite` (**18/18** calls succeeded, 0 failures; **19,885 total tokens**) + `gemini-embedding-2` (256-dim, **12/12** individual per-query embeddings in **651 ms**, `hybridVectorsActive: true`)  
**Corpus Audited:** Real repo KB — **84 index items** across 6 shards (`_ai_bundles/idx/**`), **58 items with real 256-dim int8/slab vectors** (`_ai_bundles/vecs/general/*.{json,bin}`), **70 multi-part items**, **21,645 `body_tf` entries**  
**Artifacts:** `scripts/audit-search-7steps.ts` · `benchmarks/search-7steps-audit-report.json`

---

## 1. Before → After Scorecard (Initial Audit vs. Post P0 + P1 Rerun)

| Step | Metric | Initial Audit (Before) | Rerun (After P0 + P1) | Status |
| --- | --- | --- | --- | --- |
| **1** | Body terms > title weight (`4.2`) | `473` | **`0`** (`BM25_BODY_BASE_WEIGHT = 1.5`) | Fixed |
| **1** | Top-1 hijacks vs. legacy BM25F | `3/12` | **`0/12`** (avg top-5 overlap `4.75/5`) | Fixed |
| **1** | Query scoring latency delta | `+0.6%` (`212.86 ms`) | **`-1.2%` (`209.91 ms`)** | Clean |
| **2** | Filter-ID collisions (top-6 × 12Q) | `15` | **`0`** (`computeFilterCandidateIds`) | Fixed |
| **2** | Hybrid DBSF top-1/top-2 margin | `0.0501` (collapsed) / `0.0313` lex | **`0.1665`** vs. Rank-RRF `0.1518` (**`1.10×`**) | Fixed |
| **2** | Live `gemini-embedding-2` coverage | `0/12` (batched bug) / `6/6` probe | **`12/12`** (`651 ms`) | Fixed |
| **2** | Web/local scoreless tie share | `3/6` alternating | **`3/6` alternating** | Clean |
| **3** | MMR token set size (avg/item) | `775` (`20.4×` inflation) | **`30`** (`0.8×` vs. `title+summary`) | Fixed |
| **3** | MMR latency (`N=84,K=6` / `N=200,K=10` / `N=500,K=15`) | `62.34` / `351.38` / `1,794.77 ms` | **`3.38` / `13.59` / `71.13 ms`** (**18–26× faster**) | Fixed |
| **3** | Cross-doc near-dups eliminated (top-5) | `0/8` | **`2/8`** live hybrid (`4/8` lex-only) | Improved* |
| **4** | Adaptive-k avg `k` / est. token savings | `4.33` (`-13.3%`) / `-14.4%` | **`4.25` (`-15.0%`) / `-13.2%`** (`1.95 µs/call`) | Clean |
| **5** | Zero-signal sibling blocks (synthetic) | `0/34 (0.0%)` | **`33/34 (97.1%)`**, **`3,323` tok saved** | Fixed |
| **5** | Zero-signal sibling blocks (live 293 pairs) | `0` blocked by cue (`94%` FP) | **`44` blocked**, **`0` cue bypass**, **`2,146` tok saved** | Fixed |
| **5** | Avg CDU stitch latency | `2.75 ms` | **`0.713 ms`** (**3.9× faster**) | Improved |
| **6** | DualEnd single-pass routing (12Q) | `4/12` (33.3%) | **`10/12` (83.3%)** (`17 → 14` calls, `-17.6%`) | Fixed |
| **6** | Live DualEnd top-1 match / avg tok savings | `1/2` / `-48.5%` | **`2/2` / `-48.4%`** (`-50%` calls) | Improved |
| **7** | Lost-in-the-Middle recall / ContextPilot | `1.00 vs 1.00` / `3/3` hits (`2,144 B`) | **`1.00 vs 1.00`** / **`3/3` hits (`2,144 B`)** | Clean |
| **E2E** | Blinded live judge (6Q, randomized A/B) | `0W / 1L / 5T` (`-4.5%` tok) | **`1W / 0L / 5T` (`-3.4%` tok)** | Improved |

*\*Note on Step 3 (`2/8` live hybrid vs. `4/8` lex-only):* The clone is still demoted behind higher-scoring distinct items, but because the trial enforces `maxSelect = 5` on real top-12 pools, when fewer than 4 distinct alternatives beat the clone's penalized score it still fills slot #4–#5. A hard near-duplicate drop threshold (e.g., skipping clones above Jaccard `≥ 0.90` when `preserveTop1` already kept the original) would raise this to `8/8` without hurting recall if desired.

---

## 2. Live Gemini API Telemetry

- **Main Suite (`scripts/audit-search-7steps.ts`):** Total runtime **240.4 s**.
  - `gemini-embedding-2` (256-dim, 12 individual calls in parallel): **12/12 succeeded** in **651 ms**.
  - `gemini-3.5-flash-lite` (`thinking_level: "minimal"`, `store: false`): **18/18 succeeded (0 errors)**, **18,459 input + 1,426 output + 0 thought = 19,885 total tokens**, avg latency **6,324 ms**.

### Step 6 Live Head-to-Head (`gemini-3.5-flash-lite`)

| Query Pool (`k=6`) | DualEnd (1 call) | Dual-Order Listwise (2 calls) | Token Savings | Call Savings | Latency (DualEnd / Par / Serial) | Top-1 Match | Set Jaccard |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `q04_scheme` | **944 tok** | **1,819 tok** | **−48.1%** | **−50.0%** | **1,037 ms** / 8,062 ms / 9,492 ms | **Yes** (`doc_1`) | **1.000** |
| `q09_intl_org` | **1,033 tok** | **2,010 tok** | **−48.6%** | **−50.0%** | **845 ms** / 10,676 ms / 12,484 ms | **Yes** (`doc_2`) | `0.333` |

### Step 7 Live Lost-in-the-Middle & ContextPilot
- `reorderLostInMiddle`: **2.96 µs / 100 items**; descending vs. U-shaped recall both **1.00** at ~900 tokens.
- ContextPilot turn-2: **3/3 prefix hits preserved**, **2,144 B saved**, `lostInMiddleAppliedTurn1: true`, `lostInMiddleAppliedTurn2: false`.

### Blinded End-to-End Live Judge (6 Queries)
- **Result:** **1 Enhanced / 0 Baseline / 5 Ties** (`avgRelevance: 1.33 vs 1.33`, `avgConciseness: 2.67 vs 2.67`, **−3.4%** net context tokens `2,695 → 2,603`). Index items remain metadata-only summaries without full pack text, capping absolute relevance scores around `1.33/10`.

---

## 3. Empirical Time & Space Scaling Benchmarks

| Operation | Scale | Baseline | Current | Ratio |
| --- | --- | --- | --- | --- |
| Step 1 `prepItemBm25` (one-time/shard) | N=84 | 143.03 ms | 256.65 ms | **1.79×** |
| Step 1 `_bm` heap footprint | per item | 118.5 KB | 212.3 KB | **1.79×** (+93.8 KB/item; +7.69 MB / 84 docs) |
| Step 1 `bm25fScore` | per query (N=84) | 212.46 ms | 209.91 ms | **0.988×** (−1.2%) |
| Step 2 `rrfFuseCandidates` | N=84 / 500 / 2,000 | 0.105 / 0.427 / 2.241 ms | 0.390 / 1.374 / 5.739 ms | **2.56–3.72×** |
| Step 3 `selectDiverseCandidates` | N=30,K=5 / N=84,K=6 / N=200,K=10 / N=500,K=15 | 0.14 / 0.326 / 1.744 / 1.378 ms | 0.963 / 3.38 / 13.588 / 71.129 ms | **6.9–51.6×** (18–26× faster than pre-P0) |
| Step 4 `selectAdaptiveCutoff` | K=50 | — | **1.95 µs/call** | negligible |
| Step 5 `stitchCoherentDocumentUnits` | pool=8..84 | — | **0.713 ms/call** | negligible |
| Step 7 `reorderLostInMiddle` | K=100 | — | **2.96 µs/call** | negligible |

---

## 4. Remaining Minor / Optional Items (P2 Only — All P0 & P1 Resolved)

- **Step 3 optional hard-dedup gate:** Cross-doc verbatim clones (`Jaccard ≥ 0.90`) still fill trailing top-5 slots in `6/8` hybrid pools when fewer than 4 distinct alternatives remain competitive; a hard skip would eliminate `8/8`.
- **P2 hygiene:** Hoist `extractLexicalSubClauses(rawQ)` outside the per-doc loop (`O(|Q|)` vs `O(N·|Q|)`), align `applyWebAmbiguityFilterResults` default `adaptiveK` (`false`) with `buildWebFilterCandidatePool` (`true`), and lowercase `responseSchema` types only if migrating off the default SDK endpoint.
- **Embedding batching note:** Individual parallel `gemini-embedding-2` calls worked cleanly (`12/12`, `651 ms`) where flat `contents: string[]` previously returned `1/12`.
