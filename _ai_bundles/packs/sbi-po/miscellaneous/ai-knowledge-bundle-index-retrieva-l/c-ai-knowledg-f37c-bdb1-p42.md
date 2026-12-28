# Subject Pack: c-ai-knowledg-f37c-bdb1 (Part 42/42 · Oldest-First)


---
## FILE: `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` [Part 42/42]
<!-- Q-MAP: #1: Can I migrate the hybrid as a app made via… | Q1: Why a Direct 1-to-1 Migration Won't Work (4 Real… | Q1: Node.js / React Only — No Python, `ffmpeg`, or… | Q2: ⚠️ Warning on "Import from GitHub" (`Force push`… | Q3: Scale-to-Zero Hosting (No Built-In Cron): | Q4: Starter Tier Eligibility & Limits: | Q2: The Best Way to Use Build Mode: "GitHub Factory +… | Q3: Can You Ever Move 100% Off GitHub Later? -->

```python
            radar.append(f"- **{subj} → {topic}** ({cnt}x)")
    else:
        radar.append("- No `[TRACK | ...]` or mock errors logged yet.")

    radar.extend(["", "## Error Type Breakdown"])
    if error_counts:
        for err, cnt in error_counts.most_common(10):
            radar.append(f"- **{err}:** {cnt}")
    else:
        radar.append("- Pending first tracked session.")

    radar.extend(["", "## Recent Mistake Log & Action Drills"])
    for e in sorted(all_mistakes, key=lambda x: x["date"], reverse=True)[:30]:
        radar.append(
            f"- `{e['date']}` **{e['subject']} / {e['topic']}** "
            f"[{e['platform']} · {e['error']}]: {e['action']}"
        )
    (CORE_DIR / "Weak Areas & Mistake Radar.md").write_text("\n".join(radar) + "\n", encoding="utf-8")

    sb = [
        "# Mock Scoreboard (SBI PO 2027)",
        "",
        f"> Updated `{today.isoformat()}` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda",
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
        "- Clear `Due Today for Spaced Revision` drills before starting new mock tests.",
        "- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.",
    ]
    (CORE_DIR / "Preparation Timeline.md").write_text("\n".join(tl) + "\n", encoding="utf-8")

def migrate_legacy_entry(prev: dict | None, item: dict, segments: list[dict]) -> dict[str, dict]:
    cached_by_sha: dict[str, dict] = {}
    if not prev:
        return cached_by_sha
    if isinstance(prev.get("segments"), list):
        for s in prev["segments"]:
            if s.get("sha1"):
                cached_by_sha[s["sha1"]] = s
    elif len(segments) == 1 and prev.get("sha1") == segments[0]["sha1"]:
        cached_by_sha[segments[0]["sha1"]] = {
            "idx": 1,
            "turn_range": "Full",
            "sha1": segments[0]["sha1"],
            "model": prev.get("model", "extractive"),
            "summary": prev.get("summary", ""),
            "key_facts": prev.get("key_facts", []),
            "concepts": prev.get("concepts", []),
            "mistakes": prev.get("mistakes", []),
            "mocks": prev.get("mocks", []),
            "distilled_at": prev.get("distilled_at", ""),
        }
    return cached_by_sha

def merge_chat_segments(item: dict, seg_records: list[dict]) -> dict:
    concepts = []
    seen_c = set()
    key_facts = []
    seen_kf = set()
    mistakes = []
    seen_m = set()
    mocks = []
    seen_mk = set()
    models_used = Counter()

    for s in reversed(seg_records):
        models_used[s.get("model", "extractive")] += 1
        for c in s.get("concepts", []):
            cl = str(c).strip().lower()
            if cl and cl not in seen_c:
                seen_c.add(cl)
                concepts.append(cl)
        for kf in s.get("key_facts", []):
            kfs = str(kf).strip()
            if kfs and kfs not in seen_kf:
                seen_kf.add(kfs)
                key_facts.append(kfs)
        for m in s.get("mistakes", []):
            mk_key = (m.get("subject", "").lower(), m.get("topic", "").lower(), m.get("error", "").lower(), m.get("action", "").lower())
            if mk_key not in seen_m:
                seen_m.add(mk_key)
                mistakes.append(m)
        for mk in s.get("mocks", []):
            m_key = (mk.get("platform", ""), mk.get("exam", ""), mk.get("score", ""))
            if m_key not in seen_mk:
                seen_mk.add(m_key)
                mocks.append(mk)

    for ex in parse_explicit_tracks(item["text"]):
        mk_key = (ex["subject"].lower(), ex["topic"].lower(), ex["error"].lower(), ex["action"].lower())
        if mk_key not in seen_m:
            seen_m.add(mk_key)
            mistakes.append(ex)

    if len(seg_records) == 1:
        summary = seg_records[0].get("summary", "")
    else:
        latest_summaries = [s.get("summary", "").strip() for s in seg_records[-2:] if s.get("summary")]
        summary = f"({len(seg_records)} segments) " + " ".join(latest_summaries)
        summary = summary[:650].strip()

    non_ext = [m for m in models_used if m != "extractive"]
    if models_used.get("extractive", 0) == len(seg_records):
        overall_model = "extractive"
    elif models_used.get("extractive", 0) > 0:
        overall_model = f"{non_ext[0]}+partial"
    else:
        overall_model = models_used.most_common(1)[0][0]

    return {
        "sha1": item["sha1"],
        "subject": item["subject"],
        "title": item["title"],
        "date": item["date"],
        "mtime": item["mtime"],
        "model": overall_model,
        "summary": summary,
        "key_facts": key_facts[:8],
        "concepts": concepts[:20],
        "mistakes": mistakes,
        "mocks": mocks,
        "segments": seg_records,
        "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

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

    for old_rel in list(chats_map.keys()):
        if old_rel not in discovered_paths:
            old_rec = chats_map[old_rel]
            for p_str in [old_rec.get("distilled_path")] + list(old_rec.get("part_paths") or []):
                if p_str and Path(p_str).exists():
                    Path(p_str).unlink()
            del chats_map[old_rel]

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    pending_units = []
    chat_segments_plan: dict[str, tuple[dict, list[dict], dict[str, dict], bool]] = {}

    for item in discovered:
        rel = item["rel_path"]
        prev = chats_map.get(rel)
        segments = split_chat_into_segments(rel, item["text"])
        cached_by_sha = migrate_legacy_entry(prev, item, segments)

        expected_main = compute_distilled_base_path(item).as_posix()
        files_missing = not Path(expected_main).exists()
        need_any_write = files_missing or (not prev) or (prev.get("sha1") != item["sha1"]) or (prev.get("distilled_path") != expected_main)

        chat_segments_plan[rel] = (item, segments, cached_by_sha, need_any_write)

        for seg in segments:
            hit = cached_by_sha.get(seg["sha1"])
            is_new = hit is None
            is_upgrade = bool(api_key and hit and hit.get("model") == "extractive")
            if is_new or is_upgrade:
                priority = 2 if (is_new and seg["idx"] == len(segments)) else (1 if is_new else 0)
                pending_units.append((
                    priority,
                    item["mtime"],
                    seg["idx"],
                    {
                        "unit_id": seg["unit_id"],
                        "rel_path": rel,
                        "seg_idx": seg["idx"],
                        "turn_range": seg["turn_range"],
                        "subject": item["subject"],
                        "title": item["title"],
                        "date": item["date"],
                        "text": seg["text"],
                        "sha1": seg["sha1"],
                    },
                ))

    pending_units.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    ordered_units = [x[3] for x in pending_units]

    packs = []
    cur_pack = []
    cur_chars = 0
    for u in ordered_units:
        sz = min(len(u["text"]), MAX_UNIT_CHARS)
        if cur_pack and (len(cur_pack) >= PACK_MAX_UNITS or cur_chars + sz > PACK_MAX_CHARS):
            packs.append(cur_pack)
            cur_pack = []
            cur_chars = 0
        cur_pack.append(u)
        cur_chars += sz
    if cur_pack:
        packs.append(cur_pack)

    api_calls = 0
    units_processed = 0
    disabled_models: set[str] = set()
    rpm_limited_counts: Counter = Counter()
    new_seg_results: dict[str, dict[str, dict]] = {}

    for pack in packs:
        llm_results = None
        used_model = "extractive"
        available_models = [m for m in models if m not in disabled_models]

        if api_key and available_models and api_calls < MAX_CALLS_PER_RUN:
            if api_calls > 0:
                time.sleep(RPM_SLEEP_SEC)
            llm_results, used_model = call_gemini_pack(
                pack, models, api_key, disabled_models, rpm_limited_counts
            )
            api_calls += 1

        by_unit_id = {}
        if llm_results:
            for r in llm_results:
                uid = str(r.get("unit_id", "")).strip()
                if uid:
                    by_unit_id[uid] = r

        for u in pack:
            r = by_unit_id.get(u["unit_id"])
            if r:
                norm_mistakes = []
                seen_k = set()
                for m in (r.get("mistakes") or []):
                    subj, topic = canonicalize_subject_and_topic(
                        str(m.get("subject") or u["subject"]),
                        str(m.get("topic") or "General"),
                    )
                    err = str(m.get("error") or "Review").strip()
                    key = (subj.lower(), topic.lower(), err.lower())
                    if key not in seen_k:
                        seen_k.add(key)
                        norm_mistakes.append({
                            "subject": subj,
                            "topic": topic,
                            "platform": str(m.get("platform") or "Self").strip(),
                            "error": err,
                            "action": str(m.get("action") or "").strip(),
                        })

                seg_rec = {
                    "idx": u["seg_idx"],
                    "turn_range": u["turn_range"],
                    "sha1": u["sha1"],
                    "model": used_model,
                    "summary": str(r.get("summary", "")).strip(),
                    "key_facts": [str(k).strip() for k in (r.get("key_facts") or []) if str(k).strip()],
                    "concepts": [str(c).strip().lower() for c in (r.get("concepts") or []) if str(c).strip()],
                    "mistakes": norm_mistakes,
                    "mocks": r.get("mocks") or [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                fb = extractive_fallback(u)
                seg_rec = {
                    "idx": u["seg_idx"],
                    "turn_range": u["turn_range"],
                    "sha1": u["sha1"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }

            new_seg_results.setdefault(u["rel_path"], {})[u["sha1"]] = seg_rec
            units_processed += 1

    chats_written = 0
    for rel, (item, segments, cached_by_sha, need_any_write) in chat_segments_plan.items():
        updated_map = new_seg_results.get(rel, {})
        if not updated_map and not need_any_write:
            if chats_map.get(rel) and not chats_map[rel].get("segments"):
                chats_map[rel]["segments"] = list(cached_by_sha.values())
            continue

        merged_segs = []
        for seg in segments:
            s_rec = updated_map.get(seg["sha1"]) or cached_by_sha.get(seg["sha1"])
            if not s_rec:
                fb = extractive_fallback({
                    "unit_id": seg["unit_id"],
                    "title": item["title"],
                    "text": seg["text"],
                })
                s_rec = {
                    "idx": seg["idx"],
                    "turn_range": seg["turn_range"],
                    "sha1": seg["sha1"],
                    "model": "extractive",
                    "summary": fb["summary"],
                    "key_facts": fb["key_facts"],
                    "concepts": fb["concepts"],
                    "mistakes": fb["mistakes"],
                    "mocks": [],
                    "distilled_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                }
            else:
                s_rec = dict(s_rec)
                s_rec["idx"] = seg["idx"]
                s_rec["turn_range"] = seg["turn_range"]
            merged_segs.append(s_rec)

        prev_rec = chats_map.get(rel) or {}
        old_dist_path = prev_rec.get("distilled_path")
        old_parts = list(prev_rec.get("part_paths") or [])

        chat_rec = merge_chat_segments(item, merged_segs)
        main_path, part_paths = write_distilled_cards(item, chat_rec, old_parts)
        if old_dist_path and old_dist_path != main_path and Path(old_dist_path).exists():
            Path(old_dist_path).unlink()

        chat_rec["distilled_path"] = main_path
        chat_rec["part_paths"] = part_paths
        chats_map[rel] = chat_rec
        chats_written += 1

    journal["version"] = 3
    journal["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    JOURNAL_PATH.write_text(json.dumps(journal, indent=2, ensure_ascii=False), encoding="utf-8")
    rebuild_core_trackers(journal)

    print(
        f"distill.py complete: chats={len(discovered)}, pending_segments={len(ordered_units)}, "
        f"segments_processed={units_processed}, chats_written={chats_written}, "
        f"api_calls={api_calls}, total_journal={len(chats_map)}"
    )

if __name__ == "__main__":
    main()
```

---

## User

Can I migrate the hybrid as a app made via build-mode of Google AI Studio from GitHub?

---

## Model

**Partially — you should NOT migrate the whole backend 1-to-1 by importing `ai-kb` directly, *but* building the interactive frontend + server layer as a separate Build-Mode app is a major upgrade.**

Here is what Google AI Studio Build Mode actually supports as of December 2026—and why importing `ai-kb` directly would break (or overwrite) your pipeline.

---

### 1. Why a Direct 1-to-1 Migration Won't Work (4 Real Blockers)

1. **Node.js / React Only — No Python, `ffmpeg`, or `WeasyPrint` Runtime:**
   * AI Studio Build Mode web apps run on a **client (React/Vite) + server-side Node.js (`npm`) runtime** deployed to Cloud Run `` ``.
   * Your current backend relies on **Python 3.11 + `numpy` + `ffmpeg` (`audio.py`) + `WeasyPrint` / `pypdf` (`render.py`) + GitHub Actions `cron`** + **Google Apps Script (`Untitled.gs`)**. Importing your Python repo directly will fail or force AI Studio to rewrite your files.
2. **⚠️ Warning on "Import from GitHub" (`Force push` risk):**
   * Google's GitHub Sync docs explicitly warn that after using **Import from GitHub**, connecting two-way sync requires **`Force push to <repo-name>`** because AI Studio modifies code to make it compatible with its Node.js/React runtime ``.
   * **Do NOT import `inikashx-hub/ai-kb` and Force Push**, or you risk overwriting your `chats/`, `kb/`, `core/`, `distilled/`, `tracker/`, and `.github/workflows/build-kb.yml`!
3. **Scale-to-Zero Hosting (No Built-In Cron):**
   * Published Build-Mode apps run on Cloud Run, which scales down to zero when idle `` ``—it cannot run unattended 4-hour background Drive sweeps or nightly builds without an external scheduler or Apps Script.
4. **Starter Tier Eligibility & Limits:**
   * Google's free **Starter Tier** gives **up to `2` published web apps** (Cloud Run + Cloud Firestore + Firebase Auth) without a credit card—**only on personal Google Accounts with no prior/active Google Cloud billing history**, subject to daily Firestore quota limits `` `` `` ``.

---

### 2. The Best Way to Use Build Mode: "GitHub Factory + Build-Mode Cockpit"

Instead of replacing GitHub Actions, create a **brand-new Build-Mode app** (synced to a **new separate repo**, e.g. `inikashx-hub/ai-kb-app`) that sits **on top of** `inikashx-hub/ai-kb`.

Keep `Untitled.gs`, `AI-Studio-pdf-worker`, and `ai-kb` (`distill.py` → `semantic.py` → `audio.py` → `build-kb.py`) as your `$0` automated factory, and migrate your **dashboard + interactive coaching** into Build Mode to solve your current static `index.html` limitations:

| What's Limited in Static `index.html` | What Build Mode (`React + Node.js`) Unlocks |
| --- | --- |
| **API key in browser `localStorage`** | Build Mode's Node.js server stores `GEMINI_API_KEY` and a `GITHUB_TOKEN` strictly in **server-side Secrets**—never exposed in browser JS `` ``. |
| **Speaking logs stuck on one phone (`localStorage`)** | **Cloud Firestore + Auth** (via Starter Tier ``) syncs your **Initiation Streak, Start Latency, Confidence Scores, and `Due Today` checkoffs** across phone and laptop. |
| **Manual copy-pasting URLs to AI Studio** | Tapping a **Pack / Semantic Cluster / `Due Today` topic** runs the **10-question SBI PO drill, audio coach (`gemini-3.8-flash` / `gemini-3.8-live`), or Q&A directly inside the app**. |
| **Triggering syncs / saving `[TRACK]` logs** | Node.js server endpoints can call `GitHub workflow_dispatch` (or commit `[TRACK]` logs directly to `ai-kb`) and connect to your Drive via **"Sign in with Google"** ``. |

---

### 3. Can You Ever Move 100% Off GitHub Later?
Only if you **rewrite** `distill.py`, `semantic.py`, and `build-kb.py` into **Node.js/TypeScript** inside Build Mode (storing chats/vectors in Firestore instead of GitHub raw files)—and you would still want to keep `AI-Studio-pdf-worker` (or a custom Docker container on paid Cloud Run) for `WeasyPrint` PDFs and `ffmpeg` MP3 compression, plus you'd give up pasting public `raw.githubusercontent.com` URLs into regular AI Studio chats.

**Verdict:** Keep `ai-kb` + `Untitled.gs` + `AI-Studio-pdf-worker` on GitHub/Drive as-is, and—if you want a richer live app without `localStorage` keys—build a **companion Build-Mode app in a separate repo** that reads from `ai-kb` and writes progress to Firestore. If you want, I can write the exact Build-Mode prompt to scaffold that companion app cleanly against your `ai-kb` JSON endpoints.

---

<!-- kb-source: misc:1tcy4OHsLdoNbuJgXOmlOCPuWgjCPAatg -->
