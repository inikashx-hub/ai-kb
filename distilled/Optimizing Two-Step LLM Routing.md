<!-- source-path: chats/Optimizing Two-Step LLM Routing.md -->
<!-- source-sha256: 245dda5749c1d74c19a7f19f33edee0f54b0d48313259761029329718697863d -->
<!-- distill-mode: extractive -->
<!-- distill-model: python-fallback -->

# Optimizing Two-Step LLM Routing (Distilled)

> **Source:** `chats/Optimizing Two-Step LLM Routing.md` | **Updated:** 2026-11-27 | **Engine:** `python-fallback`

---

## TL;DR (Extractive Fallback)
Key points & questions extracted from **Optimizing Two-Step LLM Routing**.

## Questions Covered
- Thinking of ways to get RAG like functionality in normal Google AI Studio instead of using API with the help of URL toggle and GitHub
- Compare method 1 and 2
- How can we optimise the method 2 for accuracy and user experience?
- Can we combine method 1 and method 2 to balance their respective weaknesses in one architecture?
- Give me a step by step guide to set up GitHub essentials for the hybrid
- Help me to fill the blanks to create repository

## Key Topics
- First, Two Crucial Rules for GitHub + URL Context
- Method 1: The "Saved Prompt + Sharded Bundles" Setup (Best for < 20 Files / Medium KBs)
- Method 2: The `llms.txt` Two-Step "Router" (True Retrieval for Large Repos)
- Method 3: GitHub Pages + "Google Search Grounding" + "URL Context" (Zero-Manual-URL Search)
- Method 4: Need Private Repos? Use AI Studio's Native GitHub Sync (or Upload Bundles)
- Watch Out for These Gotchas
- At a Glance
- The 4 Biggest Trade-Offs
- Part 1: Optimizing Accuracy (Better Retrieval, Zero Hallucinations)
- Part 2: Optimizing UX (Removing the Copy-Paste Friction)
- Copy-Paste System Instructions Template
- Always-Loaded Core Sources (Read via URL context)

## Latest Code / Snippet
```

Save and run **`flushKbSyncNow`** once more—check the **`Scanned:`**, **`KB tracked:`**, and **`ai-kb synced:`** numbers in the Execution log!

---

## User

Still no

---

## Model

Aha—I see **`English[KB]`** right there in your Drive screenshot!

That actually makes a great workflow (putting `[KB]` on a **folder** name instead of renaming every file inside it), **and** it explains why `KB tracked: 0` happened: our script was only checking `[kb]` on **filenames**, not on **folder names** like `English[KB]`.

I updated the script so **`[kb]` / `[core]` works on BOTH folder names (like `English[KB]`, `Maths[KB]`, `Formulas[core]`) AND file names**, plus it even handles plain `.md`/`.txt` files if you drop any into a `[KB]` folder.

---

### Replace Your Code in `Untitled 2.gs` with This Complete Version

```
