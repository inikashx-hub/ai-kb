# Subject Pack: c-ai-knowledg-f37c-bdb1 (Part 30/42 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 30/42]
<!-- Q-MAP: #1: Go ahead with browser-only toggle included | #2: What Was Verified Against Late-Nov 2026 Docs Before… | #3: File 1 of 3 (New at repo root): `audio.py | #4: File 2 of 3 (Updated at repo root): `build-kb.py -->

## User

Go ahead with browser-only toggle included

---

## Model

Here are the **complete updated files** adding **Daily Gemini Audio Overviews (`gemini-3.8-flash-tts` + `gemini-3.8-flash-lite-tts`)** and the **`🎙️ Audio & Interview` tab** with a dedicated **`🗣️ Initiation Mode` toggle**, **Browser-Only Live AI Coach (`localStorage` key, `gemini-3.8-flash` audio evaluation + `gemini-3.8-live` WebSocket voice roleplay)**, and **local + `[TRACK]`-exportable progress tracking**.

### What Was Verified Against Late-Nov 2026 Docs Before Writing Code
* **Audio Overview Quota Isolation (`audio.py`):** Runs max **1x/day** (2 tracks: ~2–2.5 min each to avoid long-clip voice drift/degradation) using `gemini-3.8-flash-tts` → `gemini-3.8-flash-lite-tts` (`3 RPM / 10 RPD` separate quota, `24s` sleep), and compresses `24 kHz WAV` → `64 kbps MP3` via `ffmpeg` with 7-day rolling retention so your repo stays small `` ``.
* **Android Firefox + Chrome Compatible Mic Stack (`build-kb.py`):** Detects `audio/webm` vs `audio/ogg` dynamically for `MediaRecorder`, measures real **acoustic start latency** (`0.1s` precision via `AnalyserNode`), resamples mic audio cleanly to `16 kHz` PCM for **`gemini-3.8-live`** WebSocket (`clientContent` turn mode for 20/20 reliability) ``, and keeps your API key strictly inside browser `localStorage` (never committed to Git).

---

### File 1 of 3 (New at repo root): `audio.py`

```python
import base64
import hashlib
import json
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

OUT_AUDIO_DIR = Path("_ai_bundles") / "audio"
TRACKER_DIR = Path("tracker")
CORE_DIR = Path("core")
DISTILLED_DIR = Path("distilled")

JOURNAL_PATH = TRACKER_DIR / "journal.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"
AUDIO_MANIFEST_OUT = OUT_AUDIO_DIR / "manifest.json"

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"

SCRIPT_MODELS = [
    m.strip()
    for m in os.environ.get(
        "GEMINI_AUDIO_SCRIPT_MODELS",
        "gemini-3.8-flash,gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash-lite",
    ).split(",")
    if m.strip()
]
TTS_MODELS = [
    m.strip()
    for m in os.environ.get(
        "GEMINI_TTS_MODELS",
        "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts",
    ).split(",")
    if m.strip()
]

# Free Tier TTS is 3 RPM / 10,000 TPM / 10 RPD per model -> >=22s spacing
TTS_SLEEP_SEC = float(os.environ.get("TTS_SLEEP_SEC", "23.0"))
RETENTION_DAYS = 7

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

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default

def gather_context_for_audio() -> tuple[str, str]:
    radar = read_text_safe(CORE_DIR / "Weak Areas & Mistake Radar.md", 3500)
    synth = read_text_safe(CORE_DIR / "Semantic Synthesis.md", 3000)
    mocks = read_text_safe(CORE_DIR / "Mock Scoreboard.md", 2000)
    timeline = read_text_safe(CORE_DIR / "Preparation Timeline.md", 1200)

    journal = load_json_safe(JOURNAL_PATH, {"chats": {}})
    chats = sorted(
        journal.get("chats", {}).values(),
        key=lambda c: (c.get("date", ""), c.get("mtime", 0)),
        reverse=True,
    )

    recent_notes = []
    ga_notes = []
    for c in chats[:18]:
        line = f"- [{c.get('subject', 'misc')}] {c.get('title', '')}: {c.get('summary', '')[:260]}"
        if len(recent_notes) < 8:
            recent_notes.append(line)
        subj = (c.get("subject") or "").lower()
        if any(k in subj for k in ("general", "ga", "gk", "bank", "english", "current")) and len(ga_notes) < 6:
            ga_notes.append(line)

    study_ctx = (
        f"{timeline}\n\n{radar}\n\n{synth}\n\n"
        f"Recent Distilled Notes:\n" + ("\n".join(recent_notes) or "- None yet.")
    )
    interview_ctx = (
        f"{timeline}\n\n{mocks}\n\n{radar}\n\n"
        f"Recent GA/Banking/Communication Notes:\n" + ("\n".join(ga_notes or recent_notes[:5]) or "- General SBI PO prep.")
    )
    return study_ctx[:14000], interview_ctx[:12000]

def generate_dialogue_script(
    kind: str,
    context_text: str,
    speaker_a: str,
    speaker_b: str,
    api_key: str,
) -> dict | None:
    if kind == "briefing":
        goal = (
            f"Write an energetic, high-signal 2-speaker study podcast script between '{speaker_a}' (curious peer/host) "
            f"and '{speaker_b}' (sharp SBI PO 2027 mentor) summarizing the user's Due Today mistakes, "
            "recurring weak areas, semantic patterns, and recent takeaways."
        )
    else:
        goal = (
            f"Write a practical 2-speaker SBI PO Interview & Conversation Initiation audio drill between "
            f"'{speaker_a}' (interviewer/panelist) and '{speaker_b}' (communication coach). "
            "Include 2 realistic conversation-opening/Group Exercise prompts where the listener should pause and speak first, "
            "followed by crisp model 2-sentence openers using O-B-Q or P-R-E-P frameworks and 2 banking/current-affairs talking points."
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

    body = json.dumps({
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": SCRIPT_SCHEMA,
        },
    }).encode("utf-8")

    for model in SCRIPT_MODELS:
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
            txt = (parts[0].get("text") or "") if parts else ""
            if not txt:
                continue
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
                parsed["script_model"] = model
                return parsed
        except urllib.error.HTTPError as e:
            print(f"[WARN] Audio script model {model} HTTP {e.code}: {e.read().decode('utf-8', errors='ignore')[:180]}")
            continue
        except Exception as e:
            print(f"[WARN] Audio script model {model} failed: {e}")
            continue
    return None

def synthesize_multispeaker_wav(
    turns: list[dict],
    speaker_a: str,
    voice_a: str,
    speaker_b: str,
    voice_b: str,
    api_key: str,
) -> tuple[bytes | None, str]:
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
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=150) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            cands = raw.get("candidates") or []
            cparts = (cands[0].get("content") or {}).get("parts") if cands else []
            for p in cparts:
                inline = p.get("inlineData") or {}
                b64 = inline.get("data")
                if b64:
                    audio_bytes = base64.b64decode(b64)
                    # Wrap raw PCM L16 with a 24kHz mono WAV header if needed
                    if not audio_bytes.startswith(b"RIFF"):
                        import io
                        buf = io.BytesIO()
                        with wave.open(buf, "wb") as wf:
                            wf.setnchannels(1)
                            wf.setsampwidth(2)
                            wf.setframerate(24000)
                            wf.writeframes(audio_bytes)
                        audio_bytes = buf.getvalue()
                    return audio_bytes, model
        except urllib.error.HTTPError as e:
            print(f"[WARN] TTS model {model} HTTP {e.code}: {e.read().decode('utf-8', errors='ignore')[:220]}")
            continue
        except Exception as e:
            print(f"[WARN] TTS model {model} failed: {e}")
            continue
    return None, ""

def save_compressed_audio(wav_bytes: bytes, out_stem: Path) -> Path:
    wav_path = out_stem.with_suffix(".wav")
    mp3_path = out_stem.with_suffix(".mp3")
    wav_path.write_bytes(wav_bytes)

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            proc = subprocess.run(
                [ffmpeg_bin, "-y", "-i", str(wav_path), "-ac", "1", "-ar", "24000", "-b:a", "64k", str(mp3_path)],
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

def prune_old_audio(manifest: dict) -> None:
    cutoff = (date.today() - timedelta(days=RETENTION_DAYS)).isoformat()
    kept_tracks = []
    active_files = set()
    for tr in manifest.get("tracks", []):
        if tr.get("date", "") >= cutoff:
            fpath = Path(tr.get("rel_path", ""))
            if fpath.exists():
                kept_tracks.append(tr)
                active_files.add(fpath.name)
    for f in OUT_AUDIO_DIR.glob("*"):
        if f.name == "manifest.json":
            continue
        if f.name not in active_files:
            f.unlink(missing_ok=True)
    manifest["tracks"] = kept_tracks

def main() -> None:
    TRACKER_DIR.mkdir(parents=True, exist_ok=True)
    OUT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    today_str = date.today().isoformat()
    force_audio = os.environ.get("FORCE_AUDIO", "0").strip() == "1"
    enabled = os.environ.get("ENABLE_AUDIO_OVERVIEWS", "1").strip() == "1"
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    manifest = load_json_safe(
        AUDIO_MANIFEST_TRACKER,
        {"last_generated_date": "", "tracks": []},
    )

    if not enabled or not api_key:
        print("audio.py: skipped (disabled or missing GEMINI_API_KEY).")
        prune_old_audio(manifest)
        AUDIO_MANIFEST_OUT.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
        return

    # Only generate once per UTC day unless manually forced via workflow_dispatch
    already_today = manifest.get("last_generated_date") == today_str and any(
        t.get("date") == today_str and Path(t.get("rel_path", "")).exists()
        for t in manifest.get("tracks", [])
    )
    if already_today and not force_audio:
        print(f"audio.py: already generated audio for {today_str}; reusing cached tracks.")
        prune_old_audio(manifest)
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
            sp["kind"], sp["ctx"], sp["speaker_a"], sp["speaker_b"], api_key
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
        )
        if not wav_bytes:
            continue

        saved_path = save_compressed_audio(wav_bytes, OUT_AUDIO_DIR / sp["slug"])
        rel_path = saved_path.as_posix()
        # Replace same-day entry if forced regeneration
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
    AUDIO_MANIFEST_TRACKER.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    AUDIO_MANIFEST_OUT.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"audio.py complete: active_tracks={len(manifest.get('tracks', []))}, generated_today={generated_any}")

if __name__ == "__main__":
    main()
```

---

### File 2 of 3 (Updated at repo root): `build-kb.py`

*(Includes everything from your previous working `build-kb.py` + `🎙️ Audio & Interview` tab with **Audio Overviews Player**, **`🗣️ Initiation Mode` Toggle**, **3-2-1 Acoustic Speech-Latency Timer**, **Browser-Only Live Key Coaching (`gemini-3.8-flash` & `gemini-3.8-live`)**, and **Progress Tracker + `[TRACK]` Exporter**.)*
