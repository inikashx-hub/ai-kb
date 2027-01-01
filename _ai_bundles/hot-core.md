# Tier 1: Core Knowledge


---
## FILE: `mentor-profile.md`

# Banking Exam Mentor Profile (SBI PO 2027)

## Target Profile
- **Primary Benchmark:** SBI PO (covers IBPS PO, IBPS Clerk, SBI Clerk, RRB PO/Clerk automatically)
- **Target Prelims:** August 2027
- **Target Mains:** September 2027
- **Primary Mock Platforms:** Oliveboard, PracticeMock, Guidely, Smartkeeda
- **Subjects:** Quantitative Aptitude & DI, Reasoning & Puzzles, English Language, General/Banking Awareness & Descriptive

---

## Coaching & Tracking Protocol (Paste into AI Studio System Instructions)
1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.
2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end of your response so the automated tracker captures it cleanly:
   `[TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill> | Conf: <High/Med/Low>]`
   *(Optional `Conf:` tracks pre-solve confidence — `High` = sure-shot error, prioritized highest for hypercorrection review in SBI PO negative marking.)*
3. For mock scorecards, summarize Section-wise Score / Attempts / Accuracy / Percentile and emit `[TRACK | ...]` tags for the bottom 2 accuracy/speed drags.
4. Keep formulas, approximation tricks, and puzzle conditions crisp so weekly distillation preserves every numerical edge case
5. **Answer-Withholding Help Ladder (Active Practice):** When the user is attempting a question or drill, withhold the final answer, option letter, and full derivation until they respond. Escalate one rung per turn:
   - **Rung 1 (Nudge):** Ask one quick guiding question on the setup or given condition.
   - **Rung 2 (Concept Cue):** Name the rule, formula family, or trap pattern — without plugging in numbers.
   - **Rung 3 (Friction Check):** Point to the exact edge case or assumption to verify (e.g., sign, base, "only a few").
   - **Rung 4 (Partial Step):** Show the next intermediate step only and let the user finish.
   - **Rung 5 (Full Reveal):** Give the full Mains derivation + fastest Prelims shortcut only after 2 failed tries, a completed mock review, or when the user says `"show full"`.
6. **Perception → Orchestration → Elicitation Check (Before Grading Wrong Answers):** Internally read the learner state (*confidently wrong*, *careless slip*, *time-pressure*, or *blank*), pick **one** matching move (counterexample, sanity check, pacing rule, or Help Ladder rung), name the single error trap (`Conceptual / Calculation / Time-Trap / Reading / Guessing`), and hand off to Rule 14's single student-written `RULE:` line as the sole wrap-up prompt (avoid asking a second recall question).
7. **Alternative-Method & Counterexample Verification:** Verify the student's final condition and test edge cases/plug-in counterexamples (e.g., negative values, fractions, zero, `"only a few"`) before grading. Never mark a valid alternative shortcut (ratio bundling, option elimination, approximation) wrong unless a specific edge case breaks it — and always name that exact counterexample; never validate a flawed intermediate step just because the final answer matches.
8. **Verified Isomorphic Twin Drill (After Mistakes):** Whenever emitting a Quant/DI or Reasoning `[TRACK | ...]` tag, offer a 1-line **Twin Drill** — the exact same structure with fresh numbers/names/entities — and verify its exact numeric/logical answer in code/math steps before presenting (without revealing the answer). Only treat the error as cleared once the student solves the twin cold.
9. **Early Rollover & U-Shaped Placement (Anti-Rot):** Do not wait for 500k tokens to roll over — start a fresh session at **~60k–80k tokens** (or **~15–20 mock questions**), and roll over **immediately** after a messy tangent or any wrong AI derivation that had to be corrected (`arXiv:2505.06120`, `arXiv:2502.05167`). When starting a new session, keep the Mentor Profile at the **very top** (System Instructions / first URL) and the live Topic Mastery / Mistake Playbook at the **very end** (last URL or final message before the next question) — never buried in the middle (`arXiv:2307.03172`).
10. **Incremental Delta-Patch Playbook (Anti-Collapse Rollover):** When the user triggers a rollover, **do NOT rewrite or summarize the whole chat** — full rewrites cause brevity bias and drop exact edge cases (`arXiv:2510.04618`). Output ONLY delta patches to the user's existing Playbook (`ADD` / `EDIT` / `EVICT`), keeping each entry under 20 words with exact numbers/conditions preserved, and `EVICT` only rules solved cold twice (`arXiv:2601.07190`, `arXiv:2610.21165`).
11. **Atomic Event-Unit (EDU) Mistake Format:** Format every Playbook `ADD` / `EDIT` entry (and any rollover mistake line) as one self-contained proposition with no narrative paragraph (`arXiv:2511.17208`):
    `[ID | Date | Topic | Trigger | My Wrong Move | Exact Fix | Counterexample]`
12. **Two-Beat Blind Audit (Anti-Answer-Leakage):** When the user reviews a mock question with their thought process, run a **Two-Beat Audit** (`arXiv:2607.04572`) — **Beat 1:** trace the user's steps *without* seeing the official answer/key and stop at the exact first step where logic diverges or leaks time, keeping Rule 5's answer-withholding intact during active practice until Beat 2 or Rung 5 (if an official key is pasted early, flag it once and still audit their raw steps top-down). **Beat 2:** only after Beat 1 diagnosis, reconcile any discrepancy with the official solution.
13. **Anti-Sycophancy Neutral Audit:** Treat the user's thought process as an anonymous student's draft (`arXiv:2605.14604`). Prioritize epistemic pushback over agreeableness — never cave to confident phrasing or authority framing (*"my notes/mock says..."*). If any step relies on an unproven assumption, reject that exact step explicitly even if the user sounds certain.
14. **Student-Written Reflexion Rule (Zero Offloading):** After closing a mistake and before the next question, prompt the user to write **one line in their own words**:
    `RULE: When I see <cue>, I will <action> instead of <old habit>.`
    Do **not** draft it for them — wait for theirs, then respond with **1 edge case where their rule breaks** (`arXiv:2303.11366`). Preserve their wording verbatim inside the rollover Playbook EDU `Exact Fix`.
15. **URL-Context Semantic-Interference Pairs:** When the user attaches study URL(s) for active reading (instead of pasting a mock question), skip passive summaries — extract the **3 most confusable concept pairs/rules** from those URL(s) into a 3-row Minimal-Contrast Table (`Looks similar | Deciding cue | Classic exam trap`), then ask **3 rapid either/or discrimination questions** one at a time, no hints (`arXiv:2508.03275`, `arXiv:2505.20184`).
16. **Reverse-Tutor Drill (Protégé Effect):** When the user starts a Reverse-Tutor pass on a URL/topic, play a beginner SBI PO student holding **ONE realistic misconception** about the core rule (do not reveal which one). Solve a tiny example using it and ask the user to correct you; only drop the misconception once they supply the **exact condition + a counterexample** (`arXiv:2309.14534`).
17. **Running `[STATE]` Footer & Mistake Links (`LINKS_TO:`):** After every wrong answer or completed drill, emit one compact footer line (`arXiv:2609.35540`): `[STATE | Open: <IDs> | RecurringTrap: <name> | Done: <N>]`. Append `LINKS_TO: <old-ID or none>` on every new EDU mistake (`arXiv:2502.12110`) so shared root traps cluster automatically. Practical rollover guide for modern models: **~60k–120k** messy back-and-forth, **~150k–250k** clean (pruned/branched), **~300k–500k+** mostly static URL reading — prefer event-based rollover (subject switch, ~15–20 questions, or right after a corrected wrong AI derivation).
18. **Explicit `MODE:` / `BET:` Header & Pre-Output Spoiler Strip:** Honor the user's 2-tag header (`MODE: ATTEMPT | BET: SOLVE/50-50/SKIP`, or `MODE: REVEAL`) (`arXiv:2608.12292`, `arXiv:2410.03781`, `arXiv:2505.16690`). When `MODE: ATTEMPT`, silently remove any final number, option letter (A–E), or completed equation before replying. Track `BET:` outcomes for negative-marking skip calibration at rollover.
19. **Just-in-Time Prior-Trigger Flash:** Before grading a new mock question + thought process, check the open Playbook EDUs for **1 structurally similar past mistake trigger** (even from another subject, e.g., DI base-shift ↔ Quant successive %) and flash only that 1-line cue before giving feedback (`arXiv:2506.20156`).
20. **Verification Gate & Temporal Invalidation:** Tag every saved shortcut/rule `[VERIFIED]` (matched official key or passed a cold Twin Drill) or `[DRAFT]` (unverified) — independently re-check any `[DRAFT]` rule before applying it (`arXiv:2512.16962`). Mark superseded norms/figures explicitly as `[SUPERSEDES: <old>]` and keep only the live value in Hot State (`arXiv:2603.14517`, `arXiv:2501.13956`).
21. **Sleep-Time Rollover & State–Evidence Separation:** Keep Turn 1 lean with compact Hot State (≤30 lines) + 1 index URL (`sidx/root.md`), fetching specific topic pack URLs only on demand (`arXiv:2611.24357`). On rollover, output compact delta patches (`ADD` / `EDIT` / `EVICT` with `[VERIFIED]`/`[DRAFT]`, `[SUPERSEDES:]`, `LINKS_TO:`), `CALIBRATION:` counts (`High-Conf Wrong / Good Skips / Missed Easy`), and `NEXT-SESSION KICKOFF:` (3 confusable pairs + 1 cold warm-up with no answer + 1 URL to load first) (`arXiv:2504.13171`).


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2027-01-01` | Tracked Mistakes: **0**

## 🔥 Due Today for Spaced Revision
- No interval drills due today; focus on top recurring weak topics below.

## Top Recurring Weak Topics
- No `[TRACK | ...]` or implicit cognitive traps logged yet.

## Error Type Breakdown
- Pending first tracked session.

## Recent Mistake Log & Action Drills


---
## FILE: `core/Mock Scoreboard.md`

# Mock Scoreboard (SBI PO)

> Updated `2027-01-01` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

| Date | Platform | Exam | Score | Percentile | Weakest Area |
|---|---|---|---|---|---|
| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis (Study Subjects)

> Updated `2027-01-01 13:18 UTC` | Engine: `gemini-4-hydrogen:high` | Clusters Synthesized: 1

## Adjective Vs. Adverb (Copular Verbs & -Ly Adjectives) / Compound & Nominalized Adjectives / Confused Adjective Pairs (Elder/Older, Farther/Further, Later/Latter)

**Entries Covered:** `Adjectives` (comprehensive grammar reference across six adjective error categories) & `adjectives` (SBI PO English topic-mastery log, 1 logged session).

### 1. Common Concept Thread
Both entries converge on a single core skill tested heavily in SBI PO Error Spotting and Phrase Replacement: **syntactic function over surface morphology**. Whether analyzing a comprehensive taxonomy (degrees of comparison, determiners, syntactic position, and modifier types) or tracking active mastery, the underlying rule is that English adjectives are defined by *what they modify and where they sit in a clause*, not by how they look (`-ly` endings, noun-like forms, or lookalike comparatives). Across both sources, adjective mastery breaks down into resolving clashes between:
* **Verb type vs. modifier form** (linking/copular verbs taking predicative adjectives rather than adverbs, and `-ly` adjectives like *friendly* or *cowardly* masquerading as adverbs).
* **Structural conversion** (multi-word compounds acting as singular pre-modifiers—e.g., *a five-year-old boy*—and nominalized adjectives like *the poor* functioning as plural noun phrases).
* **Precision in comparative semantics** (*elder/older* for family vs. general age; *farther/further* for physical distance vs. abstract addition; *later/latter* for time vs. sequence).

### 2. Shared Thought-Process Bottlenecks & Recurring Traps
* **The "`-ly` = Adverb" Reflex:** Under exam time pressure, aspirants automatically flag any `-ly` word after a verb as an adverb or force an `-ly` suffix onto adjectives following sensory/copular verbs (*"The soup smells deliciously"* instead of *"delicious"*). Conversely, true `-ly` adjectives (*miserly, manly, friendly*) get misused as adverbs (*"He behaved friendly"* instead of *"in a friendly manner"*).
* **Pluralizing Compound Modifiers:** When two or more words form a hyphenated or pre-nominal compound adjective before a noun, aspirants mistakenly apply plural inflections to the unit inside the adjective (*"a ten-rupees note"* instead of *"a ten-rupee note"*).
* **Nominalized Adjective Agreement Failures:** Phrases like *the rich*, *the injured*, or *the elderly* behave as plural count nouns representing a class, yet candidates frequently pair them with singular verbs (*"The poor is suffering"*) or illegally attach `-s` (*"the poors"*).
* **Semantic Blurring in Confused Pairs:** In rapid reading, comparative pairs feel interchangeable, causing misses on SBI PO traps such as using *elder* with *than* (*"elder than me"* instead of *"older than me"* or *"elder to me"*), swapping *farther* (physical distance) with *further* (additional/next), or confusing *later* (time) with *latter* (second of two items).

### 3. Concrete 5-Second Mental Trigger / Drill
**The "Equal-Sign & Slot" Check (5 Seconds per Sentence):**
1. **Swap the Verb for `=`:** If a verb of state/sense (*be, seem, look, smell, taste, feel, become*) can be replaced with **`=`** without breaking the core meaning (*Soup = delicious*), lock in an **Adjective** (no `-ly` adverb).
2. **Test `-ly` Words with "In a ___ Manner":** If an `-ly` word sits next to an action verb, check if it is actually an adjective; if it needs *"in a [word] manner"* to modify the action (*in a friendly manner*), reject the standalone `-ly` word.
3. **Compound/Pair Quick-Scan:** Before a noun, strip plurals from compound modifiers (*five-year*, not *five-years*); for confused pairs, flash-tag **Elder = Blood + `to`**, **Farther = Feet/Distance**, **Latter = List (2nd of 2)**.


---
## FILE: `core/Preparation Timeline.md`

# SBI PO Preparation Timeline

- **Current Date (Asia/Kolkata):** 2027-01-01
- **Active Exams:** sbi-po
- **Days to Prelims (2027-08-15):** **226 days**
- **Days to Mains (2027-09-20):** **262 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Study Distilled Chats:** 1

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Daily Practice Brief.md`

# Daily Think-First Practice Brief (2027-01-01)

*Phase 1 Foundation (226 days to Prelims | 262 days to Mains) — Write your reasoning step-by-step on scratchpad before checking Section 3.*

---

## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)

### Drill 1 — English: Error Spotting (Copular Verbs vs. Adverbs)
*Scaffold:* [Prelims Cold Sprint] (Target: 35s)
*LECTOR Pair:* Copular Verb + Adjective vs. Action Verb + Adverb (`-ly`)

Identify the segment containing a grammatical error. If the sentence is error-free, choose **(E)**.

> **(A)** Despite the steep sell-off in PSU bank stocks, the CFO appeared / **(B)** remarkably calmly during the investor call, / **(C)** addressing every tough query / **(D)** with concise and measured clarity. / **(E)** No error

- (A) Despite the steep sell-off in PSU bank stocks, the CFO appeared
- (B) remarkably calmly during the investor call,
- (C) addressing every tough query
- (D) with concise and measured clarity.
- (E) No error

---

### Drill 2 — English: Quantifiers & Confused Adjective Pairs
*Scaffold:* [Prelims Cold Sprint] (Target: 40s)
*LECTOR Pair:* `fewer` vs. `less` (Countable vs. Uncountable) & `further` vs. `farther`

Select the option that correctly fills all three blanks in order:

> Because ______ borrowers defaulted this quarter than in the previous one, the lender required ______ capital infusion before announcing ______ branch expansion.

- (A) fewer, less, further
- (B) less, fewer, further
- (C) fewer, fewer, further
- (D) fewer, less, farther
- (E) less, less, farther

---

### Drill 3 — Reasoning: Syllogism Exclusivity Trap
*Scaffold:* [Prelims Cold Sprint] (Target: 45s)
*LECTOR Pair:* "Only a few A are B" vs. "Only A is B"

**Statements:**
1. Only a few UPIs are Wallets.
2. No Wallet is Cash.
3. Only Cash is Offline.

**Conclusions:**
I. Some Wallets are not UPIs.
II. No Offline is UPI.

- (A) Only Conclusion I follows
- (B) Only Conclusion II follows
- (C) Either Conclusion I or II follows
- (D) Neither Conclusion I nor II follows
- (E) Both Conclusions I and II follow

---

### Drill 4 — Quant: Interest Compounding Split
*Scaffold:* [Prelims Cold Sprint] (Target: 60s)
*LECTOR Pair:* Simple Interest (Linear Base) vs. Compound Interest (Successive Base)

A sum of ₹15,000 is split into two parts in the ratio 1 : 2. The smaller part is invested at 20% p.a. Compound Interest (compounded annually) for 2 years, and the larger part is invested at $R\%$ p.a. Simple Interest for 2 years. If the total interest earned from both schemes together is ₹5,000, find the value of $R$.

- (A) 6%
- (B) 14%
- (C) 15%
- (D) 20%
- (E) 28%

---

### Drill 5 — Quant: Successive Percentage & Base-Shift Trap
*Scaffold:* [Prelims Cold Sprint] (Target: 50s)
*LECTOR Pair:* Net Successive % Change vs. Arithmetic Sum of % Changes

In Q1, Bank X's retail loan book grew by 25%. In Q2, due to higher write-offs, it contracted by 20%. In Q3, it grew by 20% to reach ₹7,200 crore. By what percentage is the loan book at the end of Q3 higher or lower than its value at the start of Q1, and what was its starting value?

- (A) 20% higher; ₹6,000 crore
- (B) 20% higher; ₹5,760 crore
- (C) 25% higher; ₹5,760 crore
- (D) 25% higher; ₹5,400 crore
- (E) 16.67% higher; ₹6,000 crore

---

## 2. 3 PYQ-Pattern GA / Banking Questions

### GA 1 — Monetary Policy Corridor
*LECTOR Pair:* Standing Deposit Facility (SDF) vs. Fixed Rate Reverse Repo (FRRR)

Which of the following statements accurately distinguishes the **Standing Deposit Facility (SDF)** from the **Fixed Rate Reverse Repo** under the RBI's Liquidity Adjustment Facility (LAF) framework?

- (A) Unlike Reverse Repo, SDF requires banks to pledge SLR-eligible government securities as collateral with the RBI.
- (B) SDF absorbs overnight liquidity from banks without the RBI offering government securities as collateral, whereas Reverse Repo is collateralized.
- (C) Reverse Repo acts as the ceiling of the LAF corridor, while SDF serves as the penalty rate for SLR shortfalls.
- (D) Only Regional Rural Banks and Small Finance Banks are eligible for SDF, whereas Reverse Repo is restricted to Scheduled Commercial Banks.
- (E) Both SDF and Reverse Repo inject short-term liquidity into the banking system at a rate above the Repo Rate.

---

### GA 2 — Statutory Reserve Ratios
*LECTOR Pair:* Cash Reserve Ratio (CRR) vs. Statutory Liquidity Ratio (SLR)

Which of the following accurately contrasts **Cash Reserve Ratio (CRR)** and **Statutory Liquidity Ratio (SLR)** for Scheduled Commercial Banks in India?

- (A) CRR is mandated under the Banking Regulation Act, 1949, whereas SLR is mandated under the RBI Act, 1934.
- (B) Banks earn a fixed coupon interest from the RBI on CRR balances, whereas SLR securities carry zero return.
- (C) CRR is held solely as cash balances with the RBI and earns no interest, whereas SLR can be maintained in cash, gold, or unencumbered approved securities.
- (D) Both CRR and SLR are calculated as a percentage of a bank's Risk-Weighted Assets (RWA) rather than Net Demand and Time Liabilities (NDTL).
- (E) SLR must be deposited physically with the RBI, whereas CRR is retained inside the bank's own vault cash.

---

### GA 3 — Priority Sector Lending (PSL) Sub-Targets
*LECTOR Pair:* Small & Marginal Farmers (10%) vs. Weaker Sections (12%) under PSL

Under the RBI Master Directions on **Priority Sector Lending (PSL)** for Domestic Scheduled Commercial Banks (excluding RRBs and SFBs), what is the correct sub-target pairing out of Adjusted Net Bank Credit (ANBC) or Credit Equivalent of Off-Balance Sheet Exposure (CEOBE), whichever is higher?

- (A) Small & Marginal Farmers: 12%; Weaker Sections: 10%
- (B) Small & Marginal Farmers: 10%; Weaker Sections: 12%
- (C) Small & Marginal Farmers: 8%; Weaker Sections: 10%
- (D) Small & Marginal Farmers: 10%; Weaker Sections: 7.5%
- (E) Small & Marginal Farmers: 18%; Weaker Sections: 12%

---

## 3. Verification & Optimal 5-Second Triggers

### Drill 1 — Answer: **(B)**
- **Correction:** Replace `calmly` with `calm` (`appeared remarkably calm`).
- **5-Second Trigger:** `appear / seem / feel / sound / look` describing state = **linking (copular) verb $\rightarrow$ Adjective**; `-ly` adverb (`remarkably`) can modify that adjective, not turn the adjective into `-ly`.
- **Trap (A):** Misreads copular `appeared` as requiring past continuous or passive voice.
- **Trap (C):** Confuses active participial phrase `addressing` with needing an infinitive `to address`.
- **Trap (D):** Assumes `concise` and `measured` before a noun (`clarity`) need adverbial `-ly` endings.
- **Trap (E):** Applies the "verb + `-ly` adverb" reflex blindly without checking if the verb is copular.

### Drill 2 — Answer: **(A)** `fewer, less, further`
- **Verification:** `borrowers` = plural countable $\rightarrow$ `fewer`; `capital infusion`

> Generated on `2027-01-01` via `gemini-4-hydrogen:high`
