import base64
import io
import json
import logging
import os
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:
    ZoneInfo = None

from gemini_keys import (
    GeminiKeyRing,
    build_generate_content_urls,
    is_auth_or_key_error,
    is_model_overload_error,
    is_vertex_express_key,
)

logger = logging.getLogger(__name__)

OUT_AUDIO_DIR = Path("_ai_bundles") / "audio"
TRACKER_DIR = Path("tracker")
CORE_DIR = Path("core")

JOURNAL_SHARDS_DIR = TRACKER_DIR / "journal"
LEGACY_JOURNAL_PATH = TRACKER_DIR / "journal.json"
QUOTA_PATH = TRACKER_DIR / "quota_today.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"
AUDIO_MANIFEST_OUT = OUT_AUDIO_DIR / "manifest.json"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
B2_BASE_URL = os.environ.get("KB_B2_BASE_URL", "").strip().rstrip("/")

EXCLUDED_SUBJECTS = {
    s.strip().lower()
    for s in os.environ.get("AUDIO_EXCLUDE_SUBJECTS", "miscellaneous,misc,study-chats,general").split(",")
    if s.strip()
}

# AA-optimized scripting chain: saves 100% of gemini-4-hydrogen's 20 RPD for distill/precache
SCRIPT_SPECS_DEFAULT = [
    ("gemini-3.6-flash", "HIGH"),
    ("gemini-3.5-flash-lite", "HIGH"),
    ("gemini-3.8-flash", "HIGH"),
]
MODEL_ALLOWED_LEVELS = {
    "gemini-4-hydrogen": {"LOW", "MEDIUM", "HIGH", "XHIGH"},
    "gemini-3.8-flash": {"LOW", "MEDIUM", "HIGH"},
    "gemini-3.6-flash": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.5-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
    "gemini-3.1-flash-lite": {"MINIMAL", "LOW", "MEDIUM", "HIGH"},
}

TTS_MODELS = [
    m.strip()
    for m in os.environ.get(
        "GEMINI_TTS_MODELS",
        "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts",
    ).split(",")
    if m.strip()
]

TTS_SLEEP_SEC = float(os.environ.get("TTS_SLEEP_SEC", "23.0"))
RETENTION_DAYS = max(1, int(os.environ.get("AUDIO_RETENTION_DAYS", "365")))

SCRIPT_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "title": {"type": "STRING"},
        "focus_topics": {"type": "ARRAY", "items": {"type": "STRING"}},
        "turns": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "speaker": {"type": "STRING"},
                    "style": {"type": "STRING"},
                    "text": {"type": "STRING"},
                },
                "required": ["speaker", "style", "text"],
            },
        },
    },
    "required": ["title", "focus_topics", "turns"],
}


def pacific_today_str() -> str:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
        except Exception as exc:
            logger.debug("audio:pacific_today_str fallback to fixed UTC-8: %s", exc)
    return datetime.now(timezone(timedelta(hours=-8))).date().isoformat()


def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.debug("audio:load_json_safe failed for %s: %s", p, exc)
    return default


def load_all_journal_chats() -> dict[str, dict]:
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


def is_daily_quota_error(err_txt: str) -> bool:
    low = err_txt.lower()
    return any(tok in low for tok in ("perday", "generaterequestsperday", "free_tier_requests", "rpd", "daily"))


def parse_script_specs() -> list[tuple[str, str]]:
    raw = os.environ.get("GEMINI_AUDIO_SCRIPT_MODELS", "").strip()
    if not raw:
        return list(SCRIPT_SPECS_DEFAULT)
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
            lvl = dict(SCRIPT_SPECS_DEFAULT).get(m, "HIGH")
        allowed = MODEL_ALLOWED_LEVELS.get(m)
        if allowed and lvl not in allowed:
            lvl = "HIGH" if "HIGH" in allowed else "MEDIUM"
        out.append((m, lvl))
    return out or list(SCRIPT_SPECS_DEFAULT)


def read_text_safe(p: Path, limit: int = 8000) -> str:
    if not p.exists():
        return ""
    return p.read_text(encoding="utf-8", errors="ignore")[:limit]


def strip_fence(s: str) -> str:
    fence = "`" * 3
    s = s.strip()
    s = re.sub(rf"^{fence}(?:json)?\s*\n?", "", s, flags=re.IGNORECASE)
    s = re.sub(rf"\n?{fence}\s*$", "", s)
    return s.strip()


def gather_context_for_audio() -> tuple[str, str]:
    radar = read_text_safe(CORE_DIR / "Weak Areas & Mistake Radar.md", 3400)
    synth = read_text_safe(CORE_DIR / "Semantic Synthesis.md", 2400)
    brief = read_text_safe(CORE_DIR / "Daily Practice Brief.md", 2400)
    mocks = read_text_safe(CORE_DIR / "Mock Scoreboard.md", 1600)
    timeline = read_text_safe(CORE_DIR / "Preparation Timeline.md", 1100)

    chats_map = load_all_journal_chats()
    chats = sorted(
        chats_map.values(),
        key=lambda c: (c.get("date", ""), float(c.get("mtime", 0) or 0)),
        reverse=True,
    )

    recent_notes = []
    shift_notes = []
    hook_notes = []
    ga_notes = []
    for c in chats:
        subj = (c.get("subject") or "miscellaneous").strip().lower()
        if subj in EXCLUDED_SUBJECTS:
            continue
        line = f"- [{subj} / {c.get('topic_label', '')}] {c.get('title', '')}: {c.get('summary', '')[:220]}"
        if len(recent_notes) < 7:
            recent_notes.append(line)
        for ts in (c.get("thought_shifts") or [])[:2]:
            if isinstance(ts, dict) and ts.get("habit") and ts.get("trigger") and len(shift_notes) < 6:
                shift_notes.append(f"- [{subj}] {ts['habit']} -> {ts['trigger']}")
        for hk in (c.get("problem_hooks") or [])[:2]:
            if len(hook_notes) < 6:
                hook_notes.append(f"- [{subj}] {hk}")
        if any(k in subj for k in ("general", "ga", "gk", "bank", "english", "current")) and len(ga_notes) < 6:
            ga_notes.append(line)
        if len(recent_notes) >= 7 and len(ga_notes) >= 6 and len(shift_notes) >= 6 and len(hook_notes) >= 6:
            break

    study_ctx = (
        f"{timeline}\n\n{radar}\n\n{brief}\n\n{synth}\n\n"
        f"Recent Thought-Process Shifts:\n" + ("\n".join(shift_notes) or "- Pending") + "\n\n"
        f"Recent Problems Tackled:\n" + ("\n".join(hook_notes) or "- Pending") + "\n\n"
        f"Recent Study Distilled Notes:\n" + ("\n".join(recent_notes) or "- Core SBI PO study baseline.")
    )
    interview_ctx = (
        f"{timeline}\n\n{mocks}\n\n{radar}\n\n{brief}\n\n"
        f"Recent GA/Banking/English Notes:\n" + ("\n".join(ga_notes or recent_notes[:5]) or "- General SBI PO interview & GE prep.")
    )
    return study_ctx[:14_500], interview_ctx[:12_500]


def generate_dialogue_script(
    kind: str,
    context_text: str,
    speaker_a: str,
    speaker_b: str,
    script_specs: list[tuple[str, str]],
    api_key: str | GeminiKeyRing,
    quota_state: dict,
) -> dict | None:
    key_ring = GeminiKeyRing.coerce(api_key)
    if not key_ring.has_usable_keys():
        return None

    if kind == "briefing":
        goal = (
            f"Write an energetic, high-signal 2-speaker SBI PO 2027 study podcast script between '{speaker_a}' (curious peer/host) "
            f"and '{speaker_b}' (sharp SBI PO mentor) summarizing the user's Due Today mistakes, "
            "key Thought-Process Shifts (habit -> 5-second optimal trigger), semantic insights, and today's trap drills."
        )
    else:
        goal = (
            f"Write a practical 2-speaker SBI PO Interview & Conversation Initiation audio drill between "
            f"'{speaker_a}' (interviewer/panelist) and '{speaker_b}' (communication coach). "
            "Include 2 crisp rapid-fire conversation-opening / Group Exercise prompts where the listener should pause and speak first, "
            "followed by sharp model 2-sentence openers using O-B-Q or P-R-E-P frameworks and 2 banking/current-affairs talking points."
        )

    prompt = (
        f"{goal}\n\n"
        "Strict constraints:\n"
        f"- Exactly 10 to 12 alternating turns total (~300 to 380 words total, ~2 minutes spoken).\n"
        f"- speaker MUST be strictly '{speaker_a}' or '{speaker_b}'.\n"
        "- style should be 2-4 words (e.g. 'warm and upbeat', 'calm and analytical').\n"
        "- Avoid markdown bullets, URLs, or symbols in spoken text; write natural spoken phrasing.\n\n"
        f"CONTEXT:\n{context_text}"
    )

    for model, thinking_lvl in script_specs:
        if quota_state.get("exhausted", {}).get(model) or key_ring.is_model_overloaded(model):
            continue
        candidate_indices = key_ring.iter_candidate_indices(model)
        model_overloaded = False
        model_overload_retried = False
        for k_pos, key_idx in enumerate(candidate_indices):
            cur_key = key_ring.key_at(key_idx)
            endpoint_urls = build_generate_content_urls(model, cur_key)
            endpoint_idx = 0
            use_thinking = True
            for retry in range(4):
                url = endpoint_urls[endpoint_idx]
                gen_cfg: dict = {
                    "responseMimeType": "application/json",
                    "responseSchema": SCRIPT_SCHEMA,
                }
                if use_thinking and thinking_lvl:
                    gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_lvl}

                body = json.dumps({
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": gen_cfg,
                }).encode("utf-8")

                req = urllib.request.Request(
                    url,
                    data=body,
                    headers={"Content-Type": "application/json", "x-goog-api-key": cur_key},
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=90) as resp:
                        raw = json.loads(resp.read().decode("utf-8"))
                    key_ring.mark_success(key_idx, model)
                    record_quota_hit(quota_state, model, exhausted=False)
                    cands = raw.get("candidates") or []
                    parts = (cands[0].get("content") or {}).get("parts") if cands else []
                    txt = ""
                    for p in (parts or []):
                        if p.get("text") and not p.get("thought"):
                            txt = p["text"]
                            break
                    if not txt and parts:
                        txt = parts[0].get("text") or ""
                    if not txt:
                        break
                    parsed = json.loads(strip_fence(txt))
                    turns = parsed.get("turns") or []
                    if turns:
                        clean_turns = []
                        for idx, t in enumerate(turns[:12]):
                            sp = str(t.get("speaker", "")).strip()
                            if sp not in (speaker_a, speaker_b):
                                sp = speaker_a if idx % 2 == 0 else speaker_b
                            clean_turns.append({
                                "speaker": sp,
                                "style": str(t.get("style", "clear and conversational")).strip()[:40],
                                "text": str(t.get("text", "")).strip()[:420],
                            })
                        parsed["turns"] = [t for t in clean_turns if t["text"]]
                        parsed["script_model"] = f"{model}:{thinking_lvl.lower()}" if use_thinking else model
                        return parsed
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] Audio script model {model} ({thinking_lvl}, {key_ring.label(key_idx)}) HTTP {e.code}: {err_txt[:180]}")
                    if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                        endpoint_idx += 1
                        continue
                    if is_auth_or_key_error(e.code, err_txt):
                        key_ring.mark_auth_failed(key_idx)
                        break
                    if e.code == 404:
                        if is_vertex_express_key(cur_key) and any(
                            not is_vertex_express_key(key_ring.key_at(i))
                            for i in candidate_indices[k_pos + 1 :]
                        ):
                            break
                        model_overloaded = True
                        break
                    if e.code == 400 and use_thinking and "thinking" in err_txt.lower():
                        use_thinking = False
                        continue
                    if e.code == 429:
                        if is_daily_quota_error(err_txt):
                            all_done = key_ring.mark_model_exhausted(key_idx, model)
                            if all_done:
                                record_quota_hit(quota_state, model, exhausted=True)
                            break
                        record_quota_hit(quota_state, model, exhausted=False)
                        if k_pos + 1 < len(candidate_indices):
                            key_ring.mark_cooldown(key_idx, model, 16.0)
                            break
                        if retry == 0:
                            time.sleep(16.0)
                            continue
                    if is_model_overload_error(e.code, err_txt):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            break
                        if not model_overload_retried:
                            model_overload_retried = True
                            time.sleep(2.0 if model == "gemini-4-hydrogen" else 3.0)
                            continue
                        key_ring.mark_model_overload(model, 120.0)
                        model_overloaded = True
                        break
                    break
                except Exception as e:
                    print(f"[WARN] Audio script model {model} ({key_ring.label(key_idx)}) failed: {e}")
                    break
            if model_overloaded:
                break
    return None


def synthesize_multispeaker_wav(
    turns: list[dict],
    speaker_a: str,
    voice_a: str,
    speaker_b: str,
    voice_b: str,
    api_key: str | GeminiKeyRing,
    quota_state: dict,
) -> tuple[bytes | None, str]:
    key_ring = GeminiKeyRing.coerce(api_key)
    if not key_ring.has_usable_keys():
        return None, ""

    parts = [
        {
            "text": t["text"],
            "speechMetadata": {
                "speaker": t["speaker"],
                "style": t.get("style") or "natural and clear",
            },
        }
        for t in turns
        if t.get("text")
    ]
    if not parts:
        return None, ""

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": speaker_a, "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice_a}}},
                        {"speaker": speaker_b, "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice_b}}},
                    ]
                }
            },
        },
    }
    body = json.dumps(payload).encode("utf-8")

    for model in TTS_MODELS:
        if quota_state.get("exhausted", {}).get(model) or key_ring.is_model_overloaded(model):
            continue
        candidate_indices = key_ring.iter_candidate_indices(model)
        model_overloaded = False
        model_overload_retried = False
        for k_pos, key_idx in enumerate(candidate_indices):
            cur_key = key_ring.key_at(key_idx)
            endpoint_urls = build_generate_content_urls(model, cur_key)
            endpoint_idx = 0
            for retry in range(4):
                url = endpoint_urls[endpoint_idx]
                req = urllib.request.Request(
                    url,
                    data=body,
                    headers={"Content-Type": "application/json", "x-goog-api-key": cur_key},
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=150) as resp:
                        raw = json.loads(resp.read().decode("utf-8"))
                    key_ring.mark_success(key_idx, model)
                    record_quota_hit(quota_state, model, exhausted=False)
                    cands = raw.get("candidates") or []
                    cparts = (cands[0].get("content") or {}).get("parts") if cands else []
                    for p in cparts:
                        inline = p.get("inlineData") or {}
                        b64 = inline.get("data")
                        if b64:
                            audio_bytes = base64.b64decode(b64)
                            if not audio_bytes.startswith(b"RIFF"):
                                buf = io.BytesIO()
                                with wave.open(buf, "wb") as wf:
                                    wf.setnchannels(1)
                                    wf.setsampwidth(2)
                                    wf.setframerate(24000)
                                    wf.writeframes(audio_bytes)
                                audio_bytes = buf.getvalue()
                            return audio_bytes, model
                    break
                except urllib.error.HTTPError as e:
                    err_txt = e.read().decode("utf-8", errors="ignore")
                    print(f"[WARN] TTS model {model} ({key_ring.label(key_idx)}) HTTP {e.code}: {err_txt[:220]}")
                    if e.code in (400, 401, 403, 404) and endpoint_idx + 1 < len(endpoint_urls):
                        endpoint_idx += 1
                        continue
                    if is_auth_or_key_error(e.code, err_txt):
                        key_ring.mark_auth_failed(key_idx)
                        break
                    if e.code == 404:
                        if is_vertex_express_key(cur_key) and any(
                            not is_vertex_express_key(key_ring.key_at(i))
                            for i in candidate_indices[k_pos + 1 :]
                        ):
                            break
                        model_overloaded = True
                        break
                    if e.code == 429:
                        if is_daily_quota_error(err_txt):
                            all_done = key_ring.mark_model_exhausted(key_idx, model)
                            if all_done:
                                record_quota_hit(quota_state, model, exhausted=True)
                            break
                        record_quota_hit(quota_state, model, exhausted=False)
                        if k_pos + 1 < len(candidate_indices):
                            key_ring.mark_cooldown(key_idx, model, 24.0)
                            break
                        if retry == 0:
                            time.sleep(24.0)
                            continue
                    if is_model_overload_error(e.code, err_txt):
                        if model == "gemini-4-hydrogen" and k_pos + 1 < len(candidate_indices):
                            break
                        if not model_overload_retried:
                            model_overload_retried = True
                            time.sleep(2.0 if model == "gemini-4-hydrogen" else 3.0)
                            continue
                        key_ring.mark_model_overload(model, 120.0)
                        model_overloaded = True
                        break
                    break
                except Exception as e:
                    print(f"[WARN] TTS model {model} ({key_ring.label(key_idx)}) failed: {e}")
                    break
            if model_overloaded:
                break
    return None, ""


def save_compressed_audio(wav_bytes: bytes, out_stem: Path) -> Path:
    wav_path = out_stem.with_suffix(".wav")
    mp3_path = out_stem.with_suffix(".mp3")
    wav_path.write_bytes(wav_bytes)

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            proc = subprocess.run(
                [ffmpeg_bin, "-y", "-i", str(wav_path), "-ac", "1", "-ar", "24000", "-b:a", "48k", str(mp3_path)],
                capture_output=True,
                text=True,
                timeout=60,
            )
            if proc.returncode == 0 and mp3_path.exists() and mp3_path.stat().st_size > 1000:
                wav_path.unlink(missing_ok=True)
                return mp3_path
        except Exception as e:
            print(f"[WARN] ffmpeg compression fallback to WAV: {e}")
    return wav_path


def apply_b2_urls_to_manifest(manifest: dict, b2_base_url: str = B2_BASE_URL) -> None:
    clean_b2 = (b2_base_url or "").strip().rstrip("/")
    for tr in manifest.get("tracks", []):
        rel = (tr.get("rel_path") or tr.get("pages_path") or "").lstrip("/")
        if not rel:
            continue
        tr["rel_path"] = rel
        if clean_b2:
            b2_url = f"{clean_b2}/{rel}"
            tr["storage"] = "b2"
            tr["pages_path"] = ""
            tr["b2_url"] = b2_url
            tr["raw_url"] = b2_url
        else:
            tr["storage"] = "repo"
            tr["pages_path"] = rel
            tr["raw_url"] = f"{RAW_BASE}/{rel}"
            tr.pop("b2_url", None)


def prune_old_audio(manifest: dict, b2_mode: bool | None = None) -> None:
    if b2_mode is None:
        b2_mode = bool(B2_BASE_URL)
    cutoff = (date.today() - timedelta(days=RETENTION_DAYS)).isoformat()
    kept_tracks = []
    active_files = set()
    for tr in manifest.get("tracks", []):
        if tr.get("date", "") >= cutoff:
            rel = (tr.get("rel_path") or tr.get("pages_path") or "").lstrip("/")
            fpath = Path(rel) if rel else Path("__missing__")
            has_remote_b2 = b2_mode and (tr.get("storage") == "b2" or bool(tr.get("b2_url")))
            if fpath.is_file() or has_remote_b2:
                kept_tracks.append(tr)
                if rel:
                    active_files.add(fpath.name)
    for f in OUT_AUDIO_DIR.glob("*"):
        if f.name == "manifest.json":
            continue
        if f.is_dir():
            shutil.rmtree(f, ignore_errors=True)
        elif f.name not in active_files:
            f.unlink(missing_ok=True)
    manifest["tracks"] = kept_tracks


def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    OUT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    today_str = date.today().isoformat()
    force_audio = os.environ.get("FORCE_AUDIO", "0").strip() == "1"
    enabled = os.environ.get("ENABLE_AUDIO_OVERVIEWS", "1").strip() == "1"
    api_key = GeminiKeyRing.from_env()

    script_specs = parse_script_specs()
    quota_state = load_quota_state()
    api_key.sync_quota_state(quota_state)
    manifest = load_json_safe(
        AUDIO_MANIFEST_TRACKER,
        {"last_generated_date": "", "tracks": []},
    )

    if not enabled or not api_key.has_usable_keys():
        print("audio.py: skipped (disabled or missing GEMINI_API_KEY).")
        prune_old_audio(manifest)
        apply_b2_urls_to_manifest(manifest, B2_BASE_URL)
        AUDIO_MANIFEST_TRACKER.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        AUDIO_MANIFEST_OUT.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        return

    if len(api_key) > 1:
        print(f"audio.py: loaded {len(api_key)} Gemini API key(s) for automatic fallback.")

    b2_mode = bool(B2_BASE_URL)
    already_today = manifest.get("last_generated_date") == today_str and any(
        t.get("date") == today_str
        and (
            Path((t.get("rel_path") or t.get("pages_path") or "").lstrip("/")).is_file()
            or (b2_mode and (t.get("storage") == "b2" or bool(t.get("b2_url"))))
        )
        for t in manifest.get("tracks", [])
    )
    if already_today and not force_audio:
        print(f"audio.py: already generated audio for {today_str}; reusing cached tracks.")
        prune_old_audio(manifest)
        apply_b2_urls_to_manifest(manifest, B2_BASE_URL)
        AUDIO_MANIFEST_TRACKER.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        AUDIO_MANIFEST_OUT.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        return

    study_ctx, interview_ctx = gather_context_for_audio()
    specs = [
        {
            "kind": "briefing",
            "slug": f"daily-briefing-{today_str}",
            "label": "Daily Study & Mistake Briefing",
            "ctx": study_ctx,
            "speaker_a": "Host",
            "voice_a": "Kore",
            "speaker_b": "Mentor",
            "voice_b": "Charon",
        },
        {
            "kind": "interview",
            "slug": f"interview-drill-{today_str}",
            "label": "SBI PO Initiation & Interview Drill",
            "ctx": interview_ctx,
            "speaker_a": "Panelist",
            "voice_a": "Charon",
            "speaker_b": "Coach",
            "voice_b": "Kore",
        },
    ]

    generated_any = False
    for idx, sp in enumerate(specs):
        script = generate_dialogue_script(
            sp["kind"], sp["ctx"], sp["speaker_a"], sp["speaker_b"], script_specs, api_key, quota_state
        )
        if not script or not script.get("turns"):
            continue

        if idx > 0 and generated_any:
            time.sleep(TTS_SLEEP_SEC)

        wav_bytes, tts_model = synthesize_multispeaker_wav(
            script["turns"],
            sp["speaker_a"],
            sp["voice_a"],
            sp["speaker_b"],
            sp["voice_b"],
            api_key,
            quota_state,
        )
        if not wav_bytes:
            continue

        saved_path = save_compressed_audio(wav_bytes, OUT_AUDIO_DIR / sp["slug"])
        rel_path = saved_path.as_posix()
        manifest["tracks"] = [
            t for t in manifest.get("tracks", []) if t.get("rel_path") != rel_path
        ]
        manifest["tracks"].insert(
            0,
            {
                "id": sp["slug"],
                "kind": sp["kind"],
                "label": sp["label"],
                "title": script.get("title") or sp["label"],
                "date": today_str,
                "topics": script.get("focus_topics", [])[:6],
                "script_model": script.get("script_model", ""),
                "tts_model": tts_model,
                "rel_path": rel_path,
                "pages_path": rel_path,
                "raw_url": f"{RAW_BASE}/{rel_path}",
                "transcript": [f"{t['speaker']}: {t['text']}" for t in script["turns"]],
                "size_kb": round(saved_path.stat().st_size / 1024.0, 1),
            },
        )
        generated_any = True

    if generated_any:
        manifest["last_generated_date"] = today_str
        manifest["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    prune_old_audio(manifest)
    apply_b2_urls_to_manifest(manifest, B2_BASE_URL)
    AUDIO_MANIFEST_TRACKER.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    AUDIO_MANIFEST_OUT.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    save_quota_state(quota_state)
    print(f"audio.py complete: active_tracks={len(manifest.get('tracks', []))}, generated_today={generated_any}")


if __name__ == "__main__":
    main()
