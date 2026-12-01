# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 22/31)

## 🔗 Semantically Related Inter-URLs
- [miscellaneous · Pack] **Optimizing Two-Step LLM Routing · Turns 32-32** (`sim=0.76`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md
- [miscellaneous · Pack] **Fixing GitHub Actions Workflow Errors · Turns 14-14** (`sim=0.75`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md
- [core · Doc] **Weak Areas & Mistake Radar** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Weak%20Areas%20%26%20Mistake%20Radar.md
- [miscellaneous · Pack] **document · Section 12** (`sim=0.66`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md
- [core · Doc] **Preparation Timeline** (`sim=0.64`): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/core/Preparation%20Timeline.md


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 22/31]

* If your `GEMINI_API_KEY` was also used by another AI Studio app/preview or local script, move interactive testing to its own project so automated CI/CD gets the full `20 RPD` ``.
* Once your initial historical backlog clears, **70–80 chats/day at 10 chats/call = only 7–8 calls/day**, which fits comfortably inside a single `20 RPD` `gemini-4-hydrogen` project.

#### 2. Strictly Flagship-Only Auto-Upgrade Queue (Zero Quality Compromise, `$0`)
Because you don't want Flash-Lite summaries on your notes, change **one line** in `.github/workflows/build-kb.yml`:
```yaml
GEMINI_MODELS: "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash"
```
With `distill.py` already prioritizing **newest chats first** and flagging `"model": "extractive"` as `is_upgradeable`:
1. Today's newest chats distill immediately via `gemini-4-hydrogen` → `3.8-flash` → `3.6-flash` (**`60 RPD` = up to `600` chats/day** across those 3 non-lite models on a single key).
2. Any older backlog beyond today's `60` calls gets a temporary `extractive` placeholder so `build-kb.py` and `semantic.py` still succeed.
3. After the next **1:30 PM IST** reset, `distill.py` **automatically re-distills** those `extractive` placeholders using `gemini-4-hydrogen`—meaning zero permanent low-quality summaries.

#### 3. Upgrade Just This One Project to Paid Tier 1 (Only Real Way to Remove `20 RPD`)
* Linking a billing account in Google AI Studio upgrades your project to **Tier 1 immediately** `` ``.
* You lose the `20 RPD` wall, unlock the `3M`-token Batch API queue ``, and your chat data is no longer used to improve Google products `` ``.
* At **70–80 chats/day** (~`250K` input + `30K` output tokens/day), `gemini-4-hydrogen` (`$1.50` / `$7.50` per `1M` tokens ``) works out to roughly **~$0.60/day** (with a hard monthly spend cap configurable inside AI Studio ``).

---

## User

Can we include Latest Gemini audio models to get audio overviews?. I am also weak in initiating conversation. It will be very helpful for interview preparation if I have a separate toggle for it in page to practice and track my progress

---

## Model

**Yes — cleanly, for `$0`, and without touching your `gemini-4-hydrogen` distillation quota.**

Google's late-2026 audio lineup separates cleanly into **two models** for your two goals:

---

### 1. Audio Overviews (`gemini-3.8-flash-tts` + `gemini-3.8-flash-lite-tts`)
Google's newest speech generation models (`gemini-3.8-flash-tts` and `gemini-3.8-flash-lite-tts`, #1 and #2 on Hume AI's quality index) support **2-speaker podcast dialogue** (`Kore` + `Charon` via `multiSpeakerVoiceConfig`) with turn-level emotion/pacing (`speechMetadata.style`) and vocal tags `` `` ``.

* **Separate Free-Tier Quota:** Both models sit on their own Free-Tier allowance (**`3 RPM` / `10,000 TPM` / `10 RPD` per model = `20 RPD` combined**) `` `` `` ``—meaning generating audio uses **0 calls** from your `gemini-4-hydrogen` (`20 RPD`) or `gemini-embedding-001` (`1,000 RPD`) quotas.
* **Two Guardrails We Must Build In (from Nov 2026 docs & developer tests):**
  1. **Keep each overview ~2–3.5 minutes (~400–500 words):** Forum tests on `gemini-3.8-flash-tts` show single continuous clips past ~4:30 can degrade ``, so capping scripts at ~3 minutes (or stitching 2 shorter turns) guarantees crisp playback.
  2. **Compress `WAV` → `MP3` in GitHub Actions:** Unary `generateContent` returns `24 kHz 16-bit mono WAV` (`~2.9 MB/min`) `` ``. Running `ffmpeg` inside `build-kb.yml` shrinks a 3-minute briefing from **`~8.6 MB` down to `~1.1 MB` `.mp3`**, and a rolling 7-day cap inside `_ai_bundles/audio/` keeps your repo lightweight.
* **Daily Audio Overviews Generated (`audio.py`, runs once/day):**
  1. **`daily-briefing.mp3`:** 2-speaker NotebookLM-style podcast reviewing your `Due Today` spaced-repetition mistakes, `Semantic Synthesis.md`, and top `distilled/` takeaways for commute listening.
  2. **`interview-drill.mp3`:** Spoken SBI PO panelist / Group Exercise scenarios + banking current-affairs talking points so you practice responding to a real voice.

---

### 2. Dedicated **Conversation Initiation & Interview Practice** Toggle (`index.html`)
To keep `ai-kb` secure (never exposing your `GEMINI_API_KEY` inside public GitHub Pages HTML), the new **`🎙️ Audio & Interview`** tab works in **two layers**:

#### A. Dedicated Toggle: `🗣️ Initiation Mode` vs `🎯 Full Interview & Audio`
When you switch on the **`Initiation Mode`** toggle, the page focuses specifically on overcoming the **"first 5 seconds"** freeze:
* **3-2-1 Speak-First Timer + Mic Recorder:** Plays a prompt (text or pre-generated `gemini-3.8-flash-tts` audio cue), runs a 3-second countdown, records your spoken opening (`MediaRecorder`), and measures **reaction delay** (how quickly you started speaking) + **speaking duration**.
* **Realistic Initiation Scenarios (built-in + daily refreshed from your `GA` / `chats/`):**
  * *SBI PO Group Exercise (GE) — Opening as Speaker #1* (using `P-R-E-P`: Point → Reason → Example → Point)
  * *SBI PO Personal Interview — Entry, "Tell me about yourself", & bridging awkward gaps*
  * *Casual / Peer / Senior Networking Small Talk* (using `O-B-Q`: Observation → Bridge → Open Question)
  * *Handling an unfamiliar banking/RBI topic gracefully* (buying thinking time + pivoting cleanly)
* **Hide/Peek Opener Frameworks:** Optional 1-line starter scaffolding that you can hide once you feel confident.

#### B. Optional Live Voice AI Coach (`Gemini 3.8 Live` / `3.8 Flash` via Browser `localStorage`)
* You can optionally paste your personal API key into a **"Browser-Only AI Coach"** box (saved *only* in your phone's browser `localStorage`—never committed to Git).
* When enabled, your browser streams mic audio/text to **`gemini-3.8-live`** (bidirectional WebSocket audio dialogue with sub-second response & natural interruption handling `` `` ``) or evaluates your recorded audio clip via `gemini-3.8-flash`—scoring your **Opener Hook**, **Filler Words**, **Confidence**, and **Natural Follow-up Question**, and replying in character so you keep the conversation going past turn 1!
* Works **100% offline/without an API key** too using the pre-generated `gemini-3.8-flash-tts` audio prompts, timer, playback, and self-rating.

#### C. Progress Tracking (Both Instant & Git-Persisted)
* **Instant Tracking (Browser `localStorage`):** Daily initiation streak, average start-latency (goal: `< 3s`), scenario confidence scores (`1–5`), audio playback listen log, and JSON export/backup.
* **Long-Term KB Sync (1-Tap `[INTERVIEW_TRACK]` Export):** One button copies your session summary as a `[TRACK | Subject: Interview | Topic: Initiation - GE Opener | ...]` log so pasting into AI Studio or `KB/interview[KB]` merges your speaking progress directly into `core/Weak Areas & Mistake Radar.md` and `Journey & Mistakes`.

---

### Clean Integration Into Your Pipeline (`build-kb.yml`)
1. `distill.py` → Updates `distilled/`, `journal.json`, `Weak Areas & Mistake Radar.md`
2. `semantic.py` → Updates `semantic_graph.json` & `Semantic Synthesis.md`
3. **`audio.py` *(new, runs max 1x/day or manual dispatch)*** → Generates `2` short scripts + calls `gemini-3.8-flash-tts` (with `gemini-3.8-flash-lite-tts` fallback, `21s` pacing) → `ffmpeg` encodes to `_ai_bundles/audio/*.mp3` + writes `_ai_bundles/audio/manifest.json`
4. `build-kb.py` → Adds the **`🎙️ Audio & Interview`** tab (with the **`🗣️ Initiation Mode`** toggle + audio overview player + progress tracker) to `index.html`

Say **"Go ahead"** (and whether you want **Browser-Only Live Key Coaching** included inside the UI alongside offline mode) and I will generate the complete **`audio.py`**, updated **`build-kb.py`**, and updated **`.github/workflows/build-kb.yml`**.

---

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

```python
import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.parse
from collections import defaultdict
from datetime import date, datetime
from fnmatch import fnmatch
from pathlib import Path

OUT_DIR = Path("_ai_bundles")
COLD_DIR = OUT_DIR / "cold"
TOPICS_DIR = OUT_DIR / "topics"
PACKS_DIR = OUT_DIR / "packs"
SEMANTIC_DIR = OUT_DIR / "semantic"
AUDIO_DIR = OUT_DIR / "audio"
TRACKER_DIR = Path("tracker")
PACKS_CONFIG = Path("packs.json")
JOURNAL_PATH = TRACKER_DIR / "journal.json"
GRAPH_PATH = TRACKER_DIR / "semantic_graph.json"
AUDIO_MANIFEST_PATH = AUDIO_DIR / "manifest.json"
AUDIO_MANIFEST_TRACKER = TRACKER_DIR / "audio_manifest.json"

ALLOWED_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".py", ".ts", ".js"}
MAX_PART_BYTES = 35_000          # Fits inside Playground's URL-context browse limit
MAX_INDEX_BYTES = 30_000         # Safe ceiling for llms.txt & llms-<group>.txt shards
MAX_SEMANTIC_PACK_BYTES = 32_000
MAX_URLS_PER_PROMPT = 20         # Google AI Studio URL Context cap per prompt
MAX_RECENT_FILE_BYTES = 25_000
MAX_RECENT_TOTAL_BYTES = 34_000
MAX_RECENT_DIGEST_BYTES = 24_000
RECENT_DAYS = 14

REPO = os.environ.get("GITHUB_REPOSITORY", "inikashx-hub/ai-kb")
BRANCH = os.environ.get("GITHUB_REF_NAME", os.environ.get("KB_BRANCH", "main"))
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/{BRANCH}"
TODAY = date.today()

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
    "miscellaneous": ("miscellaneous", "Miscellaneous"),
    "misc": ("miscellaneous", "Miscellaneous"),
    "study-chats": ("miscellaneous", "Miscellaneous"),
    "general": ("miscellaneous", "Miscellaneous"),
}

def utf8_len(text: str) -> int:
    return len(text.encode("utf-8"))

def load_json_safe(p: Path, default):
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8", errors="ignore"))
        except Exception:
            pass
    return default

def get_git_recent_dates(days: int) -> dict[Path, date]:
    recent_map: dict[Path, date] = {}
    try:
        out = subprocess.check_output(
            ["git", "log", f"--since={days} days ago", "--name-only", "--format=__DATE__:%cs"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        cur_date = TODAY
        for raw_line in out.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("__DATE__:"):
                try:
                    cur_date = datetime.strptime(line[9:], "%Y-%m-%d").date()
                except ValueError:
                    cur_date = TODAY
            else:
                p = Path(line)
                if p not in recent_map:
                    recent_map[p] = cur_date
    except Exception:
        pass
    return recent_map

def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.DOTALL)
    if not match:
        return {}, text
    meta = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
    return meta, text[match.end() :]

def clean_chat_wrapper(text: str) -> str:
    return re.sub(r"^---\s*START OF FILE.*?---\s*\n+", "", text, flags=re.MULTILINE).strip()

def strip_md_noise(line: str) -> str:
    s = re.sub(r"<[^>]+>", " ", line)
    s = re.sub(r"^[#>*`\-\s]+", "", s)
    s = re.sub(r"[*`]+$", "", s)
    return " ".join(s.replace("**", "").split())

def sanitize_slug(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return slug or "general"

def prettify_label(name: str) -> str:
    s = re.sub(r"[-_]+", " ", str(name or "")).strip()
    return " ".join(
        w.upper() if w.lower() in {"kb", "ga", "rbi", "ai", "pdf", "hq"} else w.capitalize()
        for w in s.split()
    ) or "General"

def normalize_subject(raw_name: str, default_slug: str = "miscellaneous") -> tuple[str, str]:
    slug = sanitize_slug(raw_name) if raw_name else default_slug
    if slug in SUBJECT_ALIASES:
        return SUBJECT_ALIASES[slug]
    return slug, prettify_label(raw_name or default_slug)

def subject_rank_prefix(subj_slug: str) -> str:
    return SUBJECT_RANK.get(subj_slug, "50")

def make_chapter_slug(num: int, title: str) -> str:
    body_slug = sanitize_slug(title)[:32].strip("-")
    return f"ch{num:02d}-{body_slug}" if body_slug else f"ch{num:02d}"

def extract_toc_chapters(body: str) -> list[tuple[int, str]]:
    head = body[:25_000]
    raw = re.findall(
        r"\b(0?[1-9]|1\d|2[0-5])\.\s+([A-Z][A-Za-z0-9&,'/\-\s]{4,60}?)(?=\s*\(\d+\)|\s+\d{1,2}\.\s+[A-Z]|\n|$)",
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

def find_chapter_markers(line: str, known_chapters: list[tuple[int, str]] | None = None) -> list[str]:
    cleaned = strip_md_noise(line)
    if not cleaned:
        return []
    low = cleaned.lower()
    if "answer:" in low or cleaned.endswith("?") or " exam " in low:
        return []

    numbered = re.findall(r"\b(\d{1,2}\.\s+[^()\n]{3,70}\(\d+\))", cleaned)
    if numbered:
        return [n.strip()[:90] for n in numbered]

    if known_chapters:
        m_known = match_known_chapter(line, known_chapters)
        if m_known:
            return [m_known[1]]

    m_h = re.match(r"^#{1,2}\s+(.+)$", line.strip())
    if m_h:
        txt = strip_md_noise(m_h.group(1))
        if txt and txt.lower() not in {"table of contents", "contents", "index", "user", "model"}:
            return [txt[:90]]

    return []
```
