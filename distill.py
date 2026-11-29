#!/usr/bin/env python3
"""
Incremental Chat Distillation Layer for ai-kb (stdlib only).
Cascades Free-Tier Gemini models:
  gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-3.5-flash-lite -> offline Python extractor.
"""

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CHATS_DIR = Path("chats")
DISTILLED_DIR = Path("distilled")
ALLOWED_EXTS = {".md", ".txt"}

API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
DEFAULT_MODEL_CHAIN = "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite"
MODEL_CHAIN = [
    m.strip()
    for m in os.environ.get("GEMINI_MODELS", DEFAULT_MODEL_CHAIN).split(",")
    if m.strip()
]

MAX_PER_RUN = int(os.environ.get("MAX_DISTILL_PER_RUN", "15"))
SLEEP_SEC = float(os.environ.get("DISTILL_SLEEP_SEC", "4.0"))
COMPACT_THRESHOLD_BYTES = 2_500
CHUNK_CHAR_LIMIT = 150_000
MAX_CHUNKS_PER_CHAT = 4

SYSTEM_PROMPT = (
    "You are distilling a raw AI study/coding chat into a dense, ultra-clean reference cheat sheet "
    "(300-600 words max, concise Markdown). Preserve:\n"
    "1. ## TL;DR (1-2 crisp sentences)\n"
    "2. ## Key Concepts, Rules & Formulas (exact numbers, thresholds, edge cases)\n"
    "3. ## Final Working Code / Config / Decisions ONLY (drop dead intermediate drafts, greetings, and repetition)\n"
    "4. ## Gotchas & Pitfalls\n"
    "Output ONLY the clean Markdown body (no outer ```markdown fences)."
)

EXHAUSTED_MODELS: set[str] = set()


def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def parse_existing_meta(distilled_path: Path) -> dict[str, str]:
    if not distilled_path.exists():
        return {}
    head = distilled_path.read_text(encoding="utf-8", errors="ignore")[:1000]
    meta = {}
    for key in ("source-sha256", "distill-mode", "distill-model"):
        m = re.search(rf"<!--\s*{re.escape(key)}:\s*([^\s>]+)\s*-->", head)
        if m:
            meta[key] = m.group(1).strip()
    return meta


def call_gemini_model(model: str, prompt_text: str) -> tuple[str | None, str]:
    """
    Calls Gemini generateContent REST API using pure stdlib.
    Returns (text_or_None, status_reason).
    """
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(API_KEY)}"
    )
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": prompt_text}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 4096,
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                candidates = data.get("candidates") or []
                if not candidates:
                    return None, "empty_candidates"
                parts = (candidates[0].get("content") or {}).get("parts") or []
                out_parts = [
                    p.get("text", "")
                    for p in parts
                    if isinstance(p, dict) and not p.get("thought") and p.get("text")
                ]
                result = "\n".join(out_parts).strip()
                return (result, "ok") if result else (None, "empty_text")
        except urllib.error.HTTPError as exc:
            code = exc.code
            if code in (429, 403, 404, 400):
                return None, f"cooldown_{code}"
            if code in (500, 502, 503, 504) and attempt == 0:
                time.sleep(3.0)
                continue
            return None, f"http_{code}"
        except Exception as exc:
            if attempt == 0:
                time.sleep(2.0)
                continue
            return None, f"err_{type(exc).__name__}"

    return None, "failed"


def distill_with_cascade(title: str, rel_str: str, raw_body: str) -> tuple[str | None, str | None]:
    if not API_KEY or not MODEL_CHAIN:
        return None, None

    # Split massive chats (>150K chars) into chunks and synthesize cleanly
    if len(raw_body) > CHUNK_CHAR_LIMIT:
        step = CHUNK_CHAR_LIMIT
        chunks = [raw_body[i : i + step] for i in range(0, len(raw_body), step)][:MAX_CHUNKS_PER_CHAT]
        chunk_notes: list[str] = []
        used_model = None
        for idx, ch in enumerate(chunks, start=1):
            prompt = f"File: {rel_str} (Part {idx}/{len(chunks)})\nTitle: {title}\n\n{ch}"
            note, model = try_cascade_once(prompt)
            if not note:
                return None, None
            used_model = model
            chunk_notes.append(f"### Segment {idx}\n{note}")
            time.sleep(SLEEP_SEC)

        if len(chunk_notes) == 1:
            return chunk_notes[0], used_model

        merge_prompt = (
            f"Merge these {len(chunk_notes)} distilled segments of '{title}' ({rel_str}) "
            f"into one cohesive 400-700 word cheat sheet, removing duplicate intermediate drafts:\n\n"
            + "\n\n".join(chunk_notes)
        )
        merged, final_model = try_cascade_once(merge_prompt)
        return (merged or "\n\n".join(chunk_notes)), (final_model or used_model)

    prompt = f"File: {rel_str}\nTitle: {title}\n\n{raw_body}"
    return try_cascade_once(prompt)


def try_cascade_once(prompt_text: str) -> tuple[str | None, str | None]:
    for model in MODEL_CHAIN:
        if model in EXHAUSTED_MODELS:
            continue
        text, reason = call_gemini_model(model, prompt_text)
        if text:
            return text, model
        if reason.startswith("cooldown_"):
            print(f"Model '{model}' unavailable/rate-limited ({reason}); cooling down for this run.")
            EXHAUSTED_MODELS.add(model)
        else:
            print(f"Model '{model}' error ({reason}); cascading to next model.")
    return None, None


def extractive_fallback(title: str, raw_body: str) -> str:
    """Zero-API deterministic fallback: keeps User prompts, headings, key bullets, and final code blocks."""
    prompts = re.findall(
        r"^##\s+User\s*\n+(.*?)(?=\n+---|\n+##\s+Model|\Z)",
        raw_body,
        flags=re.MULTILINE | re.DOTALL,
    )
    prompt_lines = []
    for p in prompts[:6]:
        one = " ".join(p.split())
        if one:
            prompt_lines.append(f"- {one[:180]}{'...' if len(one) > 180 else ''}")

    headings = []
    for ln in raw_body.splitlines():
        m = re.match(r"^#{2,3}\s+(.+)$", ln.strip())
        if m:
            h = m.group(1).strip()
            if h.lower() not in ("user", "model") and h not in headings:
                headings.append(h)

    code_blocks = re.findall(r"```[a-zA-Z0-9_-]*\n[\s\S]*?```", raw_body)
    final_code = code_blocks[-1] if code_blocks else ""
    if utf8_len(final_code) > 2_200:
        final_code = final_code[:2_000] + "\n... (truncated; see raw source)\n```"

    sections = ["## TL;DR (Extractive Fallback)", f"Key points & questions extracted from **{title}**."]
    if prompt_lines:
        sections.append("\n## Questions Covered\n" + "\n".join(prompt_lines))
    if headings:
        sections.append("\n## Key Topics\n" + "\n".join(f"- {h}" for h in headings[:12]))
    if final_code:
        sections.append("\n## Latest Code / Snippet\n" + final_code)
    return "\n".join(sections).strip()


def extract_title_and_updated(path: Path, text: str) -> tuple[str, str]:
    title = path.stem
    m_h1 = re.search(r"^#\s+(.+)$", text, flags=re.MULTILINE)
    if m_h1:
        title = m_h1.group(1).strip()
    updated = ""
    m_upd = re.search(r"\*\*Updated:\*\*\s*(\d{4}-\d{2}-\d{2})", text)
    if m_upd:
        updated = m_upd.group(1)
    return title, updated


def main() -> None:
    if not CHATS_DIR.exists():
        print("No chats/ directory found; skipping distillation.")
        return

    DISTILLED_DIR.mkdir(parents=True, exist_ok=True)
    source_files = sorted(
        p for p in CHATS_DIR.rglob("*")
        if p.is_file() and p.suffix.lower() in ALLOWED_EXTS
    )

    # Remove stale distilled files whose raw chat was deleted or moved
    expected_rel = {p.relative_to(CHATS_DIR) for p in source_files}
    for existing in list(DISTILLED_DIR.rglob("*")):
        if existing.is_file():
            rel = existing.relative_to(DISTILLED_DIR)
            if rel not in expected_rel:
                existing.unlink()
    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    processed_llm = 0
    processed_fallback = 0
    skipped = 0
    api_calls_made = 0

    for src_path in source_files:
        rel_sub = src_path.relative_to(CHATS_DIR)
        out_path = DISTILLED_DIR / rel_sub
        raw_text = src_path.read_text(encoding="utf-8", errors="ignore")
        src_hash = sha256_text(raw_text)
        prev_meta = parse_existing_meta(out_path)

        prev_hash = prev_meta.get("source-sha256")
        prev_mode = prev_meta.get("distill-mode")

        # Skip if source unchanged AND already LLM-distilled (or compact, or no API key to upgrade extractive)
        if prev_hash == src_hash:
            if prev_mode in ("llm", "compact") or not API_KEY or len(EXHAUSTED_MODELS) >= len(MODEL_CHAIN):
                skipped += 1
                continue

        if (processed_llm + processed_fallback) >= MAX_PER_RUN:
            print(f"Reached MAX_DISTILL_PER_RUN={MAX_PER_RUN}; remaining chats will distill on next run.")
            break

        title, updated = extract_title_and_updated(src_path, raw_text)
        rel_posix = src_path.as_posix()
        out_path.parent.mkdir(parents=True, exist_ok=True)

        if utf8_len(raw_text) <= COMPACT_THRESHOLD_BYTES:
            body_out = raw_text.strip()
            mode = "compact"
            model_used = "none"
        else:
            llm_body, model_used = distill_with_cascade(title, rel_posix, raw_text)
            if llm_body:
                body_out = llm_body
                mode = "llm"
                processed_llm += 1
                api_calls_made += 1
                time.sleep(SLEEP_SEC)
            else:
                # If source hash unchanged and already extractive, keep existing file without rewriting
                if prev_hash == src_hash and prev_mode == "extractive":
                    skipped += 1
                    continue
                body_out = extractive_fallback(title, raw_text)
                mode = "extractive"
                model_used = "python-fallback"
                processed_fallback += 1

        meta_line = f"> **Source:** `{rel_posix}`" + (f" | **Updated:** {updated}" if updated else "") + f" | **Engine:** `{model_used}`"
        final_md = (
            f"<!-- source-path: {rel_posix} -->\n"
            f"<!-- source-sha256: {src_hash} -->\n"
            f"<!-- distill-mode: {mode} -->\n"
            f"<!-- distill-model: {model_used} -->\n\n"
            f"# {title} (Distilled)\n\n"
            f"{meta_line}\n\n"
            f"---\n\n"
            f"{body_out}\n"
        )
        out_path.write_text(final_md, encoding="utf-8")

    print(
        f"Distill complete: {processed_llm} LLM, {processed_fallback} extractive/fallback, "
        f"{skipped} skipped (unchanged)."
    )


if __name__ == "__main__":
    main()
