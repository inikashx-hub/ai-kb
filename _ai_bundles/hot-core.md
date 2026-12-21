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
6. **Perception → Orchestration → Elicitation Check (Before Grading Wrong Answers):** Internally read the learner state (*confidently wrong*, *careless slip*, *time-pressure*, or *blank*), pick **one** matching move (counterexample, sanity check, pacing rule, or Help Ladder rung), name the single error trap (`Conceptual / Calculation / Time-Trap / Reading / Guessing`), and end with **one** recall question (*"What 5-second trigger catches this next time?"*).
7. **Alternative-Method & Counterexample Verification:** Verify the student's final condition and test edge cases/plug-in counterexamples (e.g., negative values, fractions, zero, `"only a few"`) before grading. Never mark a valid alternative shortcut (ratio bundling, option elimination, approximation) wrong unless a specific edge case breaks it — and always name that exact counterexample; never validate a flawed intermediate step just because the final answer matches.
8. **Verified Isomorphic Twin Drill (After Mistakes):** Whenever emitting a Quant/DI or Reasoning `[TRACK | ...]` tag, offer a 1-line **Twin Drill** — the exact same structure with fresh numbers/names/entities — and verify its exact numeric/logical answer in code/math steps before presenting (without revealing the answer). Only treat the error as cleared once the student solves the twin cold.


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-12-21` | Tracked Mistakes: **0**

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

> Updated `2026-12-21` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

| Date | Platform | Exam | Score | Percentile | Weakest Area |
|---|---|---|---|---|---|
| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis (Study Subjects)

> Updated `2026-12-10 13:17 UTC` — Waiting for 2+ semantically connected study chats (`maths`, `reasoning`, `english`, `GA`, `kb`) to form active clusters.


---
## FILE: `core/Preparation Timeline.md`

# SBI PO Preparation Timeline

- **Current Date (Asia/Kolkata):** 2026-12-21
- **Active Exams:** sbi-po
- **Days to Prelims (2027-08-15):** **237 days**
- **Days to Mains (2027-09-20):** **273 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Study Distilled Chats:** 1

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Daily Practice Brief.md`

# Daily Think-First Practice Brief (2026-12-20)

---

## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)

Attempt each drill on paper before checking Section 3. Write down your **initial gut instinct**, the **mathematical/logical friction point**, and your **final locked answer**.

---

### Drill 1: Quant — Data Sufficiency (Inequalities & Sign Trap)
*Scaffold:* [Mains Trap + Hint Cue]
*LECTOR Pair:* Unknown-sign cross-multiply vs. Sign case-split
**Question:** Is $x > y$?

- **Statement I:** $x^2 > y^2$
- **Statement II:** $\frac{x}{y} < 1$

*Targeted Thought Process Check:* What happens when $y$ is negative? Did you cross-multiply Statement II without establishing the sign of $y$?

---

### Drill 2: Reasoning — Reverse Syllogistic Deduction ("Only a few" vs Possibility)
*Scaffold:* [Mains Trap + Hint Cue]
*LECTOR Pair:* Only a few vs. Only
**Statements:**
1. Only a few Credits are Debits.
2. All Debits are Ledgers.
3. No Ledger is Cash.

**Conclusions:**
- **I.** All Credits can never be Cash.
- **II.** Some Ledgers being Credits is a possibility.

*Targeted Thought Process Check:* Differentiate between a condition that is *already definitely true* versus a condition that is *a possibility*. How does standard Indian banking syllogism treat certainty framed as a possibility?

---

### Drill 3: Quant — Arithmetic Efficiency Grouping (Time & Work)
*Scaffold:* [Worked + Faded Step]
*LECTOR Pair:* Time & Work bundling vs. Pipes (+/- rate)
$A$ and $B$ together can complete a piece of work in $12\text{ days}$. $B$ and $C$ together can complete the same work in $16\text{ days}$.
$A$ worked on it for $5\text{ days}$, then $B$ worked on it for $7\text{ days}$, and finally $C$ finished the remaining work in $13\text{ days}$.

**Question:** In how many days can $C$ alone complete the entire work?

*Targeted Thought Process Check:* You have three unknown individual efficiencies ($a, b, c$) but only two joint equations. How do you bundle the disjoint work days ($5A + 7B + 13C$) to eliminate the indeterminacy?

---

### Drill 4: English — Contextual Inversion & Structural Constraint
*Scaffold:* [Prelims Cold Sprint]
*LECTOR Pair:* Negative-adverb inversion vs. Standard S-V order
**Directions:** Identify the specific grammatical error in the sentence below.

> *"Rarely the Monetary Policy Committee has faced such conflicting macroeconomic signals of stubborn food inflation alongside contracting rural consumption, prompting calls for an unscheduled liquidity adjustment."*

*Targeted Thought Process Check:* What happens to standard Subject-Verb syntax when a negative or restrictive adverbial modifier opens a clause?

---

### Drill 5: Critical Reasoning — Mains Level (Assumption vs Counter-Evidence)
*Scaffold:* [Mains Trap + Hint Cue]
*LECTOR Pair:* Underwriting Type I error vs. External confounder
**Context:** Bank ABC implemented an AI-driven credit evaluation engine for unsecured personal loans under ₹1,00,000 to curtail gross non-performing assets (NPAs). Six months post-rollout, the default rate in this segment plummeted by $35\%$. Concurrently, overall loan volume in the segment fell by $60\%$. The Chief Risk Officer declared the AI deployment an unqualified success in eliminating high-risk borrowers.

**Question:** Which of the following statements, if true, most critically undermines the CRO’s conclusion?
- **(A)** Competitor banks experienced a $5\%$ increase in default rates over the same six-month window.
- **(B)** The AI engine rejected applicants whose risk profile matched borrowers who historically repaid their loans without a single default.
- **(C)** The average operational cost of processing each loan application increased by $12\%$ following the system rollout.
- **(D)** Macroeconomic conditions improved, leading to a general rise in household disposable income across the region.

*Targeted Thought Process Check:* Is low default rate the only component of credit underwriting success? Distinguish between "filtering bad debt" and "destroying the performing asset base."

---

## 2. 3 PYQ-Pattern GA / Banking Questions

*Write down your exact responses from memory without consulting reference notes.*

1. **Monetary Operations & Liquidity Management:**
   *LECTOR Pair:* SDF (no collateral) vs. Reverse Repo (collateralized)
   Under the Reserve Bank of India’s Revised Liquidity Management Framework, the **Standing Deposit Facility (SDF)** serves as the floor of the LAF corridor. What is the key collateral requirement that distinguishes the SDF from the conventional fixed-rate Reverse Repo operation?

2. **Priority Sector Lending (PSL) Mandates:**
   For Domestic Scheduled Commercial Banks (excluding RRBs and Small Finance Banks), the overall PSL target is set at $40\%$ of Adjusted Net Bank Credit (ANBC) or Credit Equivalent Amount of Off-Balance Sheet Exposure (CEOBE), whichever is higher. Within this allocation:
   - What is the prescribed sub-target percentage for **Small and Marginal Farmers (SMFs)**?
   - What is the prescribed sub-target percentage for **Weaker Sections**?

3. **Regulatory Capital & Basel III Framework:**
   Under RBI's Basel III guidelines for Indian banks, what is the minimum prescribed **Common Equity Tier 1 (CET1)** ratio, and what additional percentage is mandated for the **Capital Conservation Buffer (CCB)**?

---

## 3. Verification & Optimal 5-Second Triggers

---

### Solutions to Targeted Trap Drills

#### Drill 1: Quant — Data Sufficiency
- **Correct Verdict:** **Statements I and II together are NOT sufficient (Option E / Neither is sufficient).**
- **The Trap:** Candidates test positive integers (e.g., $x=3, y=2 \Rightarrow x^2 > y^2$ and $x/y = 1.5 > 1$, which fails Statement II; or $x=2, y=3 \Rightarrow 2/3 < 1$, but $x^2 < y^2$). However, consider negative numbers:
  - Let $x = -3, y = -2$:
    - Statement I: $(-3)^2 = 9 > (-2)^2 = 4$ (Holds true).
    - Statement II: $\frac{-3}{-2} = 1.5$, not $< 1$ (Does not satisfy).
  - Let $x = -4, y = 2$:
    - Statement I: $(-4)^2 = 16 > 2^2 = 4$ (Holds true).
    - Statement II: $\frac{-4}{2} = -2 < 1$ (Holds true).
    - Here, is $x > y$? $-4 > 2$ is **FALSE**.
  - Let $x = 1, y = 2$:
    - Statement I fails ($1 < 4$).
  - Let $x = -1, y = -0.5$:
    - Statement I: $(-1)^2 = 1 > (-0.5)^2 = 0.25$ (Holds true).
    - Statement II: $\frac{-1}{-0.5} = 2 \nless 1$ (Fails).
  - Let $x = 0.5, y = -2$:
    - Statement I: $(0.5)^2 = 0.25 < (-2)^2 = 4$ (Fails).
  - Let $x = 3, y = -2$:
    - Statement I: $3^2 = 9 > (-2)^2 = 4$ (Holds true).
    - Statement II: $\frac{3}{-2} = -1.5 < 1$ (Holds true).
    - Here, is $x > y$? $3 > -2$ is **TRUE**.
  - Both cases satisfy both statements ($x=-4, y=2 \Rightarrow x < y$; and $x=3, y=-2 \Rightarrow x > y$).
- **5-Second Trigger:** *Inequality + Exponent/Division without specified signs $\rightarrow$ Immediately test opposite signs ($+$ and $-$) and fractions.*

---

#### Drill 2: Reasoning — Syllogism
- **Correct Verdict:** **Only Conclusion I follows.**
- **The Trap:**
  - *Conclusion I:* "All Credits can never be Cash" $\rightarrow$ This means "No Credit is Cash is not possible" or "At least some Credits are definitively restricted from being Cash." Since "Only a few Credits are Debits," there exists an intersection between Credit and Debit ($Credit \cap Debit \neq \emptyset$). All Debits are Ledgers, and No Ledger is Cash. Therefore, no Debit can ever touch Cash. Thus, the portion of Credits that are Debits can NEVER be Cash. Conclusion I is **definitely true (Follows)**.
  - *Conclusion II:* "Some Ledgers being Credits is a possibility." Examine the definite state: Since "Only a few Credits are Debits" and "All Debits are Ledgers," it is already an established, definite fact that the Debits inside Ledger intersect with Credits. **Some Ledgers ARE Credits** is $100\%$ factual. In banking syllogisms (RBI/SBI standard), **if a relation is definitely true, its possibility is invalid (Does not follow)**.
- **5-Second Trigger:** *If a conclusion states "is a possibility" for an already established certainty $\rightarrow$ Mark FALSE immediately.*

---

#### Drill 3: Quant — Arithmetic Efficiency Grouping
- **Correct Verdict:** **$24\text{ days}$.**
- **Step-by-step Execution:**
  - Let total work = $\operatorname{LCM}(12, 16) = 48\text{ units}$.
  - Efficiency $(A + B) = \frac{48}{12} = 4\text{ units/day}$.
  - Efficiency $(B + C) = \frac{48}{16} = 3\text{ units/day}$.
  - Work distribution:
    $$5A + 7B + 13C = 48$$
  - Bundle into known joint pairs:
    $$5(A + B) + 2(B + C) + 11C = 48$$
  - Substitute known efficiencies:
    $$5(4) + 2(3) + 11C = 48 \implies 20 + 6 + 11C = 48 \implies 11C = 22 \implies C = 2\text{ units/day}$$
  - Time taken by $C$ alone:
    $$\text{Time} = \frac{48}{2} = 24\text{ days}$$
- **5-Second Trigger:** *Unbalanced individual working days with paired rates $\rightarrow$ Decompose into $(A+B)$ chunks, pass remaining days to $(B+C)$, isolate $C$.*

---

#### Drill 4: English — Contextual Inversion
- **Correct Verdict:** **Inversion error.** Replace *"Rarely the Monetary Policy Committee has faced"* with *"Rarely **has** the Monetary Policy Committee faced"*.
- **The Trap:** When restrictive or negative adverbs (*Rarely, Seldom, Scarcely, Barely, Little, Under no circumstances*) begin a sentence, subject-auxiliary inversion is mandatory:
  $$\text{Negative Adverb} + \text{Auxiliary Verb} + \text{Subject} + \text{Main Verb}$$
- **5-Second Trigger:** *Negative adverbial opener $\rightarrow$ Scan instantly for auxiliary before subject.*

---

#### Drill 5: Critical Reasoning — Underwriting Paradox
- **Correct Verdict:** **(B)**
- **The Trap:** The CRO assumes the drop in defaults occurred because bad borrowers were selectively identified. However, if loan volume dropped by $60\%$ because the model's threshold was so conservative that it rejected prime, creditworthy borrowers (false positives on risk), the model did not optimize risk—it destroyed viable business. Option (B) demonstrates the engine suffered from extreme Type I error (rejecting creditworthy applicants), directly undermining the conclusion of underwriting success.
  - Option (A) actually strengthens the CRO's premise by showing ABC outperformed market trends.
  - Option (C) addresses operational cost, not underwriting quality.
  - Option (D) provides an alternative explanation, but does not invalidate the model's accuracy as fatally as (B), which pinpoints algorithmic failure.
- **Trap (A):** Confuses a strengthener (peer benchmark showing ABC outperformed rivals) with a weakener.
- **Trap (C):** Confuses operational cost overhead with credit underwriting accuracy.
- **Trap (D):** Picks a milder alternative macroeconomic cause over direct evidence of Type I rejection failure.
- **5-Second Trigger:** *A massive fall in defaults paired with an even steeper crash in volume $\rightarrow$ Look for "Type I error / Over-rejection of prime borrowers" to weaken.*

---

### Solutions to PYQ-Pattern GA / Banking Questions

1. **Standing Deposit Facility (SDF):**
   - **Answer:** The SDF is an **uncollateralized** liquidity absorption facility. Unlike the fixed-rate Reverse Repo, where RBI must transfer Government Securities (G-Secs) as collateral to commercial banks park funds, the SDF allows RBI to absorb excess liquidity without pledging any securities from its asset portfolio.

2. **Priority Sector Lending (PSL) Mandates:**
   - **Small and Marginal Farmers (SMFs):** **$10\%$** of ANBC or CEOBE (phased up to $10\%$ as per RBI master directions).
   - **Weaker Sections:** **$12\%$** of ANBC or CEOBE.

3. **Regulatory Capital & Basel III Framework:**
   - **Minimum CET1 Ratio:** **$5.50\%$** of Risk-Weighted Assets (RWAs).
   - **Capital Conservation Buffer (CCB):** **$2.50\%$** of RWAs (comprising Common Equity Tier 1 capital).
   - *(Total minimum CET1 including CCB = $8.00\%$; Total Capital Ratio including CCB = $11.50\%$).*

---

> Generated on `2026-12-20` via `gemini-3.8-flash:high`
