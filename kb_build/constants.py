import os
import re
from datetime import datetime, timezone

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = int(os.environ.get("KB_MAX_PART_BYTES", "30000"))
MAX_INDEX_BYTES = int(os.environ.get("KB_MAX_INDEX_BYTES", "28000"))
MAX_SEMANTIC_PACK_BYTES = int(os.environ.get("KB_MAX_SEMANTIC_BYTES", "28000"))
MAX_SIDX_BYTES = int(os.environ.get("KB_MAX_SIDX_BYTES", "27500"))
MAX_URLS_PER_PROMPT = 20
MEGA_SESSION_RAW_PARTS = 4
MAX_RECENT_FILE_BYTES = 20_000
MAX_RECENT_TOTAL_BYTES = 29_000
MAX_RECENT_DIGEST_BYTES = 22_000
RECENT_DAYS = 14

# MUVERA & MRL-256 int8 parameters (deterministic PRNG seed shared with index.html JS)
# 8 reps * 16 buckets (2^4) * 8 CountSketch dims = 1024-dim int8 FDE (4x lower sketch variance)
MRL_DIM = 256
MUVERA_SEED = 0x9E3779B9
MUVERA_REPS = 8
MUVERA_KSIM = 4       # 16 SimHash buckets per rep
MUVERA_PROJ = 8       # 8 * 16 * 8 = 1024-dim int8 FDE
MUVERA_FDE_DIM = MUVERA_REPS * (1 << MUVERA_KSIM) * MUVERA_PROJ
MUVERA_SPARSE_K = 192  # Single-Stage Sparse Coding Top-K active FDE coordinates
FDE_SPARSE_ENCODING = "sparse_topk_i8_v1"
FDE_SUCCINCT_ENCODING = "sparse_ef_i8_v2"
FDE_ROUTER_SLAB_FORMAT = "fder_ef_i8_v2"
FDE_ROUTER_MAGIC = b"FDER02\x00\x00"
FDE_BIN_VER_EF2 = 0x20
BIT_COUNT_TABLE = [bin(i).count("1") for i in range(1 << MUVERA_KSIM)]

# RaBitQ-SSD (arXiv:2610.02652) deterministic orthogonal FWHT + Rademacher sign-flip rotation
RABITQ_ROT_SEED = 0x517CC1B7
RABITQ_ROT_METHOD = "fwht_rademacher"
_RABITQ_SIGN_CACHE: dict[tuple[int, int], list[float]] = {}

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
B2_BASE_URL = os.environ.get("KB_B2_BASE_URL", "").strip().rstrip("/")
OFFLOAD_PACK_BYTES = int(os.environ.get("KB_OFFLOAD_PACK_BYTES", str(150 * 1024)))
OFFLOAD_DOC_BYTES = int(os.environ.get("KB_OFFLOAD_DOC_BYTES", str(500 * 1024)))
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"
TODAY = datetime.now(timezone.utc).date()

EXCLUDED_HOT_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("KB_EXCLUDE_HOT_SUBJECTS", "miscellaneous").split(",")
    if s.strip()
}

FENCE = "`" * 3
SEMANTIC_HEADER_START = "<!-- SEMANTIC_LINKS_START -->"
SEMANTIC_HEADER_END = "<!-- SEMANTIC_LINKS_END -->"

CORE_SUBJECTS = [
    ("distilled", "Distilled"),
    ("maths", "Maths"),
    ("reasoning", "Reasoning"),
    ("english", "English"),
    ("general-awareness", "General Awareness"),
    ("miscellaneous", "Miscellaneous"),
]
SUBJECT_RANK = {slug: f"{idx:02d}" for idx, (slug, _) in enumerate(CORE_SUBJECTS)}
SUBJECT_ALIASES = {
    "distilled": ("distilled", "Distilled"),
    "maths": ("maths", "Maths"),
    "math": ("maths", "Maths"),
    "quant": ("maths", "Maths"),
    "quantitative-aptitude": ("maths", "Maths"),
    "reasoning": ("reasoning", "Reasoning"),
    "logical-reasoning": ("reasoning", "Reasoning"),
    "english": ("english", "English"),
    "general-awareness": ("general-awareness", "General Awareness"),
    "ga": ("general-awareness", "General Awareness"),
    "banking-ga": ("general-awareness", "General Awareness"),
    "gk": ("general-awareness", "General Awareness"),
    "books": ("general-awareness", "General Awareness"),
    "kb": ("general-awareness", "General Awareness"),
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

SIDX_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "what", "when",
    "where", "which", "your", "will", "into", "about", "there", "these", "those",
    "their", "then", "than", "some", "such", "also", "only", "more", "most",
    "very", "just", "like", "been", "were", "they", "them", "here", "each",
    "file", "part", "chat", "model", "user", "using", "based", "given", "below",
    "above", "following", "among", "none", "both", "neither", "either",
    "answer", "question", "questions", "option", "options", "correct", "incorrect",
    "statement", "statements", "exam", "shift", "mains", "prelims", "page",
    "http", "https", "raw", "github", "githubusercontent", "com", "main", "bundles",
    "packs", "chats", "distilled", "updated", "created", "summary", "takeaways",
    "other", "system", "instructions", "attachment", "prompt", "untitled",
}
SIDX_SHORT_WHITELIST = {"di", "ga", "gk", "si", "ci", "rc", "po", "ai", "kb", "ge"}

