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

# Daily Think-First Practice Brief (2026-12-21)

---

## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)

### Drill 1: Syllogism Boundary Constraints
*LECTOR Pair:* `Only a few` vs. `Only`
*Scaffold:* `[50-80% | Mains Trap + Hint Cue]`
*Hint Cue:* "Only A are B" reverses subject-predicate ($B \subseteq A$) and strictly locks $B$ against overlapping with any other set.

**Statements:**
1. Only a few Glaciers are Icebergs.
2. Only Icebergs are Permafrost.
3. All Glaciers are Tundras.

**Conclusions:**
- I. Some Tundras are definitely not Icebergs.
- II. Some Permafrost can be Glaciers.

*Select which conclusion(s) logically follow:*
(A) Only I follows
(B) Only II follows
(C) Either I or II follows
(D) Neither I nor II follows
(E) Both I and II follow

---

### Drill 2: Rational Inequalities with Unknown Sign Denominator
*LECTOR Pair:* `Unknown-sign cross-multiply` vs. `Sign case-split`
*Scaffold:* `[<50% | Worked + Faded Step]`

**Worked Example:**
*Problem:* Solve $\frac{x-2}{x+3} \le 0$.
*Method:* Never cross-multiply by $(x+3)$ because $(x+3)$ changes sign at $x = -3$.
*Step 1:* Identify critical boundary values where numerator/denominator equal zero: $x = 2$ and $x = -3$.
*Step 2:* Denominator cannot be zero: $x \ne -3$.
*Step 3:* Sign test on intervals $(-\infty, -3)$, $(-3, 2]$, $[2, \infty)$:
- For $x > 2$: $(+)/(+) = (+) > 0$
- For $-3 < x \le 2$: $(-) / (+) = (-) \le 0$
- For $x < -3$: $(-) / (-) = (+) > 0$
*Result:* $-3 < x \le 2$.

**Faded Step (Your Turn):**
Find the integer solution set for $y$ satisfying:
$$\frac{2y - 5}{y - 4} \ge 3 \quad (y \ne 4)$$
*Your Task:* Set the right side to zero, combine into a single rational fraction, and deduce the valid range and count of integer values of $y$.

---

### Drill 3: Semi-Annual Compounding vs. Simple Interest
*LECTOR Pair:* `Nominal Annual Rate` vs. `Compounded Semi-Annually Equivalent`
*Scaffold:* `[>80% | Prelims Cold Sprint]` *(Target Time: 45 seconds)*

A principal sum of ₹16,000 is invested for 1.5 years at 20% per annum. What is the difference between the Compound Interest compounded semi-annually and the Simple Interest for the same duration at the same nominal rate?

(A) ₹480
(B) ₹496
(C) ₹512
(D) ₹331
(E) ₹640

---

### Drill 4: Determiners of Countable vs. Uncountable Nouns
*LECTOR Pair:* `Fewer` vs. `Less`
*Scaffold:* `[>80% | Prelims Cold Sprint]` *(Target Time: 30 seconds)*

Read the sentence to find which grammatical segment contains an error:

> *"The microfinance branch disbursed (A) / substantially less agricultural loans (B) / this fiscal quarter despite (C) / having fewer capital reserves on hand. (D) / No error (E)"*

(A) A
(B) B
(C) C
(D) D
(E) E

---

### Drill 5: Critical Reasoning — Assumption vs. Alternate Possibility
*LECTOR Pair:* `Definite conclusion` vs. `Possibility`
*Scaffold:* `[50-80% | Mains Trap + Hint Cue]`
*Hint Cue:* Weakening requires puncturing the necessary bridge between premise and conclusion, not just floating a benign alternative scenario.

**Argument:**
*"The Reserve Bank of India’s rollout of the Central Bank Digital Currency (Retail e-Rupee) will inevitably deplete the low-cost CASA (Current Account Savings Account) deposit base of scheduled commercial banks. Because retail depositors can hold sovereign, risk-free digital currency directly in central bank ledgers without needing commercial credit risk exposure, they will systematically migrate funds away from commercial bank savings accounts."*

**Which of the following, if true, most seriously weakens the argument's conclusion?**
(A) Several non-banking financial companies (NBFCs) plan to offer higher interest rates on corporate fixed deposits than commercial banks.
(B) Retail e-Rupee wallets are designed with non-interest-bearing caps on balances and offer zero interest yield to the holder.
(C) UPI transactions currently handle over 14 billion low-value transactions monthly with negligible system downtime.
(D) Commercial banks might choose to raise their deposit interest rates to retain high-net-worth customers.
(E) Many rural citizens still lack uninterrupted 4G/5G smartphone access to operate digital wallets smoothly.

---

## 2. 3 PYQ-Pattern GA / Banking Questions

### Question 1: Operational Framework of Standing Deposit Facility (SDF)
*LECTOR Pair:* `Standing Deposit Facility (SDF)` vs. `Fixed Rate Reverse Repo (FRRR)`

Under the revised liquidity management framework of the Reserve Bank of India, which of the following statements regarding the Standing Deposit Facility (SDF) is **INCORRECT**?
(A) The SDF serves as the floor of the LAF corridor during standard operational regimes.
(B) Banks depositing funds under the SDF receive government securities as collateral from the RBI.
(C) The SDF rate is pegged 25 basis points below the policy Repo Rate.
(D) Eligible participants can place uncollateralized overnight deposits with the RBI at their discretion.
(E) SDF absorption does not expand the RBI’s collateral liability constraint.

---

### Question 2: Basel III Loss-Absorbency in Additional Tier 1 (AT1) Capital
Which regulatory feature distinguishes Basel III Additional Tier 1 (AT1) Perpetual Bonds from Tier 2 Capital Instruments in Indian Scheduled Commercial Banks?
(A) AT1 bonds have a fixed maturity of 10 years, whereas Tier 2 instruments are perpetual.
(B) AT1 coupon payments are mandatory and cumulative if the bank incurs a loss.
(C) AT1 bonds feature an explicit principal write-down or equity conversion clause triggered at the Point of Non-Viability (PONV) prior to public recapitalization.
(D) Tier 2 bonds can be written off without wiping out existing common equity shares.
(E) AT1 capital must constitute at least 8.0% of a bank’s Risk-Weighted Assets (RWAs).

---

### Question 3: Priority Sector Lending (PSL) Mandates
What is the mandated Priority Sector Lending (PSL) target as a percentage of Adjusted Net Bank Credit (ANBC) or Credit Equivalent Amount of Off-Balance Sheet Exposure (CEOBE), whichever is higher, for **Small Finance Banks (SFBs)** versus **Domestic Scheduled Commercial Banks (excluding RRBs & SFBs)**?
(A) 75% for SFBs; 40% for Domestic Commercial Banks
(B) 40% for SFBs; 40% for Domestic Commercial Banks
(C) 60% for SFBs; 40% for Domestic Commercial Banks
(D) 75% for SFBs; 60% for Domestic Commercial Banks
(E) 50% for SFBs; 32% for Domestic Commercial Banks

---

## 3. Verification & Optimal 5-Second Triggers

### Drill 1 Verification:
- **Correct Answer:** **(A) Only I follows**
- **Derivation:**
  - *Statement 1:* "Only a few Glaciers are Icebergs" $\implies$ (i) Some Glaciers are Icebergs, (ii) Some Glaciers are not Icebergs.
  - *Statement 2:* "Only Icebergs are Permafrost" $\implies$ All Permafrost are Icebergs ($P \subseteq I$), and Permafrost **cannot** overlap with any set outside Icebergs.
  - *Statement 3:* "All Glaciers are Tundras" ($G \subseteq T$).
  - *Checking Conclusion I:* Since all Glaciers are Tundras, the specific part of Glaciers that cannot be Icebergs (from Statement 1) resides inside Tundras. Hence, those Tundras can never be Icebergs. Therefore, "Some Tundras are definitely not Icebergs" is mathematically certain. Follows.
  - *Checking Conclusion II:* Permafrost is bound by "Only". It cannot share elements with Glaciers. Thus, "Some Permafrost can be Glaciers" is impossible. Does not follow.
- **LookAlike Traps:**
  - **Trap (B):** Neglecting the exclusivity rule of "Only", mistaking it for simple conversion.
  - **Trap (E):** Believing "can be" (possibility) is valid without checking the negative boundary imposed by "Only".
- **5-Second Trigger:** Encountering `Only A are B` $\implies$ immediately encircle $B$ inside $A$ and place a "no entry" cross on $B$ for all other entities.

---

### Drill 2 Verification:
- **Correct Answer:** $4 < y \le 7$; Valid integers: $\{5, 6, 7\}$ (Count = 3).
- **Derivation:**
  $$\frac{2y - 5}{y - 4} - 3 \ge 0 \implies \frac{(2y - 5) - 3(y - 4)}{y - 4} \ge 0 \implies \frac{-y + 7}{y - 4} \ge 0$$
  Multiply numerator and denominator by $-1$ (flips inequality sign):
  $$\frac{y - 7}{y - 4} \le 0$$
  - Critical points: $y = 4$ and $y = 7$.
  - Domain constraint: $y \ne 4$ (division by zero).
  - Rational sign rule: The quotient is $\le 0$ strictly between the roots: $4 < y \le 7$.
  - Integer solutions: $y \in \{5, 6, 7\}$.
- **Fatal Error Trap:**
  - Multiplying directly by $(y-4)$ as $2y - 5 \ge 3(y - 4) \implies y \le 7$. This falsely includes $y = 0, 1, 2, 3$ where $(y-4)$ is negative, flipping the sign in reality!
- **5-Second Trigger:** Never cross-multiply algebraic denominators without established sign parity; always subtract constant to zero the RHS.

---

### Drill 3 Verification:
- **Correct Answer:** **(B) ₹496**
- **Derivation:**
  - $P = 16,000$, nominal rate $= 20\%$ p.a., time $= 1.5\text{ years}$.
  - **SI:** $\text{SI} = \frac{16000 \times 20 \times 1.5}{100} = 16000 \times 0.30 = ₹4,800$.
  - **CI (Semi-annual):** Rate $r = \frac{20\%}{2} = 10\%$, periods $n = 1.5 \times 2 = 3$ half-years.
    $$\text{Effective CI multiplier} = (1.1)^3 - 1 = 1.331 - 1 = 0.331$$
    $$\text{CI} = 16,000 \times 0.331 = ₹5,296$$
  - $\text{Difference} = 5,296 - 4,800 = ₹496$.
- **LookAlike Traps:**
  - **Trap (A) - ₹480:** Calculating $3 \times P \times r^2 = 16000 \times 3 \times 0.01 = 480$, forgetting the 3rd-order term $+ P \cdot r^3$.
  - **Trap (C) - ₹512:** Applying 20% annual compounding compounded quarterly by mistake.
  - **Trap (D) - ₹331:** Calculating the per-thousand unit yield ($1000 \times 0.331$) and failing to scale by 16.
  - **Trap (E) - ₹640:** Using 2-year difference formula $P(R/100)^2$ directly.
- **5-Second Trigger:** Difference for 3 half-years at 10% is simply $P \times (3r^2 + r^3) = 16,000 \times (0.03 + 0.001) = 16,000 \times 0.031 = ₹496$.

---

### Drill 4 Verification:
- **Correct Answer:** **(B)**
- **Derivation:**
  - "Loans" is a plural countable noun. Modifying it requires the comparative quantifier **fewer**, not **less** (which modifies uncountable mass nouns like credit, liquidity, or capital).
  - Correction: *"disbursed substantially fewer agricultural loans..."*
  - Note: Segment (D) correctly uses "fewer capital reserves" ("reserves" is countable plural).
- **LookAlike Traps:**
  - **Trap (D):** Misidentifying "capital reserves" as uncountable and wrongly flagging (D).
  - **Trap (E):** Blindness to "less vs. fewer" when separated by adverbs ("substantially").
- **5-Second Trigger:** Pair check: Countable noun with plural suffix (-s) $\to$ **fewer**; Uncountable mass $\to$ **less**.

---

### Drill 5 Verification:
- **Correct Answer:** **(B)**
- **Derivation:**
  - *Core Premise:* Depositors migrate to retail e-Rupee because it is safe and digital.
  - *Conclusion:* Bank CASA balances will be systematically depleted.
  - *Vulnerability:* Why do people park large operational savings in commercial bank accounts despite credit risk? Because CASA accounts yield interest (typically 2.70%–4.00%) and support overdrafts, whereas an unremunerated, capped wallet incurs an opportunity loss. Option (B) destroys the financial incentive to substitute interest-bearing savings for digital cash.
- **LookAlike Traps:**
  - **Trap (A):** Out of scope; deals with NBFC term deposits, not the CASA vs. e-Rupee substitution axis.
  - **Trap (C):** Merely introduces an alternative payment rail (UPI) without nullifying the argument's currency substitution mechanism.
  - **Trap (D):** Speculative future reaction by banks, not an inherent property breaking the premise.
  - **Trap (E):** Practical friction that merely slows adoption rather than disproving the systemic threat.
- **5-Second Trigger:** In CR weakening questions, find the choice that removes the underlying economic incentive linking the premise to the behavior.

---

### GA Verification:
1. **Question 1:** **(B)**
   - *Explanation:* The defining feature of the Standing Deposit Facility (introduced in April 2022 under Section 17 of the RBI Act) is that it is **uncollateralized**. Unlike Reverse Repo, the RBI does not provide government securities to banks when absorbing liquidity through SDF.
   - *Trap Breakdown:* Option (B) describes the traditional Fixed Rate Reverse Repo, not SDF.

2. **Question 2:** **(C)**
   - *Explanation:* Under RBI Basel III norms, AT1 instruments must incorporate loss-absorption mechanisms at the pre-specified Point of Non-Viability (PONV) or when CET1 falls below 6.125% (or 5.5% globally). This is executed via permanent/temporary write-down or conversion to common shares.
   - *Trap Breakdown:* Option (A) is false because AT1 bonds are perpetual with call options; Option (B) is false because AT1 coupons are discretionary and strictly non-cumulative.

3. **Question 3:** **(A)**
   - *Explanation:* Small Finance Banks (SFBs) have a stringent priority sector target of **75%** of their ANBC/CEOBE to preserve their grassroots lending mandate. For Domestic Scheduled Commercial Banks, the standard PSL target remains **40%**.
   - *Trap Breakdown:* Option (B) assumes uniform targets across all bank categories.

---

> Generated on `2026-12-21` via `gemini-3.8-flash:high`
