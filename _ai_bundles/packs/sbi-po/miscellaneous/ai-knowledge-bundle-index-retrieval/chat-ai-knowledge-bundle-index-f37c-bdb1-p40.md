# Subject Pack: chat-ai-knowledge-bundle-index-f37c-bdb1 (Part 40/42 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 40/42]
<!-- Q-MAP: Q1: Done | Q2: 1. Confirm `semantic.py` migrated cleanly: Expand th | Q3: 2. Confirm `distill.py` segment-delta output: Check  | Q4: 3. Confirm `audio.py` & Pages: Once `deploy-pages` t -->

```python
        subjects: Counter = Counter()
        for m in members:
            subjects[m["subject"]] += 1
            for c in m["concepts"]:
                concept_counts[c] += 1

        top_terms = [w for w, _ in concept_counts.most_common(3)]
        if not top_terms:
            top_terms = tokenize(members[0]["title"])[:3] or [members[0]["subject"]]
        label = " / ".join(t.replace("-", " ").title() for t in top_terms)
        base_slug = re.sub(r"[^a-z0-9]+", "-", "-".join(top_terms).lower()).strip("-") or f"cluster-{idx}"
        slug = base_slug
        n = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{n}"
            n += 1
        used_slugs.add(slug)

        labeled.append({
            "cluster_id": f"c{idx:03d}",
            "slug": slug,
            "label": label,
            "subjects": sorted(subjects.keys()),
            "concepts": [w for w, _ in concept_counts.most_common(8)],
            "doc_ids": [m["doc_id"] for m in members],
            "size": len(members),
        })

    labeled.sort(key=lambda c: c["size"], reverse=True)
    return labeled

def compute_synthesis_hash(clusters: list[dict], doc_map: dict) -> str:
    active = [c for c in clusters if c["size"] >= 2][:4]
    payload = [
        {
            "slug": c["slug"],
            "docs": [(did, doc_map[did]["sha1"]) for did in sorted(c["doc_ids"]) if did in doc_map],
        }
        for c in active
    ]
    return sha1_text(json.dumps(payload, sort_keys=True))

def synthesize_clusters(clusters: list[dict], doc_map: dict, api_key: str, prev_graph: dict) -> tuple[str | None, str]:
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = [c for c in clusters if c["size"] >= 2][:4]
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    synth_hash = compute_synthesis_hash(clusters, doc_map)

    if (
        SYNTHESIS_PATH.exists()
        and prev_graph.get("synthesis_hash") == synth_hash
        and os.environ.get("FORCE_SYNTHESIS", "0") != "1"
    ):
        print("[INFO] Cluster hash unchanged; reusing cached Semantic Synthesis.md (0 RPD spent).")
        return None, synth_hash

    if not active:
        return (
            "# Cross-URL Semantic Synthesis\n\n"
            f"> Updated `{now_str}` — Waiting for 2+ semantically connected chats to form active clusters.\n",
            synth_hash,
        )

    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_SYNTH_MODELS

    if enabled and api_key:
        blocks = []
        for cl in active:
            member_notes = []
            for did in cl["doc_ids"][:8]:
                d = doc_map[did]
                member_notes.append(f"- [{d['subject']}] {d['title']}: {d['summary'][:240]}")
            blocks.append(
                f"CLUSTER: {cl['label']} (slug: {cl['slug']}, subjects: {', '.join(cl['subjects'])})\n"
                + "\n".join(member_notes)
            )

        prompt = (
            "Synthesize cross-chat patterns for an SBI PO 2027 aspirant and builder.\n"
            "For each cluster below, write concise cross-URL insights: "
            "(1) common thread across folders/dates, "
            "(2) recurring bottlenecks/mistakes or architectural decisions, and "
            "(3) one concrete next action.\n"
            "Format cleanly in Markdown with ## headings per cluster.\n\n"
            + "\n\n".join(blocks)
        )
        body = json.dumps({
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        }).encode("utf-8")

        for model in models:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            )
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                txt = (parts[0].get("text") or "").strip() if parts else ""
                if txt:
                    return (
                        "# Cross-URL Semantic Synthesis\n\n"
                        f"> Updated `{now_str}` | Engine: `{model}` | Clusters Synthesized: {len(active)}\n\n"
                        + txt
                        + "\n"
                    ), synth_hash
            except urllib.error.HTTPError as e:
                print(f"[WARN] Synthesis model {model} HTTP {e.code}")
                continue
            except Exception as e:
                print(f"[WARN] Synthesis model {model} failed: {e}")
                continue

    lines = [
        "# Cross-URL Semantic Synthesis",
        "",
        f"> Updated `{now_str}` | Deterministic Semantic Summary | Active Clusters: {len(active)}",
        "",
    ]
    for cl in active:
        lines.append(f"## {cl['label']}")
        lines.append(f"- **Cross-Folder Scope:** {', '.join(cl['subjects'])} ({cl['size']} linked docs)")
        lines.append(f"- **Core Concepts:** {', '.join(cl['concepts'][:6])}")
        for did in cl["doc_ids"][:5]:
            d = doc_map[did]
            lines.append(f"  - `{d['doc_id']}` — {d['summary'][:160]}")
        lines.append("")
    return "\n".join(lines), synth_hash

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    journal = {"chats": {}}
    if JOURNAL_PATH.exists():
        try:
            journal = json.loads(read_text_safe(JOURNAL_PATH))
        except Exception:
            pass

    prev_graph = {}
    if GRAPH_PATH.exists():
        try:
            prev_graph = json.loads(read_text_safe(GRAPH_PATH))
        except Exception:
            pass

    docs, embed_units = collect_documents(journal)
    doc_map = {d["doc_id"]: d for d in docs}
    unit_labels = {u["unit_id"]: u["label"] for u in embed_units}
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    emb_cache = load_embeddings_cache()
    dense_vecs, embed_batches = refresh_embeddings(embed_units, emb_cache, api_key)
    EMBEDDINGS_PATH.write_text(json.dumps(emb_cache, ensure_ascii=False), encoding="utf-8")

    if np is not None:
        score_mat, has_both, best_u_idx, flat_labels = compute_similarity_numpy(docs, dense_vecs, unit_labels)
    else:
        print("[WARN] numpy not installed; using pure-Python similarity fallback.")
        score_mat, has_both, best_u_idx, flat_labels = compute_similarity_pure(docs, dense_vecs, unit_labels)

    dense_docs = sum(1 for d in docs if any(u in dense_vecs for u in d["unit_ids"]))
    mostly_dense = bool(docs) and (dense_docs >= len(docs) * 0.7)
    min_threshold = 0.60 if mostly_dense else 0.18

    neighbors = {}
    duplicates = []
    seen_dup_pairs = set()
    n_docs = len(docs)

    for i in range(n_docs):
        d1 = docs[i]
        scored = []
        same_stem_kept = 0
        c1 = set(d1["concepts"])

        for j in range(n_docs):
            if i == j:
                continue
            d2 = docs[j]
            raw_sim = round(float(score_mat[i][j]), 4)
            shared = sorted(c1 & set(d2["concepts"]))

            if (
                raw_sim >= DUPLICATE_THRESHOLD
                and d1["subject"] != d2["subject"]
                and d1["doc_type"] == "chat"
                and d2["doc_type"] == "chat"
            ):
                pair_key = tuple(sorted([d1["doc_id"], d2["doc_id"]]))
                if pair_key not in seen_dup_pairs:
                    seen_dup_pairs.add(pair_key)
                    duplicates.append({
                        "a": d1["doc_id"],
                        "b": d2["doc_id"],
                        "score": raw_sim,
                        "shared_concepts": shared[:5],
                    })

            if raw_sim < min_threshold:
                continue

            is_same_stem = bool(
                d1["stem_norm"] and d1["stem_norm"] == d2["stem_norm"] and d1["subject"] == d2["subject"]
            )
            if is_same_stem and same_stem_kept >= 1:
                continue
            if is_same_stem:
                same_stem_kept += 1

            cross_bonus = 0.02 if d1["subject"] != d2["subject"] else 0.0
            u_pos = int(best_u_idx[i][j])
            matched_lbl = flat_labels[u_pos] if 0 <= u_pos < len(flat_labels) else ""
            mode = "gemini2+hybrid" if bool(has_both[i][j]) else "tfidf"
            scored.append((raw_sim + cross_bonus, raw_sim, d2, shared, mode, matched_lbl))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_links = []
        for _, raw_sim, d2, shared, mode, matched_lbl in scored[:5]:
            disp_title = f"{d2['title']} · {matched_lbl}" if matched_lbl else d2["title"]
            top_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "subject": d2["subject"],
                "title": disp_title,
                "score": raw_sim,
                "shared_concepts": shared[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": mode,
            })
        neighbors[d1["doc_id"]] = top_links

    clusters = cluster_documents(docs, score_mat, mostly_dense)
    synth_md, synth_hash = synthesize_clusters(clusters, doc_map, api_key, prev_graph)
    if synth_md is not None:
        SYNTHESIS_PATH.write_text(synth_md, encoding="utf-8")

    graph = {
        "version": 3,
        "embed_model": EMBED_MODEL,
        "embed_dims": EMBED_DIMS,
        "numpy_accelerated": np is not None,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "synthesis_hash": synth_hash,
        "doc_count": len(docs),
        "embed_unit_count": len(embed_units),
        "gemini_embedded_units": len(dense_vecs),
        "embed_api_batches": embed_batches,
        "clusters": clusters,
        "duplicates": sorted(duplicates, key=lambda x: x["score"], reverse=True)[:30],
        "neighbors": neighbors,
        "docs": {
            d["doc_id"]: {
                "doc_type": d["doc_type"],
                "subject": d["subject"],
                "title": d["title"],
                "date": d["date"],
                "distilled_rel": d["distilled_rel"],
                "raw_url": d["raw_url"],
                "distilled_url": d["distilled_url"],
                "concepts": d["concepts"],
                "summary": d["summary"][:280],
            }
            for d in docs
        },
    }
    GRAPH_PATH.write_text(json.dumps(graph, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"semantic.py complete ({EMBED_MODEL}, numpy={np is not None}): docs={len(docs)}, "
        f"units={len(embed_units)}, gemini_units={len(dense_vecs)}, embed_batches={embed_batches}, "
        f"clusters={len(clusters)}, duplicates={len(duplicates)}"
    )

if __name__ == "__main__":
    main()
```

### Updated File 2: `.github/workflows/build-kb.yml`

```yaml
name: Build AI Knowledge Bundles

on:
  push:
    branches: ["main"]
    paths:
      - "chats/**"
      - "core/**"
      - "kb/**"
      - "distilled/**"
      - "packs.json"
      - "distill.py"
      - "semantic.py"
      - "audio.py"
      - "build-kb.py"
      - ".github/workflows/build-kb.yml"
  schedule:
    - cron: "0 22 * * *"
  workflow_dispatch:
    inputs:
      force_audio:
        description: "Force regenerate today's Gemini TTS audio overviews"
        type: boolean
        default: false

permissions:
  contents: write
  pages: write
  id-token: write

concurrency:
  group: "build-and-pages"
  cancel-in-progress: false

jobs:
  build-bundles:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository with history
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Python
        uses: actions/setup-python@v5
        with:
          python-version: "3.11"

      - name: Install Python dependencies (numpy)
        run: python3 -m pip install --no-cache-dir numpy

      - name: Ensure ffmpeg is available for MP3 compression
        run: |
          if ! command -v ffmpeg >/dev/null 2>&1; then
            sudo apt-get update && sudo apt-get install -y ffmpeg
          fi

      - name: Distill new/updated chats into distilled/ (segment-delta batches)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash"
          DISTILL_MAX_CALLS: "16"
          DISTILL_SLEEP_SEC: "15.0"
        run: python3 distill.py

      - name: Build inter-URL semantic graph & synthesis (gemini-embedding-2 + numpy)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ENABLE_CLUSTER_SYNTHESIS: "1"
        run: python3 semantic.py

      - name: Generate daily Gemini Audio Overviews (max 1x/day unless forced)
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          GEMINI_AUDIO_SCRIPT_MODELS: "gemini-3.8-flash,gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash-lite"
          GEMINI_TTS_MODELS: "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts"
          ENABLE_AUDIO_OVERVIEWS: "1"
          FORCE_AUDIO: ${{ inputs.force_audio == true && '1' || '0' }}
        run: python3 audio.py

      - name: Build Hot/Cold bundles, semantic packs, llms.txt & UI
        run: |
          python3 build-kb.py
          if [ ! -f index.html ] && [ -f _ai_bundles/packs.html ]; then
            cp _ai_bundles/packs.html index.html
          fi
          touch .nojekyll

      - name: Commit updated distilled notes, audio, semantic links & bundles
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add distilled/ tracker/ core/ _ai_bundles/ index.html llms.txt .nojekyll
          if git diff --staged --quiet; then
            echo "No bundle changes to commit."
          else
            git commit -m "chore: segment distill, gemini-embedding-2, audio & KB bundles [skip ci]"
            git pull --rebase origin main || true
            git push
          fi

      - name: Stage static site for GitHub Pages
        run: |
          mkdir -p _site
          cp index.html .nojekyll _site/
          if [ -f llms.txt ]; then cp llms.txt _site/; fi
          cp -r _ai_bundles _site/_ai_bundles

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: _site

  deploy-pages:
    needs: build-bundles
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

*(Make sure when copying on mobile that no leading ```` ```python ```` / ```` ```yaml ```` or trailing ```` ``` ```` lines sneak into the files!)*

## User

Done

## Model

Awesome! Here is a quick 30-second verification checklist in **GitHub → Actions → Build AI Knowledge Bundles** as this run finishes:

1. **Confirm `semantic.py` migrated cleanly:** Expand the **`Build inter-URL semantic graph & synthesis`** step and verify the log ends with:
   * `Embedding spec changed (gemini-embedding-001:768 -> gemini-embedding-2:768); resetting vector cache cleanly.`
   * `semantic.py complete (gemini-embedding-2, numpy=True): ...`
2. **Confirm `distill.py` segment-delta output:** Check **`Distill new/updated chats`** for `pending_segments=...`, `segments_processed=...` (existing small chats migrate with `0` wasted calls; any multi-segment threads start building cleanly).
3. **Confirm `audio.py` & Pages:** Once **`deploy-pages`** turns green, reload your GitHub Pages tab and open **`🎙️ Audio & Interview`** to verify today's Dec 1 MP3 briefing plays cleanly.

When you're ready to light up **`Maths (0)`** and **`Reasoning (0)`**, just append **`[KB]`** to your finished `.json` topic chats in Google Drive (`Option B`) at the end of your study block—everything else runs automatically from here. Paste any step log if anything flags yellow/red!
