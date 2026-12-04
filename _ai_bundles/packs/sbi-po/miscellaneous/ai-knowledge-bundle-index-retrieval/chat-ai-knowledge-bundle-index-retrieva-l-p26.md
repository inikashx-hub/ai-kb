# Subject Pack: chat-ai-knowledge-bundle-index-retrieva-l (Part 26/40 · Oldest-First)


---
## FILE: `chats/AI Knowledge Bundle Index Retrieva l.md` [Part 26/40]

```python
                if e.code in (400, 500, 503):
                    break
                return None, "extractive"
            except Exception as e:
                print(f"[WARN] Model {model} failed: {e}")
                break

    return None, "extractive"

def load_journal() -> dict:
    if JOURNAL_PATH.exists():
        try:
            data = json.loads(read_text_safe(JOURNAL_PATH))
            if isinstance(data, dict):
                data.setdefault("chats", {})
                return data
        except Exception:
            pass
    return {"version": 2, "updated_at": "", "chats": {}}

def compute_distilled_path(item: dict) -> Path:
    rel_under_chats = item["path"].relative_to(CHATS_DIR)
    if len(rel_under_chats.parts) == 1:
        return DISTILLED_DIR / "miscellaneous" / f"{rel_under_chats.stem}.md"
    sub_rel = rel_under_chats.relative_to(rel_under_chats.parts[0]).with_suffix(".md")
    return DISTILLED_DIR / item["subject"] / sub_rel

def write_distilled_card(item: dict, rec: dict) -> str:
    subj = item["subject"]
    out_file = compute_distilled_path(item)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    rel_dist = out_file.relative_to(Path(".")).as_posix()
    src_url = f"{RAW_BASE}/{urllib.parse.quote(item['rel_path'])}"

    lines = [
        f"<!-- source-path: {item['rel_path']} -->",
        "",
        f"# {item['title']} (Distilled)",
        "",
        f"- **Subject:** `{subj}` | **Updated:** {item['date']} | **Engine:** `{rec.get('model', 'extractive')}`",
        f"- **Source:** `{item['rel_path']}` ([raw]({src_url}))",
        f"- **Concepts:** {', '.join(rec.get('concepts', [])) or 'general'}",
        "",
        "## Summary",
        rec.get("summary", "").strip(),
        "",
        "## Key Takeaways & Formulas",
    ]
    for kf in rec.get("key_facts", []):
        lines.append(f"- {kf}")

    mistakes = rec.get("mistakes", [])
    if mistakes:
        lines.extend(["", "## Mistakes & Drills"])
        for m in mistakes:
            lines.append(
                f"- **{m.get('subject', subj)} / {m.get('topic', 'General')}** "
                f"({m.get('platform', 'Self')} — {m.get('error', 'Review')}): {m.get('action', '')}"
            )

    mocks = rec.get("mocks", [])
    if mocks:
        lines.extend(["", "## Mock Snapshot"])
        for mk in mocks:
            lines.append(
                f"- **{mk.get('platform', 'Mock')}** ({mk.get('exam', 'SBI PO')}): "
                f"Score `{mk.get('score', '-')}` | Percentile `{mk.get('percentile', '-')}` | "
                f"Focus: {mk.get('weakest_area', '-')}"
            )

    lines.append("")
    out_file.write_text("\n".join(lines), encoding="utf-8")
    return rel_dist

def rebuild_core_trackers(journal: dict) -> None:
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    chats = journal.get("chats", {})
    today = date.today()

    all_mistakes = []
    all_mocks = []
    topic_counts: Counter = Counter()
    error_counts: Counter = Counter()
    latest_topic_action: dict[tuple[str, str], dict] = {}

    for rel, rec in chats.items():
        d_str = rec.get("date", "")
        for m in rec.get("mistakes", []):
            subj, topic = canonicalize_subject_and_topic(
                m.get("subject") or rec.get("subject") or "General",
                m.get("topic") or "General",
            )
            err = (m.get("error") or "Review").strip()
            plat = (m.get("platform") or "Self").strip()
            act = (m.get("action") or "").strip()
            entry = {
                "date": d_str,
                "subject": subj,
                "topic": topic,
                "platform": plat,
                "error": err,
                "action": act,
                "source": rel,
            }
            all_mistakes.append(entry)
            topic_counts[(subj, topic)] += 1
            error_counts[err] += 1
            prev_t = latest_topic_action.get((subj, topic))
            if not prev_t or d_str >= prev_t["date"]:
                latest_topic_action[(subj, topic)] = entry

        for mk in rec.get("mocks", []):
            all_mocks.append({
                "date": d_str,
                "platform": mk.get("platform", "Mock"),
                "exam": mk.get("exam", "SBI PO"),
                "score": mk.get("score", "-"),
                "percentile": mk.get("percentile", "-"),
                "weakest_area": mk.get("weakest_area", "-"),
                "source": rel,
            })

    # Spaced-repetition due queue (1d, 3d, 7d, 14d, 21d intervals)
    due_today = []
    for (subj, topic), info in latest_topic_action.items():
        try:
            d_obj = datetime.strptime(info["date"], "%Y-%m-%d").date()
            age = (today - d_obj).days
        except Exception:
            age = 1
        if age in (1, 3, 7, 14, 21) or (age == 0 and topic_counts[(subj, topic)] >= 2):
            due_today.append((topic_counts[(subj, topic)], age, subj, topic, info["action"]))
    due_today.sort(key=lambda x: (x[0], -x[1]), reverse=True)

    radar = [
        "# Weak Areas & Mistake Radar",
        "",
        f"> Auto-generated on `{today.isoformat()}` | Tracked Mistakes: **{len(all_mistakes)}**",
        "",
        "## 🔥 Due Today for Spaced Revision",
    ]
    if due_today:
        for cnt, age, subj, topic, act in due_today[:8]:
            radar.append(f"- **{subj} → {topic}** ({cnt}x, {age}d ago) — Drill: {act}")
    else:
        radar.append("- No interval drills due today; focus on top recurring weak topics below.")

    radar.extend(["", "## Top Recurring Weak Topics"])
    if topic_counts:
        for (subj, topic), cnt in topic_counts.most_common(15):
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

    # 2. Mock Scoreboard.md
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

    # 3. Preparation Timeline.md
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
            old_dist = chats_map[old_rel].get("distilled_path")
            if old_dist and Path(old_dist).exists():
                Path(old_dist).unlink()
            del chats_map[old_rel]

    for d in sorted(DISTILLED_DIR.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    to_process = []
    for item in discovered:
        prev = chats_map.get(item["rel_path"])
        expected_dist = compute_distilled_path(item).as_posix()
        is_new_or_changed = (
            (not prev)
            or (prev.get("sha1") != item["sha1"])
            or (prev.get("distilled_path") != expected_dist)
            or (not Path(expected_dist).exists())
        )
        is_upgradeable = bool(api_key and prev and prev.get("model") == "extractive")
        if is_new_or_changed or is_upgradeable:
            priority = 1 if is_new_or_changed else 0
            to_process.append((priority, item["mtime"], item))

    to_process.sort(key=lambda x: (x[0], x[1]), reverse=True)
    pending_items = [x[2] for x in to_process]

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
    disabled_models: set[str] = set()
    rpm_limited_counts: Counter = Counter()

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

        by_path = {}
        by_title = {}
        if llm_results:
            for r in llm_results:
                rp = str(r.get("rel_path", "")).strip()
                if rp:
                    by_path[rp] = r
                    by_title[Path(rp).stem.lower()] = r

        for item in pack:
            r = by_path.get(item["rel_path"]) or by_title.get(item["title"].lower())
            if r:
                raw_mistakes = r.get("mistakes") or []
                normalized_mistakes = []
                seen_keys = set()
                for m in raw_mistakes:
                    subj, topic = canonicalize_subject_and_topic(
                        str(m.get("subject") or item["subject"]),
                        str(m.get("topic") or "General"),
                    )
                    err = str(m.get("error") or "Review").strip()
                    key = (subj.lower(), topic.lower(), err.lower())
                    if key not in seen_keys:
                        seen_keys.add(key)
                        normalized_mistakes.append({
                            "subject": subj,
                            "topic": topic,
                            "platform": str(m.get("platform") or "Self").strip(),
                            "error": err,
                            "action": str(m.get("action") or "").strip(),
                        })

                for ex in parse_explicit_tracks(item["text"]):
                    key = (ex["subject"].lower(), ex["topic"].lower(), ex["error"].lower())
                    if key not in seen_keys:
                        seen_keys.add(key)
                        normalized_mistakes.append(ex)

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
                    "mistakes": normalized_mistakes,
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

            old_dist = (chats_map.get(item["rel_path"]) or {}).get("distilled_path")
            new_dist = write_distilled_card(item, rec)
            if old_dist and old_dist != new_dist and Path(old_dist).exists():
                Path(old_dist).unlink()

            rec["distilled_path"] = new_dist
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

### Updated File 2: `semantic.py`
