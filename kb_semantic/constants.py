"""Shared constants and small pure text helpers for semantic.py and kb_semantic."""

from __future__ import annotations

import hashlib
import os
import re
import urllib.parse


def sanitize_slug(name: str, default: str = "miscellaneous") -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or default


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
    "kb": "general-awareness",
    "miscellaneous": "miscellaneous",
    "misc": "miscellaneous",
    "study-chats": "miscellaneous",
    "general": "miscellaneous",
}


def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)


REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = (
    f"https://raw.githubusercontent.com/"
    f"{urllib.parse.quote(REPO, safe='/')}/{urllib.parse.quote(BRANCH, safe='/')}"
)
DEFAULT_EXAM = sanitize_slug(os.environ.get("KB_DEFAULT_EXAM", "sbi-po"), default="sbi-po")

EXCLUDED_SUBJECTS = {
    canonical_subject(s)
    for s in os.environ.get("SEMANTIC_EXCLUDE_SUBJECTS", "miscellaneous").split(",")
    if re.search(r"[a-zA-Z0-9]", s)
}

EMBED_MODEL = "gemini-embedding-2"
EMBED_DIMS = 768  # MRL full stored dim; build-kb.py slices [:256] + int8 for 4G browser shards
MRL_DIM_256 = 256
MUVERA_SEED = 0x9E3779B9
MUVERA_REPS = 8
MUVERA_KSIM = 4
MUVERA_PROJ = 8
MUVERA_FDE_DIM = MUVERA_REPS * (1 << MUVERA_KSIM) * MUVERA_PROJ  # 1024

EMBED_BATCH_SIZE = 15
EMBED_SLEEP_SEC = float(os.environ.get("EMBED_SLEEP_SEC", "12.0"))
EMBED_RPM_LIMIT = max(1, int(os.environ.get("EMBED_RPM_LIMIT", "90")))
EMBED_TPM_LIMIT = max(1000, int(os.environ.get("EMBED_TPM_LIMIT", "27000")))
MAX_EMBED_BATCHES = int(os.environ.get("EMBED_MAX_BATCHES", "40"))
MAX_EMBED_TEXT_CHARS = 2200
MAX_KB_CHAPTER_VECTORS = int(os.environ.get("MAX_KB_CHAPTER_VECTORS", "600"))
MAX_KB_PER_CHAPTER_VECTORS = int(os.environ.get("MAX_KB_PER_CHAPTER_VECTORS", "48"))
COMPENDIUM_MIN_CHARS = 40_000
STRUCTURED_COMPENDIUM_MIN_CHARS = 12_000
MAX_SYNTHESIS_CHARS = 24_000
DUPLICATE_THRESHOLD = 0.90


BM25F_SYNONYMS = {
    "rbi": ("reserve", "bank", "monetary", "mpc"),
    "di": ("data", "interpretation", "chart", "table", "graph"),
    "si": ("simple", "interest"),
    "ci": ("compound", "interest"),
    "tsd": ("time", "speed", "distance", "train", "boat"),
    "nbfc": ("non", "banking", "co-lending", "finance"),
    "rc": ("reading", "comprehension", "passage"),
    "ga": ("general", "awareness", "banking", "current"),
    "ge": ("group", "exercise", "discussion"),
    "pct": ("percentage", "percent"),
    "percent": ("percentage", "pct"),
    "p&l": ("profit", "loss", "discount", "markup"),
    "pnl": ("profit", "loss", "discount", "markup"),
    "slr": ("statutory", "liquidity", "ratio"),
    "crr": ("cash", "reserve", "ratio"),
    "msf": ("marginal", "standing", "facility"),
    "sdf": ("standing", "deposit", "facility"),
    "mpc": ("monetary", "policy", "committee"),
    "psl": ("priority", "sector", "lending"),
    "crar": ("capital", "adequacy", "risk"),
    "lrs": ("liberalised", "remittance", "scheme"),
    "cbdc": ("digital", "rupee", "wholesale", "retail"),
}

STOPWORDS = {
    "this", "that", "with", "from", "have", "what", "when", "where", "which",
    "your", "will", "into", "about", "there", "these", "those", "their", "then",
    "than", "some", "such", "also", "only", "more", "most", "very", "just",
    "like", "been", "were", "they", "them", "here", "each", "file", "part",
    "chat", "distilled", "summary", "takeaways", "model", "user", "using",
    # Common 2-char English/Markdown noise (domain codes like si/ci/di/rc/po/ga/gk preserved)
    "am", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is",
    "it", "me", "my", "no", "of", "ok", "on", "or", "so", "to", "up", "us",
    "vs", "we",
    # Common 3-char English stopwords (domain codes like rbi/gdp/emi/lcm/hcf preserved)
    "all", "and", "any", "are", "but", "can", "did", "for", "had", "has",
    "her", "his", "how", "its", "not", "our", "out", "she", "the", "was",
    "who", "why", "you",
}

KNOWN_STUDY_SUBJECTS = {"maths", "reasoning", "english", "general-awareness"}
SUBJECT_PREFIX_ALIASES = sorted(
    [(alias, canon) for alias, canon in SUBJECT_ALIASES.items()],
    key=lambda kv: len(kv[0]),
    reverse=True,
)



def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")
