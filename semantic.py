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

try:
    import numpy as np
except ImportError:
    np = None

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

EMBED_MODEL = "gemini-embedding-2"
EMBED_PREFIX = "task: clustering | query: "
EMBED_DIMS = 768
EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "20"))
MAX_EMBED_TEXT_CHARS = 2400  # ~600 tokens/unit -> <=9,000 tokens/batch (safe for 30K TPM)
MAX_KB_CHAPTER_VECTORS = 35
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


def cosine_dense_py(a: list[float], b: list[float]) -> float:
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


def split_kb_chapters(txt: str, book_stem: str) -> list[tuple[str, str]]:
    heading_re = re.compile(r"(?m)^(#{1,2}\s+.+|\d{1,2}\.\s+[A-Z][^\n]{4,80})$")
    matches = list(heading_re.finditer(txt))
    chapters: list[tuple[str, str]] = []

    if len(matches) >= 3:
        for i, m in enumerate(matches):
            start = m.start()
            end = matches[i + 1].start() if i + 1 < len(matches) else len(txt)
            body = txt[start:end].strip()
            if len(body) < 180:
                continue
            ch_title = m.group(1).lstrip("#").strip()[:70]
            chapters.append((ch_title, f"Book: {book_stem}\nChapter: {ch_title}\n{body}"[:MAX_EMBED_TEXT_CHARS]))
            if len(chapters) >= MAX_KB_CHAPTER_VECTORS:
                break

    if not chapters:
        step = max(2000, len(txt) // min(MAX_KB_CHAPTER_VECTORS, max(1, len(txt) // 20000)))
        for idx, pos in enumerate(range(0, len(txt), step), 1):
            slice_txt = txt[pos : pos + MAX_EMBED_TEXT_CHARS].strip()
            if slice_txt:
                chapters.append((f"Part {idx}", f"Book: {book_stem} (Part {idx})\n{slice_txt}"[:MAX_EMBED_TEXT_CHARS]))
            if len(chapters) >= MAX_KB_CHAPTER_VECTORS:
                break

    return chapters or [("Overview", f"Reference Book: {book_stem}\n{txt}"[:MAX_EMBED_TEXT_CHARS])]


def make_embed_payload(raw_text: str) -> tuple[str, str]:
    prefixed = EMBED_PREFIX + raw_text.strip()[:MAX_EMBED_TEXT_CHARS]
    return prefixed, sha1_text(prefixed)


def collect_documents(journal: dict) -> tuple[list[dict], list[dict]]:
    docs = []
    embed_units = []
    chats_journal = journal.get("chats", {})

    # 1. Distilled chats (1 unit for short chats; N segment units for 1M-token threads)
    seen_chat_sources = set()
    for chat_rel, rec in chats_journal.items():
        dist_rel = rec.get("distilled_path", "")
        if not dist_rel or not Path(dist_rel).exists():
            continue
        seen_chat_sources.add(chat_rel)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        title = rec.get("title", Path(chat_rel).stem)
        date_str = rec.get("date", "")
        segs = rec.get("segments") or []

        # Enrich concepts with canonical mistake topics for sharper topic linking
        concepts = {str(c).strip().lower() for c in (rec.get("concepts") or []) if str(c).strip()}
        for m in (rec.get("mistakes") or []):
            t_norm = str(m.get("topic", "")).strip().lower()
            if t_norm and t_norm != "general":
                concepts.add(t_norm)

        unit_ids = []
        if len(segs) >= 2:
            all_seg_texts = []
            for s in segs:
                s_idx = int(s.get("idx", len(unit_ids) + 1))
                t_range = s.get("turn_range", f"Segment {s_idx}")
                s_concepts = [str(c).strip().lower() for c in (s.get("concepts") or []) if str(c).strip()]
                s_facts = " | ".join(s.get("key_facts") or [])
                s_mistakes = " ".join(
                    f"{m.get('subject', '')} {m.get('topic', '')} {m.get('error', '')} {m.get('action', '')}"
                    for m in (s.get("mistakes") or [])
                )
                raw_seg_txt = (
                    f"Subject: {subj}\n"
                    f"Title: {title} ({t_range})\n"
                    f"Concepts: {', '.join(s_concepts)}\n"
                    f"Summary: {s.get('summary', '')}\n"
                    f"Facts: {s_facts}\n"
                    f"Mistakes: {s_mistakes}"
                )
                prefixed, sha = make_embed_payload(raw_seg_txt)
                uid = f"{chat_rel}#seg{s_idx:03d}"
                unit_ids.append(uid)
                all_seg_texts.append(raw_seg_txt[:500])
                embed_units.append({
                    "unit_id": uid,
                    "doc_id": chat_rel,
                    "label": t_range,
                    "date": date_str,
                    "text": prefixed,
                    "sha1": sha,
                })
            combined_doc_text = "\n".join(all_seg_texts)[:6000]
        else:
            facts = " | ".join(rec.get("key_facts") or [])
            mistakes = " ".join(
                f"{m.get('subject', '')} {m.get('topic', '')} {m.get('error', '')} {m.get('action', '')}"
                for m in (rec.get("mistakes") or [])
            )
            raw_txt = (
                f"Subject: {subj}\n"
                f"Title: {title}\n"
                f"Concepts: {', '.join(sorted(concepts))}\n"
                f"Summary: {rec.get('summary', '')}\n"
                f"Facts: {facts}\n"
                f"Mistakes: {mistakes}"
            )
            prefixed, sha = make_embed_payload(raw_txt)
            unit_ids.append(chat_rel)
            embed_units.append({
                "unit_id": chat_rel,
                "doc_id": chat_rel,
                "label": "",
                "date": date_str,
                "text": prefixed,
                "sha1": sha,
            })
            combined_doc_text = raw_txt

        docs.append({
            "doc_id": chat_rel,
            "doc_type": "chat",
            "subject": subj,
            "title": title,
            "date": date_str,
            "source_rel": chat_rel,
            "distilled_rel": dist_rel,
            "raw_url": f"{RAW_BASE}/{urllib.parse.quote(chat_rel)}",
            "distilled_url": f"{RAW_BASE}/{urllib.parse.quote(dist_rel)}",
            "concepts": sorted(concepts),
            "summary": rec.get("summary", ""),
            "embed_text": combined_doc_text,
            "sha1": rec.get("sha1") or sha1_text(combined_doc_text),
            "stem_norm": normalize_stem(chat_rel),
            "unit_ids": unit_ids,
        })

    # 2. Un-distilled raw chats (fallback)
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
            parts = p.relative_to(CHATS_DIR).parts
            subj = canonical_subject(parts[0]) if len(parts) >= 2 else "miscellaneous"
            raw_txt = f"Title: {p.stem}\nSubject: {subj}\n{txt[:MAX_EMBED_TEXT_CHARS]}"
            prefixed, sha = make_embed_payload(raw_txt)
            doc = {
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
                "embed_text": raw_txt,
                "sha1": sha,
                "stem_norm": normalize_stem(rel),
                "unit_ids": [rel],
            }
            docs.append(doc)
            embed_units.append({"unit_id": rel, "doc_id": rel, "label": "", "date": "", "text": prefixed, "sha1": sha})

    # 3. Core docs (excluding Semantic Synthesis itself)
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
            raw_txt = f"Core Document: {p.stem}\n{txt[:MAX_EMBED_TEXT_CHARS]}"
            prefixed, sha = make_embed_payload(raw_txt)
            doc = {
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
                "embed_text": raw_txt,
                "sha1": sha,
                "stem_norm": normalize_stem(rel),
                "unit_ids": [rel],
            }
            docs.append(doc)
            embed_units.append({"unit_id": rel, "doc_id": rel, "label": "", "date": "", "text": prefixed, "sha1": sha})

    # 4. KB compendiums (chapter-granular vectors mapped back to doc_id = rel)
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in {".md", ".txt"}:
                continue
            rel = p.relative_to(Path(".")).as_posix()
            txt = read_text_safe(p).strip()
            if not txt:
                continue
            chapters = split_kb_chapters(txt, p.stem)
            unit_ids = []
            for idx, (ch_title, ch_text) in enumerate(chapters, 1):
                uid = f"{rel}#ch{idx:02d}"
                prefixed, sha = make_embed_payload(ch_text)
                unit_ids.append(uid)
                embed_units.append({
                    "unit_id": uid,
                    "doc_id": rel,
                    "label": ch_title,
                    "date": "",
                    "text": prefixed,
                    "sha1": sha,
                })

            outline = ", ".join(c[0] for c in chapters[:8])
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
                "concepts": tokenize(p.stem + " " + outline)[:10],
                "summary": f"Reference chapters: {outline}"[:260],
                "embed_text": f"Reference Book: {p.stem}\n{outline}\n{txt[:1200]}",
                "sha1": sha1_text(txt[:5000]),
                "stem_norm": normalize_stem(rel),
                "unit_ids": unit_ids,
            })

    return docs, embed_units


def load_embeddings_cache() -> dict:
    if EMBEDDINGS_PATH.exists():
        try:
            data = json.loads(read_text_safe(EMBEDDINGS_PATH))
            if isinstance(data, dict):
                # Never mix vectors from incompatible embedding models or dimensions
                if data.get("model") != EMBED_MODEL or int(data.get("dims", 0)) != EMBED_DIMS:
                    print(
                        f"[INFO] Embedding spec changed ({data.get('model')}:{data.get('dims')} -> "
                        f"{EMBED_MODEL}:{EMBED_DIMS}); resetting vector cache cleanly."
                    )
                    return {"model": EMBED_MODEL, "dims": EMBED_DIMS, "items": {}}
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
    # gemini-embedding-2 uses inline task prefix + outputDimensionality (no taskType field)
    requests_payload = [
        {
            "model": f"models/{EMBED_MODEL}",
            "content": {"parts": [{"text": t}]},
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


def refresh_embeddings(embed_units: list[dict], cache: dict, api_key: str) -> tuple[dict[str, list[float]], int]:
    items = cache.get("items", {})
    active_ids = {u["unit_id"] for u in embed_units}
    for k in list(items.keys()):
        if k not in active_ids:
            del items[k]

    need_api = []
    for u in embed_units:
        prev = items.get(u["unit_id"])
        if not prev or prev.get("sha1") != u["sha1"] or not prev.get("vec_f16"):
            need_api.append(u)

    need_api.sort(key=lambda u: (u["date"], u["unit_id"]), reverse=True)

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
                    vecs = batch_embed_gemini([b["text"] for b in batch], api_key)
                    api_batches += 1
                    if len(vecs) == len(batch):
                        for unit, vec in zip(batch, vecs):
                            if vec:
                                items[unit["unit_id"]] = {
                                    "sha1": unit["sha1"],
                                    "vec_f16": encode_f16_b64(vec),
                                }
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")[:220]
                    print(f"[WARN] Embedding API HTTP {e.code}: {err_txt}")
                    if e.code == 429 and attempt == 0:
                        time.sleep(30.0)
                        continue
                    need_api = []
                    break
                except Exception as e:
                    print(f"[WARN] Embedding API failed: {e}")
                    need_api = []
                    break

    dense_vecs = {}
    for u in embed_units:
        rec = items.get(u["unit_id"])
        if rec and rec.get("sha1") == u["sha1"] and rec.get("vec_f16"):
            try:
                dense_vecs[u["unit_id"]] = decode_f16_b64(rec["vec_f16"])
            except Exception:
                pass

    cache["model"] = EMBED_MODEL
    cache["dims"] = EMBED_DIMS
    cache["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cache["items"] = items
    return dense_vecs, api_batches


def build_tfidf_dicts(docs: list[dict]) -> tuple[list[dict[str, float]], list[str]]:
    n_docs = max(1, len(docs))
    doc_tokens = []
    df: Counter = Counter()
    for d in docs:
        toks = tokenize(d["embed_text"] + " " + " ".join(d["concepts"] * 2))
        tf = Counter(toks)
        doc_tokens.append(tf)
        for term in tf:
            df[term] += 1

    vecs = []
    for tf in doc_tokens:
        total = sum(tf.values()) or 1
        w = {}
        for term, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
            w[term] = (cnt / total) * idf
        norm = math.sqrt(sum(v * v for v in w.values())) or 1.0
        vecs.append({t: val / norm for t, val in w.items()})
    return vecs, sorted(df.keys())


def compute_similarity_numpy(
    docs: list[dict], dense_vecs: dict[str, list[float]], unit_labels: dict[str, str]
) -> tuple:
    n_docs = len(docs)
    if n_docs == 0:
        return [], [], [], []

    # 1. TF-IDF matrix (N_docs x V)
    tfidf_dicts, vocab = build_tfidf_dicts(docs)
    if vocab:
        vocab_idx = {t: idx for idx, t in enumerate(vocab)}
        t_mat = np.zeros((n_docs, len(vocab)), dtype=np.float32)
        for i, d_tf in enumerate(tfidf_dicts):
            for term, val in d_tf.items():
                t_mat[i, vocab_idx[term]] = val
        tfidf_sim = np.clip(t_mat @ t_mat.T, 0.0, 1.0)
    else:
        tfidf_sim = np.zeros((n_docs, n_docs), dtype=np.float32)

    # 2. Concept-tag Jaccard matrix (N_docs x K)
    all_tags = sorted({c for d in docs for c in d["concepts"]})
    if all_tags:
        tag_idx = {c: idx for idx, c in enumerate(all_tags)}
        c_mat = np.zeros((n_docs, len(all_tags)), dtype=np.float32)
        for i, d in enumerate(docs):
            for c in d["concepts"]:
                c_mat[i, tag_idx[c]] = 1.0
        inter = c_mat @ c_mat.T
        deg = c_mat.sum(axis=1, keepdims=True)
        union = deg + deg.T - inter
        tag_sim = np.where(union > 0.0, inter / np.maximum(union, 1.0), 0.0).astype(np.float32)
    else:
        tag_sim = np.zeros((n_docs, n_docs), dtype=np.float32)

    # 3. Segment/Unit dense matrix (M x 768) -> max-pooled across each doc's segments
    valid_vecs = []
    valid_unit_labels = []
    doc_unit_indices: dict[int, list[int]] = defaultdict(list)

    for d_idx, d in enumerate(docs):
        for uid in d["unit_ids"]:
            vec = dense_vecs.get(uid)
            if vec and len(vec) == EMBED_DIMS:
                u_pos = len(valid_vecs)
                valid_vecs.append(vec)
                valid_unit_labels.append(unit_labels.get(uid, ""))
                doc_unit_indices[d_idx].append(u_pos)

    gem_mat = np.full((n_docs, n_docs), -1.0, dtype=np.float32)
    best_u_idx = np.full((n_docs, n_docs), -1, dtype=np.int32)
    modes = ["tfidf"] * n_docs

    m_units = len(valid_vecs)
    if m_units > 0:
        u_mat = np.array(valid_vecs, dtype=np.float32)
        norms = np.linalg.norm(u_mat, axis=1, keepdims=True)
        norms = np.where(norms > 1e-8, norms, 1.0)
        u_mat /= norms
        unit_sim = np.clip(u_mat @ u_mat.T, 0.0, 1.0)

        doc_unit_sim = np.full((n_docs, m_units), -1.0, dtype=np.float32)
        for d_idx, u_rows in doc_unit_indices.items():
            doc_unit_sim[d_idx] = unit_sim[u_rows].max(axis=0)
            modes[d_idx] = "gemini2+hybrid"

        row_ar = np.arange(n_docs)
        for d_idx, u_cols in doc_unit_indices.items():
            sub = doc_unit_sim[:, u_cols]
            best_local = np.argmax(sub, axis=1)
            gem_mat[:, d_idx] = sub[row_ar, best_local]
            best_u_idx[:, d_idx] = np.array(u_cols, dtype=np.int32)[best_local]

    has_both = gem_mat >= 0.0
    score_mat = np.where(
        has_both,
        np.clip(0.80 * gem_mat + 0.12 * tfidf_sim + 0.08 * tag_sim, 0.0, 1.0),
        np.clip(0.85 * tfidf_sim + 0.15 * tag_sim, 0.0, 1.0),
    )
    return score_mat, has_both, best_u_idx, valid_unit_labels


def compute_similarity_pure(
    docs: list[dict], dense_vecs: dict[str, list[float]], unit_labels: dict[str, str]
) -> tuple:
    n_docs = len(docs)
    tfidf_dicts, _ = build_tfidf_dicts(docs)

    def cos_sp(a: dict, b: dict) -> float:
        if not a or not b:
            return 0.0
        if len(a) > len(b):
            a, b = b, a
        return sum(val * b.get(k, 0.0) for k, val in a.items())

    score_mat = [[0.0] * n_docs for _ in range(n_docs)]
    has_both = [[False] * n_docs for _ in range(n_docs)]
    best_u_idx = [[-1] * n_docs for _ in range(n_docs)]
    flat_labels = []
    uid_to_flat = {}
    for d in docs:
        for uid in d["unit_ids"]:
            if uid in dense_vecs and uid not in uid_to_flat:
                uid_to_flat[uid] = len(flat_labels)
                flat_labels.append(unit_labels.get(uid, ""))

    for i in range(n_docs):
        sa = set(docs[i]["concepts"])
        for j in range(i, n_docs):
            if i == j:
                score_mat[i][j] = 1.0
                continue
            tf_sim = cos_sp(tfidf_dicts[i], tfidf_dicts[j])
            sb = set(docs[j]["concepts"])
            tag_sim = (len(sa & sb) / len(sa | sb)) if (sa and sb) else 0.0

            best_g = -1.0
            best_j_uid = ""
            best_i_uid = ""
            for u1 in docs[i]["unit_ids"]:
                v1 = dense_vecs.get(u1)
                if not v1:
                    continue
                for u2 in docs[j]["unit_ids"]:
                    v2 = dense_vecs.get(u2)
                    if not v2:
                        continue
                    sim = cosine_dense_py(v1, v2)
                    if sim > best_g:
                        best_g = sim
                        best_j_uid = u2
                        best_i_uid = u1

            if best_g >= 0.0:
                sc = min(1.0, 0.80 * best_g + 0.12 * tf_sim + 0.08 * tag_sim)
                has_both[i][j] = has_both[j][i] = True
                best_u_idx[i][j] = uid_to_flat.get(best_j_uid, -1)
                best_u_idx[j][i] = uid_to_flat.get(best_i_uid, -1)
            else:
                sc = min(1.0, 0.85 * tf_sim + 0.15 * tag_sim)
            score_mat[i][j] = score_mat[j][i] = sc

    return score_mat, has_both, best_u_idx, flat_labels


def cluster_documents(docs: list[dict], score_mat, mostly_dense: bool) -> list[dict]:
    order = sorted(
        range(len(docs)),
        key=lambda idx: (docs[idx]["doc_type"] != "chat", docs[idx]["date"], docs[idx]["doc_id"]),
        reverse=True,
    )
    clusters = []
    max_cluster_size = 12
    sim_threshold = 0.70 if mostly_dense else 0.24

    for idx in order:
        best_cl = -1
        best_sim = 0.0
        for cl_i, cl in enumerate(clusters):
            if len(cl["members"]) >= max_cluster_size:
                continue
            sample = cl["members"][:3]
            sim = sum(float(score_mat[idx][m_idx]) for m_idx in sample) / len(sample)
            if sim >= sim_threshold and sim > best_sim:
                best_sim = sim
                best_cl = cl_i

        if best_cl >= 0:
            clusters[best_cl]["members"].append(idx)
        else:
            clusters.append({"members": [idx]})

    final_clusters = []
    singletons = []
    for cl in clusters:
        if len(cl["members"]) >= 2:
            final_clusters.append([docs[i] for i in cl["members"]])
        else:
            singletons.extend([docs[i] for i in cl["members"]])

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
