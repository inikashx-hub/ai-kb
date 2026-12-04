# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 17/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 17/40]
<!-- Q-MAP: Q1: 2 -->

```python
        f"- **Total Distilled Chats:** {len(chats)}",
        "",
        "## Weekly Focus Priorities",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
        "- Review top 3 recurring items in `core/Weak Areas & Mistake Radar.md` before every weekend mock.",
    ]
    (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl) + "\n", encoding="utf-8")

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_MODELS

    journal = load_journal()
    chats_map = journal["chats"]
    discovered = discover_chat_files()
    discovered_paths = {d["rel_path"] for d in discovered}

    # Prune deleted chats from journal & distilled/
    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_dist = chats_map[old_rel].get("distilled_path")
            if old_dist and Path(old_dist).exists():
                Path(old_dist).unlink()
            del chats_map[old_rel]

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        expected_dist = compute_distilled_path(item).as_posix()
        is_new_or_changed = (
            (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_dist)
            or (not Path(expected_dist).exists())
        )
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
            priority = 1 if is_new_or_changed else 0
            to_process.append((priority, item["mtime"], item))

    to_process.sort(key=lambda x: (x[0], x[1]), reverse=True)
    pending_items = [x[2] for x in to_process]

    # Build packed batches (<= 5 chats and <= 55KB per call)
    packs = []
    cur_pack = []
    cur_chars = 0
    for it in pending_items:
        sz = min(len(it["text"]), MAX_PER_CHAT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_CHATS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(it)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)

    api_calls = 0
    processed_count = 0
    disabled_models: set[str] = set()
    rate_limited_counts: Counter = Counter()

    for pack in packs:
        llm_results = None
        used_model = "extractive"
        available_models = [m for m in models if m not in disabled_models]

        if api_key and available_models and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, models, api_key, disabled_models, rate_limited_counts
            )
            api_calls += 1

        by_path = {}
        by_title = {}
        if llm_results:
            for r in llm_results:
                rp = str(r.get("rel_path", "")).strip()
                if rp:
                    by_path[rp] = r
                    by_title[Path(rp).stem.lower()] = r

        for item in pack:
            r = by_path.get(item["rel_path"]) or by_title.get(item["title"].lower())
            if r:
                explicit = parse_explicit_tracks(item["text"])
                existing_mistakes = r.get("mistakes") or []
                seen_keys = {
                    (str(m.get("topic", "")).lower(), str(m.get("error", "")).lower())
                    for m in existing_mistakes
                }
                for ex in explicit:
                    if (ex["topic"].lower(), ex["error"].lower()) not in seen_keys:
                        existing_mistakes.append(ex)

                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": used_model,
                    "summary": str(r.get("summary", "")).strip(),
                    "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()],
                    "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()],
                    "mistakes": existing_mistakes,
                    "mocks": r.get("mocks") or [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                fb = extractive_fallback(item)
                rec = {
                    "sha1": item["sha1"],
                    "subject": item["subject"],
                    "title": item["title"],
                    "date": item["date"],
                    "mtime": item["mtime"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            old_dist = (chats_map.get(item["rel_path"]) or {}).get("distilled_path")
            new_dist = write_distilled_card(item, rec)
            if old_dist and old_dist != new_dist and Path(old_dist).exists():
                Path(old_dist).unlink()

            rec["distilled_path"] = new_dist
            chats_map[item["rel_path"]] = rec
            processed_count += 1

    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
        f"distill.py complete: discovered={len(discovered)}, processed={processed_count}, "
        f"api_calls={api_calls}, total_journal={len(chats_map)}"
    )

if __name__ == "__main__":
    main()
```

Say **`2`** (or **`Next`**) when you're ready for File 2: **`semantic.py`**.

## User

2

## Model

**Exact filename (at repo root):** `semantic.py`

This updated `semantic.py` is tuned for `gemini-embedding-001`'s `30,000 TPM` Free-Tier ceiling (`15`-doc batches with adaptive TPM pacing and partial-cache saving so an initial backfill never triggers `429` or loses progress), aligns `SUBJECT_ALIASES` with `build-kb.py`, and falls back deterministically to TF-IDF + tag similarity if `GEMINI_API_KEY` is unavailable.

### File 2 of 5: `semantic.py`

```python
import base64
import hashlib
import json
import math
import os
import re
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
KB_DIR = Path("kb")
CORE_DIR = Path("core")
TRACKER_DIR = Path("tracker")

JOURNAL_PATH = TRACKER_DIR / "journal.json"
EMBEDDINGS_PATH = TRACKER_DIR / "embeddings.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
SYNTHESIS_PATH = CORE_DIR / "Semantic Synthesis.md"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 768
EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "15"))
MAX_EMBED_TEXT_CHARS = 1800  # ~450 tokens max -> <= 6,750 tokens/batch (safe for 30K TPM)
DUPLICATE_THRESHOLD = 0.90

DEFAULT_SYNTH_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
]

SUBJECT_ALIASES = {
    "distilled": "distilled",
    "maths": "maths",
    "math": "maths",
    "quant": "maths",
    "quantitative-aptitude": "maths",
    "reasoning": "reasoning",
    "logical-reasoning": "reasoning",
    "english": "english",
    "general-awareness": "general-awareness",
    "ga": "general-awareness",
    "banking-ga": "general-awareness",
    "gk": "general-awareness",
    "books": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}

STOPWORDS = {
    "this", "that", "with", "from", "have", "what", "when", "where", "which",
    "your", "will", "into", "about", "there", "these", "those", "their", "then",
    "than", "some", "such", "also", "only", "more", "most", "very", "just",
    "like", "been", "were", "they", "them", "here", "each", "file", "part",
    "chat", "distilled", "summary", "takeaways", "model", "user", "using",
}

def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower() or "miscellaneous"

def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)

def encode_f16_b64(vec: list[float]) -> str:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    unit = [max(-65500.0, min(65500.0, float(v) / norm)) for v in vec]
    raw = struct.pack(f"<{len(unit)}e", *unit)
    return base64.b64encode(raw).decode("ascii")

def decode_f16_b64(b64: str) -> list[float]:
    raw = base64.b64decode(b64.encode("ascii"))
    n = len(raw) // 2
    return list(struct.unpack(f"<{n}e", raw))

def cosine_dense(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if (na > 0 and nb > 0) else 0.0

def tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
    return [t for t in tokens if t not in STOPWORDS]

def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem

def collect_documents(journal: dict) -> list[dict]:
    docs = []
    chats_journal = journal.get("chats", {})

    # 1. Distilled chats (primary semantic units for chats/)
    seen_chat_sources = set()
    for chat_rel, rec in chats_journal.items():
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        concepts = rec.get("concepts") or []
        facts = " | ".join(rec.get("key_facts") or [])
        mistakes = " ".join(
            f"{m.get('subject', '')} {m.get('topic', '')} {m.get('error', '')} {m.get('action', '')}"
            for m in (rec.get("mistakes") or [])
        )
        embed_text = (
            f"Subject: {subj}\n"
            f"Title: {rec.get('title', '')}\n"
            f"Concepts: {', '.join(concepts)}\n"
            f"Summary: {rec.get('summary', '')}\n"
            f"Facts: {facts}\n"
            f"Mistakes: {mistakes}"
        )[:MAX_EMBED_TEXT_CHARS]

        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "subject": subj,
            "title": rec.get("title", Path(chat_rel).stem),
            "date": rec.get("date", ""),
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted({str(c).strip().lower() for c in concepts if str(c).strip()}),
            "summary": rec.get("summary", ""),
            "embed_text": embed_text,
            "sha1": sha1_text(embed_text),
            "stem_norm": normalize_stem(chat_rel),
        })

    # 2. Any un-distilled raw chat files (fallback)
    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if (
                not p.is_file()
                or p.suffix.lower() not in {".md", ".txt"}
                or p.name.lower() == "readme.md"
                or p.name.startswith(".")
            ):
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if rel in seen_chat_sources:
                continue
            txt = read_text_safe(p).strip()
            if len(txt) < 40:
                continue
            txt_head = txt[:MAX_EMBED_TEXT_CHARS]
            parts = p.relative_to(CHATS_DIR).parts
            subj = canonical_subject(parts[0]) if len(parts) >= 2 else "miscellaneous"
            docs.append({
                "doc_id": rel,
                "doc_type": "chat",
                "subject": subj,
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(p.stem)[:6],
                "summary": txt_head[:260].replace("\n", " "),
                "embed_text": f"Title: {p.stem}\nSubject: {subj}\n{txt_head}"[:MAX_EMBED_TEXT_CHARS],
                "sha1": sha1_text(txt_head),
                "stem_norm": normalize_stem(rel),
            })

    # 3. Core docs (excluding Semantic Synthesis itself to avoid self-feedback loop)
    if CORE_DIR.exists():
        for p in sorted(CORE_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if p.name == SYNTHESIS_PATH.name:
                continue
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            embed_text = f"Core Document: {p.stem}\n{txt}"[:MAX_EMBED_TEXT_CHARS]
            docs.append({
                "doc_id": rel,
                "doc_type": "core",
                "subject": "core",
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": rel,
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "concepts": tokenize(p.stem)[:6],
                "summary": txt[:260].replace("\n", " "),
                "embed_text": embed_text,
                "sha1": sha1_text(embed_text),
                "stem_norm": normalize_stem(rel),
            })

    # 4. KB compendiums
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            headings = [ln.strip() for ln in txt.splitlines() if ln.strip().startswith("#")][:40]
            head_block = "\n".join(headings) if headings else txt[:1200]
            embed_text = f"Reference Book: {p.stem}\nOutline:\n{head_block}\n{txt[:700]}"[:MAX_EMBED_TEXT_CHARS]
            docs.append({
                "doc_id": rel,
                "doc_type": "kb",
                "subject": "general-awareness",
                "title": p.stem,
                "date": "",
                "source_rel": rel,
                "distilled_rel": "",
                "raw_url": f"{RAW_BASE}/{urllib.parse.quote(rel)}",
                "distilled_url": "",
                "concepts": tokenize(p.stem + " " + head_block)[:8],
                "summary": head_block[:260].replace("\n", " "),
                "embed_text": embed_text,
                "sha1": sha1_text(embed_text),
                "stem_norm": normalize_stem(rel),
            })

    return docs

def load_embeddings_cache() -> dict:
    if EMBEDDINGS_PATH.exists():
        try:
            data = json.loads(read_text_safe(EMBEDDINGS_PATH))
            if isinstance(data, dict):
                data.setdefault("items", {})
                return data
        except Exception:
            pass
    return {"model": EMBED_MODEL, "dims": EMBED_DIMS, "items": {}}

def batch_embed_gemini(texts: list[str], api_key: str) -> list[list[float]]:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{EMBED_MODEL}:batchEmbedContents?key={urllib.parse.quote(api_key)}"
    )
    requests_payload = [
        {
            "model": f"models/{EMBED_MODEL}",
            "content": {"parts": [{"text": t}]},
            "taskType": "SEMANTIC_SIMILARITY",
            "outputDimensionality": EMBED_DIMS,
        }
        for t in texts
    ]
    body = json.dumps({"requests": requests_payload}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    embs = raw.get("embeddings", [])
    return [e.get("values", []) for e in embs]

def refresh_embeddings(docs: list[dict], cache: dict, api_key: str) -> tuple[dict[str, list[float]], int]:
    items = cache.get("items", {})
    active_ids = {d["doc_id"] for d in docs}
    for k in list(items.keys()):
        if k not in active_ids:
            del items[k]

    need_api = []
    for d in docs:
        prev = items.get(d["doc_id"])
        if not prev or prev.get("sha1") != d["sha1"] or not prev.get("vec_f16"):
            need_api.append(d)

    # Newest dated chats embedded first if initial backfill exceeds batch cap
    need_api.sort(key=lambda d: (d["date"], d["doc_id"]), reverse=True)

    api_batches = 0
    if api_key and need_api:
        for i in range(0, len(need_api), EMBED_BATCH_SIZE):
            if api_batches >= MAX_EMBED_BATCHES:
                break
            batch = need_api[i : i + EMBED_BATCH_SIZE]
            if api_batches > 0:
                time.sleep(EMBED_SLEEP_SEC)

            for attempt in range(2):
                try:
                    vecs = batch_embed_gemini([b["embed_text"] for b in batch], api_key)
                    api_batches += 1
                    if len(vecs) == len(batch):
                        for doc, vec in zip(batch, vecs):
                            if vec:
                                items[doc["doc_id"]] = {
                                    "sha1": doc["sha1"],
                                    "vec_f16": encode_f16_b64(vec),
                                }
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")[:200]
                    print(f"[WARN] Embedding API HTTP {e.code}: {err_txt}")
                    if e.code == 429 and attempt == 0:
                        time.sleep(30.0)
                        continue
                    need_api = []  # Stop further batches cleanly on quota/fatal errors
                    break
                except Exception as e:
                    print(f"[WARN] Embedding API failed: {e}")
                    need_api = []
                    break

    dense_vecs = {}
    for d in docs:
        rec = items.get(d["doc_id"])
        if rec and rec.get("sha1") == d["sha1"] and rec.get("vec_f16"):
            try:
                dense_vecs[d["doc_id"]] = decode_f16_b64(rec["vec_f16"])
            except Exception:
                pass

    cache["model"] = EMBED_MODEL
    cache["dims"] = EMBED_DIMS
    cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cache["items"] = items
    return dense_vecs, api_batches

def build_tfidf_vectors(docs: list[dict]) -> dict[str, dict[str, float]]:
    n_docs = max(1, len(docs))
    doc_tokens = {}
    df: Counter = Counter()
    for d in docs:
        toks = tokenize(d["embed_text"] + " " + " ".join(d["concepts"] * 2))
        tf = Counter(toks)
        doc_tokens[d["doc_id"]] = tf
        for term in tf:
            df[term] += 1

    vecs = {}
    for d in docs:
        tf = doc_tokens[d["doc_id"]]
        total = sum(tf.values()) or 1
        w = {}
        for term, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
            w[term] = (cnt / total) * idf
        norm = math.sqrt(sum(v * v for v in w.values())) or 1.0
        vecs[d["doc_id"]] = {t: val / norm for t, val in w.items()}
    return vecs

def cosine_sparse(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        a, b = b, a
    return sum(val * b.get(k, 0.0) for k, val in a.items())

def jaccard_concepts(a: list[str], b: list[str]) -> float:
    sa, sb = set(a), set(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)

def pair_similarity(d1: dict, d2: dict, dense_vecs: dict, tfidf_vecs: dict) -> tuple[float, list[str], str]:
    id1, id2 = d1["doc_id"], d2["doc_id"]
    tf_sim = cosine_sparse(tfidf_vecs.get(id1, {}), tfidf_vecs.get(id2, {}))
    tag_sim = jaccard_concepts(d1["concepts"], d2["concepts"])
    shared = sorted(set(d1["concepts"]) & set(d2["concepts"]))

    v1, v2 = dense_vecs.get(id1), dense_vecs.get(id2)
    if v1 and v2:
        gem_sim = max(0.0, cosine_dense(v1, v2))
        score = min(1.0, 0.80 * gem_sim + 0.12 * tf_sim + 0.08 * tag_sim)
        return round(score, 4), shared, "gemini+hybrid"
    score = min(1.0, 0.85 * tf_sim + 0.15 * tag_sim)
    return round(score, 4), shared, "tfidf"

def cluster_documents(docs: list[dict], dense_vecs: dict, tfidf_vecs: dict) -> list[dict]:
    candidates = sorted(docs, key=lambda d: (d["doc_type"] != "chat", d["date"], d["doc_id"]), reverse=True)
    clusters = []
    max_cluster_size = 12
    mostly_dense = bool(docs) and (len(dense_vecs) >= len(docs) * 0.7)
    sim_threshold = 0.72 if mostly_dense else 0.24

    for d in candidates:
        best_idx = -1
        best_sim = 0.0
        for idx, cl in enumerate(clusters):
            if len(cl["members"]) >= max_cluster_size:
                continue
            anchor = cl["anchor"]
            sim, _, _ = pair_similarity(d, anchor, dense_vecs, tfidf_vecs)
            if len(cl["members"]) > 1:
                sims = [pair_similarity(d, m, dense_vecs, tfidf_vecs)[0] for m in cl["members"][:3]]
                sim = sum(sims) / len(sims)
            if sim >= sim_threshold and sim > best_sim:
                best_sim = sim
                best_idx = idx

        if best_idx >= 0:
            clusters[best_idx]["members"].append(d)
        else:
            clusters.append({"anchor": d, "members": [d]})

    final_clusters = []
    singletons = []
    for cl in clusters:
        if len(cl["members"]) >= 2:
            final_clusters.append(cl["members"])
        else:
            singletons.extend(cl["members"])

    if singletons:
        by_subj = defaultdict(list)
        for s in singletons:
            by_subj[s["subject"]].append(s)
        for members in by_subj.values():
            for i in range(0, len(members), max_cluster_size):
                final_clusters.append(members[i : i + max_cluster_size])

    labeled = []
    used_slugs = set()
    for idx, members in enumerate(final_clusters, 1):
        concept_counts: Counter = Counter()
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

def synthesize_clusters(clusters: list[dict], doc_map: dict, api_key: str) -> str:
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = [c for c in clusters if c["size"] >= 2][:4]
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    env_models = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    models = env_models or DEFAULT_SYNTH_MODELS

    if not active:
        return (
            "# Cross-URL Semantic Synthesis\n\n"
            f"> Updated `{now_str}` — Waiting for 2+ semantically connected chats to form active clusters.\n"
        )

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
            "You are synthesizing cross-chat patterns for an SBI PO 2027 aspirant and builder.\n"
            "For each semantic cluster below, write concise cross-URL insights: "
            "(1) common thread uniting these chats across folders/dates, "
            "(2) recurring gaps/mistakes or technical decisions, and "
            "(3) one concrete next action.\n"
            "Format cleanly in Markdown with ## headings per cluster.\n\n"
            + "\n\n".join(blocks)
        )
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.25},
        }).encode("utf-8")

        for model in models:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            )
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=75) as resp:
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
                    )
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
    return "\n".join(lines)

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
```
