import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

CHATS_DIR = Path("chats")
KB_DIR = Path("kb")
DISTILLED_DIR = Path("distilled")
DISTILLED_KB_DIR = DISTILLED_DIR / "kb"
CORE_DIR = Path("core")
TOPIC_MASTERY_DIR = CORE_DIR / "topic-mastery"
TRACKER_DIR = Path("tracker")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
STATE_PATH = TRACKER_DIR / "precache_state.json"
DAILY_BRIEF_PATH = CORE_DIR / "Daily Practice Brief.md"
DAILY_DECK_PATH = CORE_DIR / "Daily Rapid-Fire Deck.json"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
DEFAULT_EXAM = re.sub(r"[^a-z0-9_-]+", "-", os.environ.get("KB_DEFAULT_EXAM", "sbi-po").lower()).strip("-") or "sbi-po"

# AA v5.0.2 optimized specs:
# - HIGH (51 Index, <10% hallucination) for deep Topic Mastery synthesis & Daily Brief
# - MEDIUM (32.8% #1 GDP.pdf, 4.5x faster than 3.8-flash:HIGH) for KB chapter pattern extraction
SYNTH_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "HIGH"),
    ("gemini-3.8-flash", "MEDIUM"),
    ("gemini-3.6-flash", "HIGH"),
]
PATTERN_SPECS_DEFAULT = [
    ("gemini-4-hydrogen", "MEDIUM"),
    ("gemini-3.8-flash", "MEDIUM"),
    ("gemini-3.6-flash", "MEDIUM"),
]

MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
}

EXCLUDED_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("PRECACHE_EXCLUDE_SUBJECTS", "miscellaneous,misc,study-chats,general").split(",")
    if s.strip()
}

SUBJECT_ALIASES = {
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

PRECACHE_SLEEP_SEC = float(os.environ.get("PRECACHE_SLEEP_SEC", "18.0"))
PRECACHE_TOPIC_MAX_CALLS = int(os.environ.get("PRECACHE_TOPIC_MAX_CALLS", "3"))
PRECACHE_KB_CHAPTERS_PER_RUN = int(os.environ.get("PRECACHE_KB_CHAPTERS_PER_RUN", "4"))
PRIMARY_SAFE_RPD_CEILING = int(os.environ.get("PRECACHE_PRIMARY_CEILING", "16"))
FOLD_DELTA_SEGMENTS = int(os.environ.get("PRECACHE_FOLD_DELTA_SEGS", "2"))
COMPENDIUM_MIN_CHARS = 40_000
MAX_TOPIC_MD_CHARS = 22_000
MAX_PATTERN_MD_CHARS = 20_000
MAX_DAILY_BRIEF_CHARS = 20_000
MAX_CHAPTER_INPUT_CHARS = 160_000  # ~40K tokens: safely below Hydrogen 200K+ stop-boundary threshold


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception:
            pass
    return datetime.now(timezone(timedelta(hours=-8))).date().isoformat()


def ist_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat()
        except Exception:
            pass
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date().isoformat()


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default


def load_all_journal_chats() -> dict[str, dict]:
    """Load chats from sharded tracker/journal/*.json, with legacy tracker/journal.json fallback."""
    chats: dict[str, dict] = {}
    if JOURNAL_SHARDS_DIR.exists():
        for p in sorted(JOURNAL_SHARDS_DIR.glob("*.json")):
            if p.name == "manifest.json":
                continue
            data = load_json_safe(p, {})
            for rel, rec in (data.get("chats") or {}).items():
                if isinstance(rec, dict):
                    chats[rel] = rec
    if not chats and LEGACY_JOURNAL_PATH.exists():
        leg = load_json_safe(LEGACY_JOURNAL_PATH, {})
        for rel, rec in (leg.get("chats") or {}).items():
            if isinstance(rec, dict):
                chats[rel] = rec
    return chats


def load_quota_state() -> dict:
    p_day = pacific_today_str()
    data = load_json_safe(QUOTA_PATH, {})
    if isinstance(data, dict) and data.get("pacific_date") == p_day:
        data.setdefault("counts", {})
        data.setdefault("exhausted", {})
        return data
    return {"pacific_date": p_day, "counts": {}, "exhausted": {}}


def save_quota_state(qstate: dict) -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    qstate["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    QUOTA_PATH.write_text(json.dumps(qstate, indent=2, ensure_ascii=False), encoding="utf-8")


def record_quota_hit(qstate: dict, model: str, exhausted: bool = False) -> None:
    counts = qstate.setdefault("counts", {})
    counts[model] = int(counts.get(model, 0)) + 1
    if exhausted:
        qstate.setdefault("exhausted", {})[model] = True


def parse_model_specs(env_name: str, defaults: list[tuple[str, str]]) -> list[tuple[str, str]]:
    raw = os.environ.get(env_name, "").strip()
    if not raw:
        return list(defaults)
    out: list[tuple[str, str]] = []
    for tok in raw.split(","):
        tok = tok.strip()
        if not tok:
            continue
        if ":" in tok:
            m, lvl = tok.split(":", 1)
            m, lvl = m.strip(), lvl.strip().upper()
        else:
            m = tok
            lvl = dict(defaults).get(m, "MEDIUM")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = "LOW" if lvl == "MINIMAL" and "LOW" in allowed else "MEDIUM"
        out.append((m, lvl))
    return out or list(defaults)


def sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def read_text_safe(p: Path, limit: int = 0) -> str:
    if not p.exists():
        return ""
    txt = p.read_text(encoding="utf-8", errors="ignore")
    return txt[:limit] if limit > 0 else txt


def sanitize_slug(name: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", str(name or "")).strip("-").lower() or "general"


def short_slug(name: str, max_len: int = 36) -> str:
    s = sanitize_slug(name)
    if len(s) <= max_len:
        return s
    return f"{s[: max(8, max_len - 5)].rstrip('-')}-{sha1_text(s)[:4]}"


def clean_display_title(raw_title: str) -> str:
    cleaned = re.sub(r"\[(kb|core)\]", "", str(raw_title or ""), flags=re.IGNORECASE)
    return " ".join(cleaned.split()).strip() or str(raw_title or "Untitled")


def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize()
        for w in s.split()
    ) or "General"


def canonical_subject(raw: str) -> str:
    s = sanitize_slug(raw)
    return SUBJECT_ALIASES.get(s, s)


def extract_topic_stem(path: Path, clean_title: str, base_root: str = "chats") -> tuple[str, str]:
    parts = path.parts
    if len(parts) >= 6 and parts[0] == base_root and sanitize_slug(parts[1]) == "exams":
        raw_sub = " ".join(parts[4:-1])
        return short_slug(raw_sub, 36), prettify_label(raw_sub)
    if len(parts) > 3 and parts[0] == base_root and sanitize_slug(parts[1]) != "exams":
        raw_sub = " ".join(parts[2:-1])
        return short_slug(raw_sub, 36), prettify_label(raw_sub)

    t = clean_display_title(clean_title)
    t = re.sub(r"\s*\(\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)?\s*#?\d+(?:\s*(?:of|/)\s*\d+)?\s*\)$", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s*[-—–:]?\s*(?:Part|Pt|Session|Sess|Day|Class|Lec|Lecture|Vol|Set)\s*#?\s*\d+(?:\s*(?:of|/)\s*\d+)?$", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s*(?:#\d+|[-–—]\s*\d{1,2})$", "", t)
    t = re.sub(r"\s+([1-9]|1\d|20)$", "", t)
    t = " ".join(t.split()).strip(" -_:.") or clean_title
    return short_slug(t, 36), t


def rec_content_sig(rec: dict) -> str:
    """Signature capturing BOTH raw file sha1 AND distill.py cognitive quality upgrades."""
    payload = {
        "sha1": rec.get("sha1", ""),
        "model": rec.get("model", ""),
        "summary": (rec.get("summary") or "")[:160],
        "shifts": len(rec.get("thought_shifts") or []),
        "hooks": len(rec.get("problem_hooks") or []),
        "mistakes": len(rec.get("mistakes") or []),
        "segs": len(rec.get("segments") or []),
    }
    return sha1_text(json.dumps(payload, sort_keys=True))


def is_daily_quota_error(full_err_txt: str) -> bool:
    low = full_err_txt.lower()
    return any(tok in low for tok in ("perday", "generaterequestsperday", "free_tier_requests", "rpd", "daily"))


def call_gemini_text(
    prompt: str,
    system_instruction: str,
    model_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: list[float],
    timeout_sec: int = 180,
) -> tuple[str | None, str]:
    for model, thinking_lvl in model_specs:
        if model in disabled_models or quota_state.get("exhausted", {}).get(model):
            continue

        elapsed = time.time() - last_call_ts[0]
        if last_call_ts[0] > 0 and elapsed < PRECACHE_SLEEP_SEC:
            time.sleep(PRECACHE_SLEEP_SEC - elapsed)

        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        use_thinking = True
        for retry in range(2):
            gen_cfg: dict = {}
            if use_thinking and thinking_lvl:
                gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_lvl}

            payload: dict = {
                "systemInstruction": {"parts": [{"text": system_instruction}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            }
            if gen_cfg:
                payload["generationConfig"] = gen_cfg

            body = json.dumps(payload).encode("utf-8")
            req = urllib.request.Request(
                url, data=body, headers={"Content-Type": "application/json"}, method="POST"
            )
            try:
                last_call_ts[0] = time.time()
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    raw = json.loads(resp.read().decode("utf-8"))
                record_quota_hit(quota_state, model, exhausted=False)
                cands = raw.get("candidates") or []
                parts = (cands[0].get("content") or {}).get("parts") if cands else []
                txt = ""
                for p in (parts or []):
                    if p.get("text") and not p.get("thought"):
                        txt = p["text"].strip()
                        break
                if not txt and parts:
                    txt = (parts[0].get("text") or "").strip()
                if txt:
                    return txt, f"{model}:{thinking_lvl.lower()}" if use_thinking else model
                break
            except urllib.error.HTTPError as e:
                err_txt = e.read().decode("utf-8", errors="ignore")
                print(f"[WARN] precache {model} ({thinking_lvl}) HTTP {e.code}: {err_txt[:300]}")
                if e.code in (401, 403) or (e.code == 400 and "api key" in err_txt.lower()):
                    return None, ""
                if e.code == 404:
                    disabled_models.add(model)
                    break
                if e.code == 400 and use_thinking and "thinking" in err_txt.lower():
                    use_thinking = False
                    continue
                if e.code == 429:
                    if is_daily_quota_error(err_txt):
                        disabled_models.add(model)
                        record_quota_hit(quota_state, model, exhausted=True)
                        break
                    record_quota_hit(quota_state, model, exhausted=False)
                    if retry == 0:
                        time.sleep(20.0)
                        continue
                    disabled_models.add(model)
                    break
                if e.code in (400, 500, 503):
                    break
                return None, ""
            except Exception as e:
                print(f"[WARN] precache {model} failed: {e}")
                break

    return None, ""


# ===== JOB 1: 5-Layer Sequential Topic Mastery Folding (Frozen_Base + Active_Session) =====

def format_session_digest_for_fold(s_idx: int, rel: str, rec: dict) -> str:
    tag = f"S{s_idx}"
    segs = rec.get("segments") or []
    lines = [
        f"### [{tag}] {rec.get('title', rel)} (`{rel}`, Date: {rec.get('date', '')}, Segments: {len(segs)})",
        f"- Overview: {rec.get('summary', '')}",
    ]
    if rec.get("solved_subtypes"):
        lines.append(f"- Subtypes: {', '.join(rec['solved_subtypes'][:12])}")
    if rec.get("key_facts"):
        lines.append("- Key Shortcuts/Rules:")
        for kf in rec["key_facts"][:8]:
            lines.append(f"  - {kf}")

    for s in segs[-10:]:
        tr = s.get("turn_range", f"Seg {s.get('idx', 1)}")
        prov = f"[{tag}·{tr}]"
        hooks = s.get("problem_hooks") or []
        shifts = s.get("thought_shifts") or []
        if hooks:
            lines.append(f"- {prov} Problems: {' | '.join(hooks[:5])}")
        for ts in shifts[:3]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
                sub = f" ({ts.get('subtype', '')})" if ts.get("subtype") else ""
                lines.append(f"- {prov} Shift{sub}: {ts['habit']} -> {ts['trigger']}")

    if rec.get("mistakes"):
        lines.append("- Mistakes/Traps:")
        for m in rec["mistakes"][:8]:
            lines.append(f"  - [{tag}·{m.get('error', 'Trap')}] {m.get('topic', '')}: {m.get('action', '')}")
    if rec.get("active_recall"):
        lines.append("- Trap Checks:")
        for ar in rec["active_recall"][:4]:
            lines.append(f"  - Q: {ar.get('q', '')} | A: {ar.get('a', '')}")

    dist_path = Path(rec.get("distilled_path", ""))
    if dist_path.exists():
        lines.append("\n- Session L2 Digest:\n" + read_text_safe(dist_path, 4200))
    return "\n".join(lines)[:16_000]


def fold_topic_markdown(
    exam: str,
    subj: str,
    topic_label: str,
    prev_master_md: str,
    new_sessions_text: str,
    session_count: int,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: list[float],
) -> tuple[str | None, str]:
    sys_inst = (
        "You maintain a compact, high-signal Learner Cognitive Mastery Profile (L1) for an SBI PO / Banking aspirant.\n"
        "The user learns via Question + Thought-Process loops across 500K-token sessions.\n"
        "Preserve [S#·T#] provenance pointers beside critical rules & traps so exact derivations can be traced.\n"
        "Keep output concise (under ~2,400 words) so the file stays strictly under 20 KB."
    )

    prev_block = prev_master_md.strip()[:14_000] if prev_master_md else "(None — initial session of this topic.)"
    prompt = (
        f"Exam: {exam} | Subject: {subj} | Topic: {topic_label} | Cumulative Sessions Folded: {session_count}\n\n"
        "Produce ONE clean Markdown document with these exact sections:\n"
        f"# Topic Mastery Profile: {topic_label} ({exam} · {subj})\n"
        "## 1. Subtype Coverage Matrix (Crushed >=90% Clean vs Needs Speed Drill vs Pending Blind Spots)\n"
        "## 2. Your Thought-Process Habits vs. 5-Second Optimal Triggers (cite [S#·T#])\n"
        "## 3. Standardized Shortcuts, Formulas & Edge-Case Rules (cite [S#·T#])\n"
        "## 4. Active Trap & Mistake Ledger (Prioritize in Next Session)\n"
        "## 5. Session Handoff Bridge (Exact difficulty tier & next subtype to attempt)\n\n"
        f"=== FROZEN EARLIER MASTERY ===\n{prev_block}\n\n"
        f"=== NEW SESSION DATA TO FOLD ===\n{new_sessions_text[:18_000]}"
    )

    txt, used_model = call_gemini_text(
        prompt, sys_inst, synth_specs, api_key, quota_state, disabled_models, last_call_ts
    )
    if not txt:
        return None, ""
    if len(txt) > MAX_TOPIC_MD_CHARS - 450:
        txt = txt[: MAX_TOPIC_MD_CHARS - 450].rsplit("\n", 1)[0]
    return txt.strip(), used_model


def render_active_tail_delta(s_idx: int, rec: dict, new_segs: list[dict]) -> str:
    """0-RPD deterministic append for small mid-session deltas (< FOLD_DELTA_SEGMENTS)."""
    if not new_segs:
        return ""
    tag = f"S{s_idx}"
    lines = [
        "",
        f"## Live Active Session Tail (0-RPD Delta · {tag})",
    ]
    for s in new_segs[-4:]:
        tr = s.get("turn_range", f"Seg {s.get('idx', 1)}")
        hooks = s.get("problem_hooks") or []
        if hooks:
            lines.append(f"- **[{tag}·{tr}] Problems:** {' | '.join(hooks[:5])}")
        for ts in (s.get("thought_shifts") or [])[:3]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger"):
                lines.append(f"- **[{tag}·{tr}] Shift:** `{ts['habit'][:85]}` → **{ts['trigger'][:110]}**")
        for kf in (s.get("key_facts") or [])[:3]:
            lines.append(f"- **[{tag}·{tr}] Rule:** {kf[:150]}")
    return "\n".join(lines)


def write_topic_mastery_file(
    out_path: Path,
    exam: str,
    subj: str,
    t_slug: str,
    t_label: str,
    sess_list: list[tuple[str, dict]],
    body_md: str,
    tail_md: str,
    used_model: str,
) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    mastered_subs = []
    seen_ms = set()
    for _, rec in sess_list:
        for st in (rec.get("solved_subtypes") or []):
            if "(clean)" in st.lower() and st.lower() not in seen_ms:
                seen_ms.add(st.lower())
                mastered_subs.append(st)

    meta_obj = {
        "exam": exam,
        "subject": subj,
        "topic_slug": t_slug,
        "topic_label": t_label,
        "sessions": len(sess_list),
        "mastered_subtypes": mastered_subs[:12],
    }
    header_meta = (
        f"<!-- topic-mastery: {exam}/{subj}/{t_slug} | sessions: {len(sess_list)} | model: {used_model} -->\n"
        f"<!-- mastery-meta: {json.dumps(meta_obj, ensure_ascii=False)} -->\n\n"
    )
    footer_links = [
        "",
        "---",
        f"- **Sessions Consolidated:** {len(sess_list)} (`{', '.join(f'S{i}:{Path(r).stem}' for i, (r, _) in enumerate(sess_list, 1))}`)",
        f"- **Updated:** {ist_today_str()} | **Engine:** `{used_model}`",
    ]
    full_doc = header_meta + body_md.strip() + (("\n" + tail_md.strip()) if tail_md.strip() else "") + "\n" + "\n".join(footer_links) + "\n"
    if len(full_doc) > MAX_TOPIC_MD_CHARS:
        allowed_body = MAX_TOPIC_MD_CHARS - len(header_meta) - len("\n".join(footer_links)) - len(tail_md) - 40
        trimmed_body = body_md[: max(2000, allowed_body)].rsplit("\n", 1)[0]
        full_doc = header_meta + trimmed_body + (("\n" + tail_md.strip()) if tail_md.strip() else "") + "\n" + "\n".join(footer_links) + "\n"
    out_path.write_text(full_doc, encoding="utf-8")


def run_topic_mastery_folding(
    chats_map: dict[str, dict],
    state: dict,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: list[float],
) -> int:
    TOPIC_MASTERY_DIR.mkdir(parents=True, exist_ok=True)
    by_topic: dict[tuple[str, str, str], list[tuple[str, dict]]] = defaultdict(list)
    topic_labels: dict[tuple[str, str, str], str] = {}

    for rel, rec in chats_map.items():
        exam = sanitize_slug(rec.get("exam") or DEFAULT_EXAM)
        subj = canonical_subject(rec.get("subject", "miscellaneous"))
        if subj in EXCLUDED_SUBJECTS:
            continue
        if rec.get("topic_slug"):
            t_slug = short_slug(rec["topic_slug"], 36)
            t_label = rec.get("topic_label") or prettify_label(t_slug)
        else:
            t_slug, t_label = extract_topic_stem(Path(rel), rec.get("title", Path(rel).stem), "chats")
        by_topic[(exam, subj, t_slug)].append((rel, rec))
        topic_labels[(exam, subj, t_slug)] = t_label

    topics_state = state.setdefault("topics", {})
    active_keys = set()
    calls_made = 0

    for (exam, subj, t_slug), sess_list in sorted(by_topic.items()):
        sess_list.sort(key=lambda x: (x[1].get("date", ""), float(x[1].get("mtime", 0) or 0), x[0]))
        total_segs = sum(len(r.get("segments") or []) for _, r in sess_list)
        total_raw_hint = sum(len(r.get("summary", "")) for _, r in sess_list)

        if len(sess_list) < 2 and total_segs < 3 and total_raw_hint < 350:
            continue

        t_key = f"{exam}/{subj}/{t_slug}"
        active_keys.add(t_key)
        out_path = TOPIC_MASTERY_DIR / exam / subj / f"{t_slug}.md"
        t_rec = topics_state.setdefault(t_key, {})

        legacy_key = f"{subj}-{t_slug}"[:52].strip("-")
        if not t_rec and legacy_key in topics_state and isinstance(topics_state[legacy_key], dict):
            t_rec.update(topics_state[legacy_key])

        frozen_list = sess_list[:-1]
        active_rel, active_rec = sess_list[-1]
        active_segs = active_rec.get("segments") or []
        active_seg_count = len(active_segs)
        active_model = str(active_rec.get("model", "extractive"))
        active_csig = rec_content_sig(active_rec)

        frozen_sig = sha1_text(json.dumps([(r, rec_content_sig(rec)) for r, rec in frozen_list])) if frozen_list else ""
        active_sig = sha1_text(f"{frozen_sig}::{active_rel}::{active_csig}")

        if t_rec.get("output_sig") == active_sig and out_path.exists():
            continue

        # 1. Ensure Frozen_Base_{k-1} is up-to-date
        base_master_md = t_rec.get("base_master_md", "")
        frozen_changed = bool(frozen_list and t_rec.get("frozen_sig") != frozen_sig)

        if frozen_changed:
            prev_frozen_count = int(t_rec.get("frozen_count", 0))
            if (
                len(frozen_list) == 1
                and t_rec.get("folded_active_rel") == frozen_list[0][0]
                and t_rec.get("folded_active_csig") == rec_content_sig(frozen_list[0][1])
                and t_rec.get("last_llm_md")
            ):
                base_master_md = t_rec["last_llm_md"]
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = 1
            elif not api_key or calls_made >= PRECACHE_TOPIC_MAX_CALLS:
                continue
            elif (
                prev_frozen_count == len(frozen_list) - 1
                and base_master_md
                and len(frozen_list) >= 2
            ):
                newly_frozen_rel, newly_frozen_rec = frozen_list[-1]
                digest = format_session_digest_for_fold(len(frozen_list), newly_frozen_rel, newly_frozen_rec)
                folded, _ = fold_topic_markdown(
                    exam, subj, topic_labels[(exam, subj, t_slug)], base_master_md, digest, len(frozen_list),
                    synth_specs, api_key, quota_state, disabled_models, last_call_ts
                )
                calls_made += 1
                if not folded:
                    continue
                base_master_md = folded
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = len(frozen_list)
            else:
                cur_base = ""
                batch_buf = []
                batch_len = 0
                ok = True
                for f_idx, (f_rel, f_rec) in enumerate(frozen_list, 1):
                    dg = format_session_digest_for_fold(f_idx, f_rel, f_rec)
                    if batch_buf and batch_len + len(dg) > 16_000:
                        folded, _ = fold_topic_markdown(
                            exam, subj, topic_labels[(exam, subj, t_slug)], cur_base, "\n\n".join(batch_buf), f_idx - 1,
                            synth_specs, api_key, quota_state, disabled_models, last_call_ts
                        )
                        calls_made += 1
                        if not folded:
                            ok = False
                            break
                        cur_base = folded
                        batch_buf, batch_len = [], 0
                        if calls_made >= PRECACHE_TOPIC_MAX_CALLS:
                            ok = False
                            break
                    batch_buf.append(dg)
                    batch_len += len(dg)
                if ok and batch_buf:
                    folded, _ = fold_topic_markdown(
                        exam, subj, topic_labels[(exam, subj, t_slug)], cur_base, "\n\n".join(batch_buf), len(frozen_list),
                        synth_specs, api_key, quota_state, disabled_models, last_call_ts
                    )
                    calls_made += 1
                    if not folded:
                        ok = False
                    else:
                        cur_base = folded
                if not ok:
                    continue
                base_master_md = cur_base
                t_rec["base_master_md"] = base_master_md
                t_rec["frozen_sig"] = frozen_sig
                t_rec["frozen_count"] = len(frozen_list)

        # 2. Decide between full active LLM fold vs 0-RPD tail append
        prev_folded_rel = t_rec.get("folded_active_rel", "")
        prev_folded_segs = int(t_rec.get("folded_active_seg_count", 0))
        prev_folded_src_model = str(t_rec.get("folded_active_src_model", ""))
        prev_llm_md = t_rec.get("last_llm_md", "")
        delta_segs = active_seg_count - prev_folded_segs

        upgraded_from_extractive = ("extractive" in prev_folded_src_model) and ("extractive" not in active_model)
        need_llm_active = (
            not prev_llm_md
            or not out_path.exists()
            or frozen_changed
            or prev_folded_rel != active_rel
            or upgraded_from_extractive
            or delta_segs >= FOLD_DELTA_SEGMENTS
        )

        if not need_llm_active:
            # 0-RPD incremental update: cover newly added segments OR updated tail segment when delta_segs == 0
            if prev_folded_segs < active_seg_count:
                new_tail_segs = active_segs[prev_folded_segs:]
            else:
                new_tail_segs = active_segs[-1:]
            tail_md = render_active_tail_delta(len(sess_list), active_rec, new_tail_segs)
            write_topic_mastery_file(
                out_path, exam, subj, t_slug, topic_labels[(exam, subj, t_slug)],
                sess_list, prev_llm_md, tail_md, t_rec.get("last_model", "cached") + "+0rpd-tail"
            )
            t_rec["output_sig"] = active_sig
            t_rec["path"] = out_path.as_posix()
            t_rec["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            continue

        if not api_key or calls_made >= PRECACHE_TOPIC_MAX_CALLS:
            continue

        active_digest = format_session_digest_for_fold(len(sess_list), active_rel, active_rec)
        final_md, used_model = fold_topic_markdown(
            exam, subj, topic_labels[(exam, subj, t_slug)], base_master_md, active_digest, len(sess_list),
            synth_specs, api_key, quota_state, disabled_models, last_call_ts
        )
        calls_made += 1
        if not final_md:
            continue

        write_topic_mastery_file(
            out_path, exam, subj, t_slug, topic_labels[(exam, subj, t_slug)],
            sess_list, final_md, "", used_model
        )
        t_rec["last_llm_md"] = final_md
        t_rec["last_model"] = used_model
        t_rec["folded_active_rel"] = active_rel
        t_rec["folded_active_seg_count"] = active_seg_count
        t_rec["folded_active_src_model"] = active_model
        t_rec["folded_active_csig"] = active_csig
        t_rec["folded_active_sha1"] = active_rec.get("sha1", "")
        t_rec["output_sig"] = active_sig
        t_rec["path"] = out_path.as_posix()
        t_rec["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    expected_paths = {Path(topics_state[k].get("path", "")).resolve() for k in active_keys if topics_state[k].get("path")}
    for old_k in list(topics_state.keys()):
        if old_k not in active_keys:
            old_p = Path(topics_state[old_k].get("path", ""))
            if old_p.exists() and old_p.resolve() not in expected_paths:
                old_p.unlink()
            del topics_state[old_k]

    for f in sorted(TOPIC_MASTERY_DIR.rglob("*"), reverse=True):
        if f.is_file() and f.resolve() not in expected_paths:
            f.unlink(missing_ok=True)
        elif f.is_dir() and not any(f.iterdir()):
            f.rmdir()

    return calls_made


# ===== JOB 2: Pre-Cached KB Compendium Chapter Pattern Analyzer =====

def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())


def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:28_000]
    raw = re.findall(
        r"\b(0?[1-9]|[1-4]\d)\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
        head,
    )
    by_num: dict[int, str] = {}
    for num_str, title_str in raw:
        num = int(num_str)
        clean = " ".join(title_str.split()).strip(" .:-")
        low = clean.lower()
        if len(clean) >= 6 and "answer:" not in low and "?" not in clean and " exam " not in low:
            if num not in by_num or len(clean) > len(by_num[num]):
                by_num[num] = clean
    chapters = sorted(by_num.items())
    return chapters if len(chapters) >= 3 else []


def match_known_chapter(line: str, known_chapters: list[tuple[int, str]]) -> tuple[int, str, str] | None:
    cleaned = strip_md_noise(line)
    if not cleaned or len(cleaned) > 130:
        return None
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return None
    hits = []
    for num, ch_name in known_chapters:
        pat = rf"(?:^|\b)(?:0?{num}\.\s+)?{re.escape(ch_name)}(?:\s*\(\d+\)|\s*/\s*\d+\s*Qs.*)?(?=\s|$)"
        if re.search(pat, cleaned, re.IGNORECASE):
            hits.append((num, f"{num}. {ch_name}", ch_name))
    return hits[0] if len(hits) == 1 else None


def is_non_chat_compendium(text: str) -> bool:
    if len(text) <= COMPENDIUM_MIN_CHARS:
        return False
    if re.search(r"(?m)^##\s+(User|Model)\b", text):
        return False
    head = text[:30_000]
    head_low = head.lower()
    if "table of contents" in head_low or "included topic chapters" in head_low:
        return True
    q_count = len(re.findall(r"(?m)^(?:[#\s*\-]*)?Q?\d{1,4}[.)]\s+\S", head))
    ans_count = len(re.findall(r"(?mi)\bAnswer\s*:", head))
    return q_count >= 8 and ans_count >= 5


def split_compendium_chapters_full(text: str, known_chapters: list[tuple[int, str]]) -> list[dict]:
    sections: dict[int, dict] = {}
    cur_lines: list[str] = []
    cur_num, cur_title, cur_raw = 0, "Header / TOC", "header"
    in_toc, seen_qa, in_fence = False, False, False

    for line in text.splitlines(keepends=True):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        low = line.lower()
        if not in_fence:
            if "included topic chapters" in low or "table of contents" in low:
                in_toc = True
            if "answer:" in low:
                if not seen_qa and cur_num == 0 and known_chapters:
                    cur_num = known_chapters[0][0]
                    cur_raw = known_chapters[0][1]
                    cur_title = f"{cur_num}. {cur_raw}"
                in_toc = False
                seen_qa = True
            hit = match_known_chapter(line, known_chapters)
            if hit and (seen_qa or not in_toc):
                if cur_lines and cur_num > 0:
                    prev = sections.setdefault(cur_num, {"num": cur_num, "title": cur_title, "raw_name": cur_raw, "text": ""})
                    prev["text"] += "\n" + "".join(cur_lines).strip()
                cur_num, cur_title, cur_raw = hit
                cur_lines = [line]
                continue
        cur_lines.append(line)

    if cur_lines and cur_num > 0:
        prev = sections.setdefault(cur_num, {"num": cur_num, "title": cur_title, "raw_name": cur_raw, "text": ""})
        prev["text"] += "\n" + "".join(cur_lines).strip()

    return [sections[k] for k in sorted(sections.keys()) if sections[k]["text"].strip()]


def infer_compendium_subject(p: Path, root_dir: Path) -> str:
    parts = p.relative_to(root_dir).parts
    if len(parts) >= 3 and sanitize_slug(parts[0]) == "exams":
        return canonical_subject(parts[2])
    if len(parts) >= 2:
        return canonical_subject(parts[0])
    return "general-awareness"


def run_kb_compendium_analyzer(
    state: dict,
    pattern_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: list[float],
) -> int:
    DISTILLED_KB_DIR.mkdir(parents=True, exist_ok=True)
    kb_state = state.setdefault("kb_chapters", {})

    compendiums: list[tuple[Path, str, str]] = []
    if KB_DIR.exists():
        for p in sorted(KB_DIR.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".md", ".txt"} and p.stat().st_size > 30_000:
                txt = read_text_safe(p)
                compendiums.append((p, infer_compendium_subject(p, KB_DIR), txt))
    if CHATS_DIR.exists():
        for p in sorted(CHATS_DIR.rglob("*")):
            if p.is_file() and p.suffix.lower() in {".md", ".txt"} and p.stat().st_size > COMPENDIUM_MIN_CHARS:
                txt = read_text_safe(p)
                if is_non_chat_compendium(txt):
                    compendiums.append((p, infer_compendium_subject(p, CHATS_DIR), txt))

    active_keys: set[str] = set()
    pending_chapters: list[dict] = []
    books_meta: dict[str, list[dict]] = defaultdict(list)

    for p, subj, txt in compendiums:
        known = extract_toc_chapters(txt)
        if not known:
            continue
        book_prefix = short_slug(p.stem, 16)
        book_title = clean_display_title(p.stem)
        chapters = split_compendium_chapters_full(txt, known)

        for ch in chapters:
            c_num = ch["num"]
            c_raw = ch["raw_name"]
            c_slug = short_slug(c_raw, 28)
            ch_key = f"{book_prefix}-ch{c_num:02d}"
            active_keys.add(ch_key)
            out_path = DISTILLED_KB_DIR / f"{book_prefix}-ch{c_num:02d}-{c_slug}-pattern.md"
            ch_sha = sha1_text(f"{p.as_posix()}::{c_num}::{ch['text']}")

            books_meta[book_prefix].append({
                "book_title": book_title,
                "source_rel": p.as_posix(),
                "subject": subj,
                "ch_num": c_num,
                "ch_title": ch["title"],
                "out_path": out_path,
            })

            cached = kb_state.get(ch_key)
            if cached and cached.get("sha1") == ch_sha and out_path.exists():
                continue

            pending_chapters.append({
                "ch_key": ch_key,
                "book_title": book_title,
                "book_prefix": book_prefix,
                "source_rel": p.as_posix(),
                "subject": subj,
                "ch_num": c_num,
                "ch_title": ch["title"],
                "text": ch["text"],
                "sha1": ch_sha,
                "out_path": out_path,
            })

    primary_model, _ = pattern_specs[0]
    calls_made = 0

    for item in pending_chapters[:PRECACHE_KB_CHAPTERS_PER_RUN]:
        if not api_key:
            break
        used_primary = int(quota_state.get("counts", {}).get(primary_model, 0))
        primary_blocked = (
            primary_model in disabled_models
            or quota_state.get("exhausted", {}).get(primary_model)
            or used_primary >= PRIMARY_SAFE_RPD_CEILING
        )
        # Protect Hydrogen's 20 RPD headroom by smoothly switching to 3.8-flash:MEDIUM (81.3% AA-LCR) / 3.6-flash
        active_specs = [
            (m, lvl)
            for m, lvl in (pattern_specs[1:] if primary_blocked else pattern_specs)
            if m not in disabled_models and not quota_state.get("exhausted", {}).get(m)
        ]
        if not active_specs:
            print(f"[INFO] Deferring remaining {len(pending_chapters) - calls_made} KB pattern chapter(s) (daily quota reached).")
            break

        ch_body = item["text"]
        if len(ch_body) > MAX_CHAPTER_INPUT_CHARS:
            half = MAX_CHAPTER_INPUT_CHARS // 2 - 100
            ch_body = ch_body[:half] + "\n\n[... middle excerpt trimmed for context window ...]\n\n" + ch_body[-half:]

        sys_inst = (
            "You are an expert SBI PO / IBPS Banking GA exam analyst.\n"
            "Analyze every question inside the chapter accurately, citing exact Question numbers (Q#) and Exam years/names.\n"
            "Keep your final report concise (<= 2,200 words) so it fits cleanly inside 20 KB."
        )
        prompt = (
            f"Analyze the examiner's question-setting pattern for Chapter {item['ch_title']} of '{item['book_title']}'.\n"
            "Structure your output strictly with these sections:\n"
            f"# Pattern Analysis: {item['ch_title']} ({item['book_title']})\n"
            "## 1. Chapter Weightage & Year-by-Year Shift (2019–2026)\n"
            "## 2. Question-Setting Archetypes & Exact Share (cite exact Q#s)\n"
            "## 3. Exam-Tier Differences (PO Mains vs. Clerk Mains vs. RRB)\n"
            "## 4. Recurring Examiner Traps & Elimination Rules\n"
            "## 5. High-Yield Revision Checklist\n\n"
            f"CHAPTER CONTENT:\n{ch_body}"
        )

        txt, used_model = call_gemini_text(
            prompt, sys_inst, active_specs, api_key, quota_state, disabled_models, last_call_ts
        )
        calls_made += 1
        if not txt:
            break

        if len(txt) > MAX_PATTERN_MD_CHARS - 200:
            txt = txt[: MAX_PATTERN_MD_CHARS - 200].rsplit("\n", 1)[0]

        header = f"<!-- source-path: {item['source_rel']} | chapter: {item['ch_num']} | pattern-analysis -->\n\n"
        footer = f"\n\n---\n- **Source Compendium:** `{item['source_rel']}` | **Analyzed:** {ist_today_str()} | **Engine:** `{used_model}`\n"
        item["out_path"].write_text(header + txt.strip() + footer, encoding="utf-8")

        kb_state[item["ch_key"]] = {
            "sha1": item["sha1"],
            "path": item["out_path"].as_posix(),
            "model": used_model,
            "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }

    for old_k in list(kb_state.keys()):
        if old_k not in active_keys:
            old_p = Path(kb_state[old_k].get("path", ""))
            if old_p.exists():
                old_p.unlink()
            del kb_state[old_k]

    for b_prefix, ch_list in books_meta.items():
        if not ch_list:
            continue
        master_p = DISTILLED_KB_DIR / f"{b_prefix}-patterns-master.md"
        ready = [c for c in ch_list if c["out_path"].exists()]
        lines = [
            f"<!-- source-path: {ch_list[0]['source_rel']} | patterns-master -->",
            "",
            f"# Examiner Pattern Index: {ch_list[0]['book_title']} ({len(ready)}/{len(ch_list)} Chapters Ready)",
            "",
        ]
        for c in sorted(ch_list, key=lambda x: x["ch_num"]):
            if c["out_path"].exists():
                rel_p = c["out_path"].as_posix()
                lines.append(f"- **{c['ch_title']}:** {RAW_BASE}/{urllib.parse.quote(rel_p)}")
            else:
                lines.append(f"- **{c['ch_title']}:** *(Queued for next run)*")
        master_p.write_text("\n".join(lines) + "\n", encoding="utf-8")

    return calls_made


# ===== JOB 3: Daily Personalized Think-First Brief + 6-Q Rapid-Fire Deck =====

def run_daily_practice_brief(
    chats_map: dict[str, dict],
    state: dict,
    synth_specs: list[tuple[str, str]],
    api_key: str,
    quota_state: dict,
    disabled_models: set[str],
    last_call_ts: list[float],
) -> int:
    today_str = ist_today_str()
    force = os.environ.get("FORCE_DAILY_BRIEF", "0").strip() == "1"
    if (
        not force
        and state.get("daily_brief_date") == today_str
        and DAILY_BRIEF_PATH.exists()
        and DAILY_DECK_PATH.exists()
    ):
        return 0
    if not api_key:
        return 0

    radar = read_text_safe(CORE_DIR / "Weak Areas & Mistake Radar.md", 4000)
    mocks = read_text_safe(CORE_DIR / "Mock Scoreboard.md", 1800)
    timeline = read_text_safe(CORE_DIR / "Preparation Timeline.md", 1200)
    synth = read_text_safe(CORE_DIR / "Semantic Synthesis.md", 2200)
    mentor = read_text_safe(CORE_DIR / "Mentor Profile.md", 1500)

    if not radar and not chats_map:
        return 0

    chats = sorted(
        chats_map.values(),
        key=lambda c: (c.get("date", ""), float(c.get("mtime", 0) or 0)),
        reverse=True,
    )
    recall_pool = []
    shift_pool = []
    for c in chats[:15]:
        for ar in (c.get("active_recall") or []):
            recall_pool.append(f"- [{c.get('subject', '')}] {ar.get('q', '')} (Trap Ans: {ar.get('a', '')})")
        for ts in (c.get("thought_shifts") or []):
            shift_pool.append(f"- [{c.get('subject', '')}] {ts.get('habit', '')} -> {ts.get('trigger', '')}")

    sys_inst = (
        "You are an elite SBI PO 2027 mentor & Interview panelist creating a daily 'Think-First' practice brief "
        "AND a 6-question Rapid-Fire Oral Interview Deck.\n"
        "Answers must stay at the bottom of the brief so questions can be attempted unspoiled."
    )
    prompt = (
        f"Generate BOTH outputs for {today_str}:\n\n"
        "PART 1 — Compact Markdown Brief (<= 1,800 words):\n"
        f"# Daily Think-First Practice Brief ({today_str})\n"
        "## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)\n"
        "## 2. 3 PYQ-Pattern GA / Banking Questions\n"
        "## 3. Verification & Optimal 5-Second Triggers\n\n"
        "PART 2 — Append at the very end an exact ```json-deck``` code block containing a JSON array of "
        "6 rapid-fire oral SBI PO Interview / Group Exercise / Conversation Initiation questions tailored to the candidate's profile & recent notes. "
        "Each item MUST have keys: id, category, title, framework, prompt, sample_opener.\n\n"
        f"CONTEXT:\n{mentor}\n\n{timeline}\n\n{radar}\n\n{mocks}\n\n{synth}\n\n"
        "Recent Trap Checks:\n" + ("\n".join(recall_pool[:10]) or "- None yet.") + "\n\n"
        "Recent Thought-Process Shifts:\n" + ("\n".join(shift_pool[:10]) or "- None yet.")
    )

    txt, used_model = call_gemini_text(
        prompt, sys_inst, synth_specs, api_key, quota_state, disabled_models, last_call_ts
    )
    if not txt:
        return 0

    deck_items = []
    m_deck = re.search(r"```(?:json-deck|json)\s*\n(\[[\s\S]*?\])\s*\n?```", txt, flags=re.IGNORECASE)
    if m_deck:
        try:
            parsed_deck = json.loads(m_deck.group(1))
            if isinstance(parsed_deck, list):
                for idx, it in enumerate(parsed_deck[:6], 1):
                    if isinstance(it, dict) and it.get("prompt"):
                        deck_items.append({
                            "id": str(it.get("id") or f"rf-{today_str}-{idx}"),
                            "category": str(it.get("category") or "SBI PO Rapid-Fire"),
                            "title": str(it.get("title") or f"Rapid-Fire #{idx}")[:75],
                            "framework": str(it.get("framework") or "P-R-E-P / O-B-Q"),
                            "prompt": str(it.get("prompt") or ""),
                            "sample_opener": str(it.get("sample_opener") or ""),
                        })
        except Exception:
            deck_items = []
        brief_md = (txt[: m_deck.start()] + txt[m_deck.end() :]).strip()
    else:
        brief_md = txt.strip()

    if len(brief_md) > MAX_DAILY_BRIEF_CHARS - 120:
        brief_md = brief_md[: MAX_DAILY_BRIEF_CHARS - 120].rsplit("\n", 1)[0]
    DAILY_BRIEF_PATH.write_text(
        brief_md.strip() + f"\n\n> Generated on `{today_str}` via `{used_model}`\n",
        encoding="utf-8",
    )
    if deck_items:
        DAILY_DECK_PATH.write_text(
            json.dumps({"date": today_str, "model": used_model, "items": deck_items}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    state["daily_brief_date"] = today_str
    return 1


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    TOPIC_MASTERY_DIR.mkdir(parents=True, exist_ok=True)
    DISTILLED_KB_DIR.mkdir(parents=True, exist_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    synth_specs = parse_model_specs("GEMINI_PRECACHE_MODELS", SYNTH_SPECS_DEFAULT)
    pattern_specs = parse_model_specs("GEMINI_PATTERN_MODELS", PATTERN_SPECS_DEFAULT)

    chats_map = load_all_journal_chats()
    state = load_json_safe(
        STATE_PATH,
        {"version": 2, "daily_brief_date": "", "topics": {}, "kb_chapters": {}},
    )
    quota_state = load_quota_state()
    disabled_models: set[str] = set()
    last_call_ts = [0.0]

    # Priority 1: 5-Layer Sequential Topic Mastery Folding (0-RPD tail append for <2 seg delta)
    topic_calls = run_topic_mastery_folding(
        chats_map, state, synth_specs, api_key, quota_state, disabled_models, last_call_ts
    )
    # Priority 2: Daily Think-First Brief + 6-Q Rapid-Fire Deck (1x/day)
    brief_calls = run_daily_practice_brief(
        chats_map, state, synth_specs, api_key, quota_state, disabled_models, last_call_ts
    )
    # Priority 3: Background KB Compendium Chapter Pattern Analyzer (with Flash fallback)
    kb_calls = run_kb_compendium_analyzer(
        state, pattern_specs, api_key, quota_state, disabled_models, last_call_ts
    )

    state["version"] = 2
    state["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    STATE_PATH.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    save_quota_state(quota_state)

    print(
        f"precache.py complete: topic_calls={topic_calls}, brief_calls={brief_calls}, "
        f"kb_pattern_calls={kb_calls}, cached_topics={len(state.get('topics', {}))}, "
        f"cached_kb_chapters={len(state.get('kb_chapters', {}))}"
    )


if __name__ == "__main__":
    main()
