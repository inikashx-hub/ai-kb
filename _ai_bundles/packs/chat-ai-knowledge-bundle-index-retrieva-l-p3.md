# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 3/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 3/31]

```python
        f"> Updated `{date.today().isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
        "",
        "| Date | Platform | Exam | Score | Percentile | Weakest Area |",
        "|---|---|---|---|---|---|",
    ]
    if all_mocks:
        for mk in sorted(all_mocks, key=lambda x: x["date"], reverse=True)[:40]:
            sb.append(
                f"| {mk['date']} | {mk['platform']} | {mk['exam']} | "
                f"{mk['score']} | {mk['percentile']} | {mk['weakest_area']} |"
            )
    else:
        sb.append("| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |")
    (CORE_DIR / "Mock Scoreboard.md").write_text("\n".join(sb) + "\n", encoding="utf-8")

    # 3. Preparation Timeline.md
    today = date.today()
    days_prelims = (PRELIMS_TARGET - today).days
    days_mains = (MAINS_TARGET - today).days
    phase = (
        "Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI"
        if days_prelims > 180
        else ("Phase 2: Speed Drills & Sectional Mocks" if days_prelims > 60 else "Phase 3: Full-Length Prelims Sprint & Mistake Pruning")
    )
    tl = [
        "# SBI PO 2027 Preparation Timeline",
        "",
        f"- **Current Date:** {today.isoformat()}",
        f"- **Days to Prelims (~Aug 2027):** **{days_prelims} days**",
        f"- **Days to Mains (~Sep 2027):** **{days_mains} days**",
        f"- **Active Phase:** {phase}",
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

    # Clean empty dirs in distilled/
    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        is_new_or_changed = (not prev) or (prev.get("sha1") != item["sha1"]) or (not prev.get("distilled_path")) or (not Path(prev["distilled_path"]).exists())
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
            # New/changed chats take strict priority over retrying extractive upgrades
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
    for idx, pack in enumerate(packs):
        llm_results = None
        used_model = "extractive"

        if api_key and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(pack, models, api_key)
            api_calls += 1

        by_path = {}
        if llm_results:
            for r in llm_results:
                rp = r.get("rel_path")
                if rp:
                    by_path[rp] = r

        for item in pack:
            r = by_path.get(item["rel_path"])
            if r:
                # Merge explicit [TRACK] tags so none are ever dropped
                explicit = parse_explicit_tracks(item["text"])
                existing_mistakes = r.get("mistakes") or []
                seen_keys = {(m.get("topic", "").lower(), m.get("error", "").lower()) for m in existing_mistakes}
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

            rec["distilled_path"] = write_distilled_card(item, rec)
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

---

### Complete File 3: `.github/scripts/semantic.py`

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
BRANCH = os.environ.get("KB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 768
EMBED_BATCH_SIZE = 20
EMBED_SLEEP_SEC = 1.0
MAX_EMBED_TEXT_CHARS = 1800  # ~450 tokens max -> well inside 30,000 TPM limit
DUPLICATE_THRESHOLD = 0.90

DEFAULT_SYNTH_MODELS = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]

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

def strip_fence(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\n?```\s*$", "", s)
    return s.strip()

def encode_f16_b64(vec: list) -> str:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    unit = [max(-65500.0, min(65500.0, float(v) / norm)) for v in vec]
    raw = struct.pack(f"<{len(unit)}e", *unit)
    return base64.b64encode(raw).decode("ascii")

def decode_f16_b64(b64: str) -> list:
    raw = base64.b64decode(b64.encode("ascii"))
    n = len(raw) // 2
    return list(struct.unpack(f"<{n}e", raw))

def cosine_dense(a: list, b: list) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if (na > 0 and nb > 0) else 0.0

def tokenize(text: str) -> list:
    tokens = re.findall(r"[a-z0-9][a-z0-9_-]{2,}", text.lower())
    return [t for t in tokens if t not in STOPWORDS]

def normalize_stem(rel_path: str) -> str:
    stem = Path(rel_path).stem.lower()
    stem = re.sub(r"[\s_-]*\(?(?:part|p)\s*\d+(?:\s*of\s*\d+)?\)?$", "", stem).strip()
    return stem

def collect_documents(journal: dict) -> list:
    docs = []
    chats_journal = journal.get("chats", {})

    # 1. Distilled chats (primary semantic units for chats/)
    seen_chat_sources = set()
    for chat_rel, rec in chats_journal.items():
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        concepts = rec.get("concepts") or []
        facts = " | ".join(rec.get("key_facts") or [])
        mistakes = " ".join(
            f"{m.get('subject', '')} {m.get('topic', '')} {m.get('error', '')} {m.get('action', '')}"
            for m in (rec.get("mistakes") or [])
        )
        embed_text = (
            f"Subject: {rec.get('subject', 'miscellaneous')}\n"
            f"Title: {rec.get('title', '')}\n"
            f"Concepts: {', '.join(concepts)}\n"
            f"Summary: {rec.get('summary', '')}\n"
            f"Facts: {facts}\n"
            f"Mistakes: {mistakes}"
        )[:MAX_EMBED_TEXT_CHARS]

        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "subject": rec.get("subject", "miscellaneous"),
            "title": rec.get("title", Path(chat_rel).stem),
            "date": rec.get("date", ""),
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted(set(concepts)),
            "summary": rec.get("summary", ""),
            "embed_text": embed_text,
            "sha1": sha1_text(embed_text),
            "stem_norm": normalize_stem(chat_rel),
        })

    # 2. Any un-distilled raw chat files (fallback)
    if CHATS_DIR.exists():
        for p in CHATS_DIR.rglob("*"):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"} or p.name.lower() == "readme.md":
                continue
            rel = p.relative_to(Path(".")).as_posix()
            if rel in seen_chat_sources:
                continue
            txt = read_text_safe(p)[:MAX_EMBED_TEXT_CHARS]
            parts = p.relative_to(CHATS_DIR).parts
            subj = parts[0].lower() if len(parts) >= 2 else "miscellaneous"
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
                "summary": txt[:260].replace("\n", " "),
                "embed_text": f"Title: {p.stem}\nSubject: {subj}\n{txt}"[:MAX_EMBED_TEXT_CHARS],
                "sha1": sha1_text(txt),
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
            txt = read_text_safe(p)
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
            txt = read_text_safe(p)
            headings = [ln.strip() for ln in txt.splitlines() if ln.strip().startswith("#")][:40]
            head_block = "\n".join(headings) if headings else txt[:1200]
            embed_text = f"Reference Book: {p.stem}\nOutline:\n{head_block}\n{txt[:700]}"[:MAX_EMBED_TEXT_CHARS]
            docs.append({
                "doc_id": rel,
                "doc_type": "kb",
                "subject": "kb",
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

def batch_embed_gemini(texts: list, api_key: str) -> list:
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

def refresh_embeddings(docs: list, cache: dict, api_key: str) -> tuple:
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

    api_batches = 0
    if api_key and need_api:
        for i in range(0, len(need_api), EMBED_BATCH_SIZE):
            batch = need_api[i : i + EMBED_BATCH_SIZE]
            if api_batches > 0:
                time.sleep(EMBED_SLEEP_SEC)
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
            except urllib.error.HTTPError as e:
                print(f"[WARN] Embedding API HTTP {e.code}: {e.read().decode('utf-8', errors='ignore')[:200]}")
                break
            except Exception as e:
                print(f"[WARN] Embedding API failed: {e}")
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

def build_tfidf_vectors(docs: list) -> dict:
    n_docs = max(1, len(docs))
    doc_tokens = {}
    df = Counter()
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

def cosine_sparse(a: dict, b: dict) -> float:
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        a, b = b, a
    return sum(val * b.get(k, 0.0) for k, val in a.items())

def jaccard_concepts(a: list, b: list) -> float:
    sa, sb = set(a), set(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)

def pair_similarity(d1: dict, d2: dict, dense_vecs: dict, tfidf_vecs: dict) -> tuple:
    id1, id2 = d1["doc_id"], d2["doc_id"]
    tf_sim = cosine_sparse(tfidf_vecs.get(id1, {}), tfidf_vecs.get(id2, {}))
    tag_sim = jaccard_concepts(d1["concepts"], d2["concepts"])
    shared = sorted(set(d1["concepts"]) & set(d2["concepts"]))

    v1, v2 = dense_vecs.get(id1), dense_vecs.get(id2)
    if v1 and v2:
        gem_sim = max(0.0, cosine_dense(v1, v2))
        score = min(1.0, 0.80 * gem_sim + 0.12 * tf_sim + 0.08 * tag_sim)
        return round(score, 4), shared, "gemini+hybrid"
    else:
        score = min(1.0, 0.85 * tf_sim + 0.15 * tag_sim)
        return round(score, 4), shared, "tfidf"

def cluster_documents(docs: list, dense_vecs: dict, tfidf_vecs: dict) -> list:
    # Greedy semantic clustering across all folders/subjects
    # Prefer clustering chat & core knowledge units
    candidates = sorted(docs, key=lambda d: (d["doc_type"] != "chat", d["date"], d["doc_id"]), reverse=True)
    clusters = []
    max_cluster_size = 12
    sim_threshold = 0.72 if len(dense_vecs) >= len(docs) * 0.7 else 0.24

    for d in candidates:
        best_idx = -1
        best_sim = 0.0
        for idx, cl in enumerate(clusters):
            if len(cl["members"]) >= max_cluster_size:
                continue
            anchor = cl["anchor"]
            sim, _, _ = pair_similarity(d, anchor, dense_vecs, tfidf_vecs)
            # Also check mean against first 3 members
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

    # Separate clusters (>=2 docs) vs small leftovers -> merge singletons by subject fallback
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
        for subj, members in by_subj.items():
            for i in range(0, len(members), max_cluster_size):
                final_clusters.append(members[i : i + max_cluster_size])

    labeled = []
    used_slugs = set()
    for idx, members in enumerate(final_clusters, 1):
        concept_counts = Counter()
        subjects = Counter()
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

def synthesize_clusters(clusters: list, doc_map: dict, api_key: str) -> str:
    enabled = os.environ.get("ENABLE_CLUSTER_SYNTHESIS", "1").strip() == "1"
    active = [c for c in clusters if c["size"] >= 2][:4]
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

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

        for model in DEFAULT_SYNTH_MODELS:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=75) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                txt = raw["candidates"][0]["content"]["parts"][0]["text"].strip()
                if txt:
                    return (
                        "# Cross-URL Semantic Synthesis\n\n"
                        f"> Updated `{now_str}` | Engine: `{model}` | Clusters Synthesized: {len(active)}\n\n"
                        + txt
                        + "\n"
                    )
            except Exception as e:
                print(f"[WARN] Synthesis model {model} failed: {e}")
                continue

    # Deterministic fallback summary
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
    CORE_DIR.mkdir(parents=True, exist_ok=True)

    journal = {"chats": {}}
    if JOURNAL_PATH.exists():
        try:
            journal = json.loads(read_text_safe(JOURNAL_PATH))
        except Exception:
            pass

    docs = collect_documents(journal)
    doc_map = {d["doc_id"]: d for d in docs}
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    emb_cache = load_embeddings_cache()
    dense_vecs, embed_batches = refresh_embeddings(docs, emb_cache, api_key)
    EMBEDDINGS_PATH.write_text(json.dumps(emb_cache, ensure_ascii=False), encoding="utf-8")

    tfidf_vecs = build_tfidf_vectors(docs)

    min_threshold = 0.62 if len(dense_vecs) >= len(docs) * 0.7 else 0.18
    neighbors = {}
    duplicates = []
    seen_dup_pairs = set()

    for d1 in docs:
        scored = []
        same_stem_kept = 0
        for d2 in docs:
            if d1["doc_id"] == d2["doc_id"]:
                continue
            sim, shared, mode = pair_similarity(d1, d2, dense_vecs, tfidf_vecs)

            # Flag cross-folder / distinct-file near duplicates
            if sim >= DUPLICATE_THRESHOLD and d1["subject"] != d2["subject"]:
                pair_key = tuple(sorted([d1["doc_id"], d2["doc_id"]]))
                if pair_key not in seen_dup_pairs:
                    seen_dup_pairs.add(pair_key)
                    duplicates.append({
                        "a": d1["doc_id"],
                        "b": d2["doc_id"],
                        "score": sim,
                        "shared_concepts": shared[:5],
                    })

            if sim < min_threshold:
                continue

            is_same_stem = (d1["stem_norm"] and d1["stem_norm"] == d2["stem_norm"] and d1["subject"] == d2["subject"])
            if is_same_stem and same_stem_kept >= 1:
                continue
            if is_same_stem:
                same_stem_kept += 1

            cross_bonus = 0.02 if d1["subject"] != d2["subject"] else 0.0
            scored.append((sim + cross_bonus, sim, d2, shared, mode))

        scored.sort(key=lambda x: x[0], reverse=True)
        top_links = []
        for _, raw_sim, d2, shared, mode in scored[:5]:
            top_links.append({
                "doc_id": d2["doc_id"],
                "doc_type": d2["doc_type"],
                "subject": d2["subject"],
                "title": d2["title"],
                "score": raw_sim,
                "shared_concepts": shared[:5],
                "target_url": d2["distilled_url"] or d2["raw_url"],
                "raw_url": d2["raw_url"],
                "mode": mode,
            })
        neighbors[d1["doc_id"]] = top_links

    clusters = cluster_documents(docs, dense_vecs, tfidf_vecs)
    synth_md = synthesize_clusters(clusters, doc_map, api_key)
    SYNTHESIS_PATH.write_text(synth_md, encoding="utf-8")

    graph = {
        "version": 1,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "doc_count": len(docs),
        "gemini_embedded_count": len(dense_vecs),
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
        f"semantic.py complete: docs={len(docs)}, gemini_vecs={len(dense_vecs)}, "
        f"embed_batches={embed_batches}, clusters={len(clusters)}, duplicates={len(duplicates)}"
    )

if __name__ == "__main__":
    main()
```

---

### Complete File 4: `.github/scripts/build-kb.py`

```python
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("KB_BRANCH", "main")
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
PAGES_BASE = f"https://{REPO.split('/')[0]}.github.io/{REPO.split('/')[1]}"

CHATS_DIR = Path("chats")
KB_DIR = Path("kb")
CORE_DIR = Path("core")
DISTILLED_DIR = Path("distilled")
TRACKER_DIR = Path("tracker")

OUT_DIR = Path("_ai_bundles")
PACKS_DIR = OUT_DIR / "packs"
TOPICS_DIR = OUT_DIR / "topics"
SEMANTIC_DIR = OUT_DIR / "semantic"

JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"

ALLOWED_EXTS = {".md", ".txt"}
CORE_SUBJECTS = {"core", "syllabus", "strategy", "formulas", "vocabulary", "vocab"}

MAX_CHARS_PER_PACK = 42000
HOT_CORE_SPLIT_CHARS = 34000
SEMANTIC_PACK_MAX_CHARS = 32000
RECENT_DAYS = 14
HOT_RECENT_MAX_CHATS = 40
HOT_RECENT_MAX_CHARS = 38000
MAX_PREVIEW_CHARS = 1800

SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

def slugify(s: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.strip().lower()).strip("-")
    return s or "untitled"

def human_title(stem: str) -> str:
    return re.sub(r"[-_]+", " ", stem).strip()

def read_text_safe(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="ignore")

def estimate_tokens(chars: int) -> int:
    return max(1, chars // 4)

def git_last_commit_date(p: Path) -> str:
    try:
        out = subprocess.check_output(
            ["git", "log", "-1", "--format=%cs", "--", p.as_posix()],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if out:
            return out
    except Exception:
        pass
    return datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%d")

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(read_text_safe(p))
        except Exception:
            pass
    return default
```
