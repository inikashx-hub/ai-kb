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

> Auto-generated on `2026-12-25` | Tracked Mistakes: **0**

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

> Updated `2026-12-25` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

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

- **Current Date (Asia/Kolkata):** 2026-12-25
- **Active Exams:** sbi-po
- **Days to Prelims (2027-08-15):** **233 days**
- **Days to Mains (2027-09-20):** **269 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Study Distilled Chats:** 1

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Daily Practice Brief.md`

# Daily Think-First Practice Brief (2026-12-25)

---

## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)

---

### Drill 1: Reasoning — Syllogism Boundary Conditions
*Scaffold:* [Worked + Faded Step]
*LECTOR Pair:* "Only A are B" vs. "Only a few A are B"

> **Worked Step (Baseline Anchor):**
> *"Only Cats are Dogs"* converts strictly to *"All Dogs are Cats"* with the absolute exclusivity constraint: **No entity other than Cats can ever be Dogs** ($Dog \cap Non\text{-}Cat = \emptyset$).
> *"Only a few A are B"* converts to two simultaneous conditions: **Some A are B AND Some A are not B**.

**Your Faded Turn:**
**Statements:**
1. Only a few Laptops are Mobiles.
2. Only Mobiles are Tablets.
3. Some Mobiles are Chargers.

**Conclusions:**
I. Some Laptops being Tablets is a possibility.
II. All Mobiles being Laptops is a possibility.
III. No Tablet is a Charger.

**Options:**
A) Only Conclusion I follows
B) Only Conclusion III follows
C) Both Conclusions II and III follow
D) Both Conclusions I and II follow
E) All Conclusions I, II, and III follow

---

### Drill 2: Quant — Mains CI-SI Multi-Period Compounding
*Scaffold:* [50–80% | Mains Trap + Hint Cue]
*LECTOR Pair:* Semi-Annual Effective Rate Compounding vs. Annual SI Linear Growth
*Hint Cue:* Establish the effective multi-period compounding rate ($r = R/2, n = 2t$) before taking the difference; do not apply the standard 3-year annual shortcut formula $\Delta = P(R/100)^2(3 + R/100)$.

A capital sum $P$ is invested for $1.5$ years. Scheme A offers Compound Interest at $20\%$ per annum, compounded semi-annually. Scheme B offers Simple Interest at the identical annual nominal rate for the exact same tenure. If the numerical difference between the interest accrued from Scheme A and Scheme B is ₹465, determine the principal sum $P$.

**Options:**
A) ₹23,250
B) ₹15,000
C) ₹18,500
D) ₹46,500
E) ₹12,000

---

### Drill 3: English — Participial Adjective Spotting
*Scaffold:* [>80% | Prelims Cold Sprint]
*LECTOR Pair:* Participial Adjectives: `-ing` (Active/Agent) vs. `-ed` (Passive/Experiencer)

*Directions: Identify the grammatical error among the bracketed segments (A, B, C, D) or mark (E) for No Error. Pacing benchmark: $\le 30$ seconds.*

The forensic audit panel found the financial statements (A) [completely bored and opaque], failing to deduce (B) [that the underlying derivative exposures presented] (C) [a genuinely frightening liquidity hazard] (D) [for the regional rural bank]. (E) [No error]

---

### Drill 4: Quant — Asymmetric Mixture Replacement Trap
*Scaffold:* [50–80% | Mains Trap + Hint Cue]
*LECTOR Pair:* Multi-Stage Liquid Displacement vs. Equal Dilution Formula
*Hint Cue:* Note the replacement fluid in the final operation—it reintroduces the initial solute rather than solvent.

A barrel holds $120\text{ litres}$ of pure whole milk. First, $24\text{ litres}$ of milk is drawn out and replaced completely with water. Second, $30\text{ litres}$ of this uniform mixture is drawn out and replaced completely with water. In the third operation, $40\text{ litres}$ of the resulting mixture is drawn out and replaced completely with **pure whole milk**. What is the final volume of water remaining inside the barrel?

**Options:**
A) $48\text{ litres}$
B) $32\text{ litres}$
C) $72\text{ litres}$
D) $36\text{ litres}$
E) $28\text{ litres}$

---

### Drill 5: Critical Reasoning — Underlying Operational Assumption
*Scaffold:* [50–80% | Mains Trap + Hint Cue]
*LECTOR Pair:* Necessary Assumption (Negation Breaks Argument) vs. Plausible Inference
*Hint Cue:* Apply the Negation Test: If negating an option leaves the rating agencies' projection intact, that option is merely supplementary context, not a necessary assumption.

**Passage:**
To alleviate credit constraints across small manufacturing clusters, the regulatory authority mandated that commercial lenders disburse a minimum of $15\%$ of their incremental loan portfolio to micro, small, and medium enterprises (MSMEs). However, institutional credit rating agencies have argued that this mandatory lending quota will inevitably push up the gross non-performing asset (GNPA) ratios of public sector lenders over the next two fiscal years.

**Question:** Which of the following statements represents an unstated assumption required by the credit rating agencies' assertion?

**Options:**
A) Public sector banks operate with significantly less automated credit appraisal systems for MSMEs than private sector scheduled commercial banks.
B) A material fraction of the incremental credit allocated to meet the $15\%$ mandate will flow to MSME borrowers whose default probability exceeds the bank's average portfolio risk and cannot be fully mitigated.
C) Commercial lenders will face financial penalties from the banking supervisor if they fall short of the $15\%$ lending mandate within the fiscal year.
D) Gross advances disbursed to large corporate conglomerates will drop markedly over the corresponding two-year timeline.
E) Micro enterprises invariably demand lower lending rates than retail personal loan applicants, causing lender net interest margins to deteriorate.

---

## 2. 3 PYQ-Pattern GA / Banking Questions

---

### Question 1: Monetary Policy Liquidity Management Corridor
*LECTOR Pair:* Standing Deposit Facility (SDF) vs. Reverse Repo Facility

Under the Reserve Bank of India’s operating framework of monetary policy, examine the following assertions concerning the Standing Deposit Facility (SDF):

I. The SDF allows eligible commercial banks to deposit overnight surplus liquidity without requiring the Reserve Bank to pledge Government Securities as collateral.
II. The SDF rate serves as the operational floor of the LAF corridor, set precisely 25 basis points below the prevailing Policy Repo Rate.
III. The legislative foundation empowering the RBI to deploy the uncollateralized SDF was established by amending Section 17 of the Banking Regulation Act, 1949.

**Which of the statements given above is/are correct?**
A) Only I
B) Only I and II
C) Only II and III
D) Only I and III
E) All I, II, and III

---

### Question 2: Priority Sector Lending (PSL) Target Allocation
*LECTOR Pair:* Small & Marginal Farmers (SMF) Sub-target vs. Weaker Sections Sub-target

Under the extant Priority Sector Lending (PSL) norms prescribed by the RBI for Domestic Scheduled Commercial Banks (excluding RRBs and SFBs), what are the mandated sub-targets for **Small and Marginal Farmers (SMF)** and **Weaker Sections**, calculated as a percentage of Adjusted Net Bank Credit (ANBC) or Credit Equivalent Amount of Off-Balance Sheet Exposure (CEOBE), whichever is higher?

**Options:**
A) SMF: $8.0\%$; Weaker Sections: $10.0\%$
B) SMF: $10.0\%$; Weaker Sections: $12.0\%$
C) SMF: $12.0\%$ ; Weaker Sections: $10.0\%$
D) SMF: $7.5\%$; Weaker Sections: $12.0\%$
E) SMF: $10.0\%$; Weaker Sections: $15.0\%$

---

### Question 3: Statutory Liquidity & Reserve Mechanics
*LECTOR Pair:* Cash Reserve Ratio (CRR) vs. Statutory Liquidity Ratio (SLR)

Evaluate the following operational and statutory differences between CRR and SLR:

1. CRR is statutory under Section 42 of the Reserve Bank of India Act, 1934, whereas SLR is mandated under Section 24 of the Banking Regulation Act, 1949.
2. While CRR balances held with the RBI earn zero interest, commercial banks earn coupon yields on the approved government securities held to satisfy SLR obligations.
3. Under standard daily Liquidity Adjustment Facility (LAF) overnight Repo operations, a commercial bank is legally authorized to pledge securities designated within its mandatory minimum SLR bracket without paying penal rates.

**Which of the above statements are correct?**
A) Only 1 and 2
B) Only 2 and 3
C) Only 1 and 3
D) Only 1
E) All 1, 2, and 3

---

## 3. Verification & Optimal 5-Second Triggers

---

### Drill 1 Verification & Solutions
* **Correct Answer:** **B (Only Conclusion III follows)**
* **Step-by-Step Derivation:**
  * Statement 1: "Only a few Laptops are Mobiles" $\implies$ Some Laptops are Mobiles **AND** Some Laptops are NOT Mobiles.
  * Statement 2: "Only Mobiles are Tablets" $\implies$ **All Tablets are Mobiles**, with the absolute boundary condition that **Tablets can intersect with NO entity other than Mobiles**.
  * Statement 3: "Some Mobiles are Chargers" $\implies$ Mobiles and Chargers have a non-empty intersection.
  * *Evaluating Conclusion I:* "Some Laptops being Tablets is a possibility." Because Tablets can strictly belong only to Mobiles, any overlap with Laptops is logically impossible. $\implies$ **False**.
  * *Evaluating Conclusion II:* "All Mobiles being Laptops is a possibility." Statement 1 dictates that only a few Laptops are Mobiles; while all Laptops cannot be Mobiles, could all Mobiles be Laptops? Normally yes, **BUT** here Mobiles contain Tablets, and Tablets can never be inside Laptops. Thus, Mobiles can never fully enter Laptops without dragging Tablets along. $\implies$ **False**.
  * *Evaluating Conclusion III:* "No Tablet is a Charger." Because Tablets are exclusive to Mobiles, they can have no intersection with Chargers. $\implies$ **Definite True**.
* **LookAlike Distractors:**
  - **Trap (A):** Overlooking the exclusivity of the "Only" operator, treating it as an ordinary "All".
  - **Trap (C):** Missing the container entrapment where Tablets prevent Mobiles from being subsumed by Laptops.
  - **Trap (D):** Double-positive bias confusing "possibility" with unchecked universal sets.
  - **Trap (E):** Surface-level inspection failing both boundary locks.
* **5-Second Trigger:** `"Only X are Y" = Lock Y in a vault. Nothing else can ever touch Y.`

---

### Drill 2 Verification & Solutions
* **Correct Answer:** **B (₹15,000)**
* **Step-by-Step Derivation:**
  * Nominal Rate $= 20\%$ p.a., Time $= 1.5\text{ years}$.
  * **Scheme B (Simple Interest):**
    $\text{Rate}_{\text{effective}} = 20\% \times 1.5 = 30\%$.
    $SI = 0.30 P$.
  * **Scheme A (Compound Interest, Semi-Annual):**
    Compounding periods $n = 1.5 \times 2 = 3$.
    Semi-annual rate $r = 20\% / 2 = 10\%$.
    $\text{Multiplier} = (1 + 0.10)^3 = 1.331$.
    $CI = 1.331 P - P = 0.331 P = 33.1\% \text{ of } P$.
  * **Differential:**
    $CI - SI = 0.331 P - 0.30 P = 0.031 P$.
    $0.031 P = 465 \implies P = \frac{465}{0.031} = \frac{465,000}{31} = ₹15,000$.
* **LookAlike Distractors:**
  - **Trap (A):** Applying annual compounding with broken fractional exponents: $P[(1.2)^{1.5} - 1] \approx 0.32 P \implies \Delta = 0.02 P = 465 \implies P = ₹23,250$.
  - **Trap (C):** Approximate rounding error during long division of $465 / 2.5\%$.
  - **Trap (D):** Applying 2-period differential $\Delta = P(r/100)^2 = 0.01 P \implies P = ₹46,500$.
  - **Trap (E):** Subtracting effective interest from base total amount ($1.331 - 1.30 = 0.031$) but multiplying by an inverted tax ratio.
* **5-Second Trigger:** `Semi-annual CI for 1.5 yrs = 3 periods at 10% (33.1%). SI = 30%. Difference is always 3.1%.`

---

### Drill 3 Verification & Solutions
* **Correct Answer:** **A (financial statements completely bored and opaque)**
* **Grammatical Parsing:**
  * Participial adjectives ending in `-ed` characterize the **recipient/experiencer** of an emotion or mental state (e.g., *the bored analyst*).
  * Participial adjectives ending in `-ing` characterize the **source/cause** of the emotion or property (e.g., *the boring report*).
  * Financial statements cannot experience boredom; they generate boredom. The required adjective is **boring**.
  * Corrected segment: *"The forensic audit panel found the financial statements completely boring and opaque..."*
* **LookAlike Distractors:**
  - **Trap (B):** Misidentifying "failing to deduce" as an unparallel participle.
  - **Trap (C):** Assuming "underlying" requires an adverbial modifier ("underlyingly").
  - **Trap (D):** Flagging "genuinely frightening" as redundant modifier stacking.
  - **Trap (E):** Overlooking passive/active participial reversal due to sentence length.
* **5-Second Trigger:** `Inanimate objects cannot be "-ed" (bored/exhausted/interested); they are "-ing" (boring/exhausting/interesting).`

---

### Drill 4 Verification & Solutions
* **Correct Answer:** **B (32 litres)**
* **Step-by-Step Derivation:**
  * Total Capacity $= 120\text{ L}$.
  * **Initial State:** $\text{Milk} = 120\text{ L}, \text{Water} = 0\text{ L}$.
  * **Step 1:** Withdraw $24\text{ L}$ pure milk, add $24\text{ L}$ water.
    $\text{Milk} = 120 - 24 = 96\text{ L}$.
    $\text{Water} = 24\text{ L}$.
    Ratio $\text{Milk} : \text{Water} = 96 : 24 = 4 : 1$.
  * **Step 2:** Withdraw $30\text{ L}$ mixture.
    $\text{Milk drawn} = 30 \times \frac{4}{5} = 24\text{ L} \implies \text{Remaining Milk} = 96 - 24 = 72\text{ L}$.
    $\text{Water drawn} = 30 \times \frac{1}{5} = 6\text{ L} \implies \text{Remaining Water} = 24 - 6 = 18\text{ L}$.
    Add $30\text{ L}$ water $\implies \text{Water} = 18 + 30 = 48\text{ L}$.
    Ratio $\text{Milk} : \text{Water} = 72 : 48 = 3 : 2$.
  * **Step 3:** Withdraw $40\text{ L}$ mixture.
    $\text{Water drawn} = 40 \times \frac{2}{5} = 16\text{ L} \implies \text{Remaining Water} = 48 - 16 = 32\text{ L}$.
    $\text{Milk drawn} = 40 \times \frac{3}{5} = 24\text{ L} \implies \text{Remaining Milk} = 72 - 24 = 48\text{ L}$.
    Add $40\text{ L}$ **pure milk** $\implies \text{Milk} = 48 + 40 = 88\text{ L}$.
    $\text{Final Water} = \mathbf{32\text{ L}}$.
* **LookAlike Distractors:**
  - **Trap (A):** Finding the final milk volume before the final replacement ($48\text{ L}$) or answering milk instead of water.
  - **Trap (C):** Applying standard dilution formula blindly assuming water was added in Step 3 ($120 - 48 = 72\text{ L}$).
  - **Trap (D):** Arithmetic slip in Step 2 water deduction ($24 - 12 = 12 + 30 = 42 \implies 36\text{ L}$).
  - **Trap (E):** Subtracting the gross withdrawal from water without multiplying by the volumetric fraction.
* **5-Second Trigger:** `Track ONLY water in Step 3: (48 L water) - (40 × 2/5 water out) + (0 water in) = 32 L.`

---

### Drill 5 Verification & Solutions
* **Correct Answer:** **B**
* **Step-by-Step Derivation:**
  * **Premise:** Central bank mandates $15\%$ incremental advances to MSMEs.
  * **Conclusion (Agencies):** This specific policy will elevate GNPA ratios of PSBs over 2 years.
  * **Gap:** Why must mandatory MSME lending inherently increase *bad* loans? It only does so if the new MSME loans carry higher-than-average risk that cannot be covered.
  * **Negation Test on B:** "The incremental credit will NOT flow to borrowers with default risk exceeding average portfolio risk." If new MSME loans are safe, GNPA ratios will **not** rise. The argument completely collapses. Hence, B is an indispensable assumption.
* **LookAlike Distractors:**
  - **Trap (A):** Irrelevant comparison between PSB and private sector systems; the claim concerns PSBs' own internal GNPA trend.
  - **Trap (C):** Penalties impact bank profits or compliance, not the loan default rate (asset quality).
  - **Trap (D):** Trends in large corporate loans are extraneous to whether MSME advances worsen the ratio.
  - **Trap (E):** Compresses Net Interest Margin (NIM / profitability), confusing income statement metrics with asset classification (GNPA).
* **5-Second Trigger:** `Asset quality (GNPA) depends on default probability, NOT lending margins or procedural penalties.`

---

### GA Question 1 Solutions
* **Correct Answer:** **B (Only I and II)**
* **Verification:**
  * Statement I is correct: SDF is an uncollateralized liquidity absorption instrument.
  * Statement II is correct: SDF replaced the fixed reverse repo as the floor of the LAF corridor at $\text{Repo Rate} - 25\text{ bps}$.
  * Statement III is incorrect: The RBI Act, 1934 was amended via Section 17 (Finance Act 2018), **not** the Banking Regulation Act, 1949.
* **LookAlike Distractors:**
  - **Trap (E):** Missing the statutory parent Act switch (RBI Act, 1934 vs. BR Act, 1949).
  - **Trap (A):** Believing the SDF corridor margin is 50 bps rather than 25 bps.

---

### GA Question 2 Solutions
* **Correct Answer:** **B (SMF: 10.0%; Weaker Sections: 12.0%)**
* **Verification:**
  * Under revised PSL guidelines, the sub-target for Small and Marginal Farmers (SMF) was phased up to reach **$10\%$**.
  * The sub-target for Weaker Sections was phased up to reach **$12\%$**.
* **LookAlike Distractors:**
  - **Trap (A):** Confusing current targets with older legacy targets ($8\%$ SMF and $10\%$ Weaker Sections).
  - **Trap (C):** Inversion trap swapping the two sub-targets.
  - **Trap (D):** Injecting the Micro Enterprises sub-target ($7.5\%$) in place of SMF.

---

### GA Question 3 Solutions
* **Correct Answer:** **A (Only 1 and 2)**
* **Verification:**
  * Statement 1 is factually sound: CRR $\to$ Section 42, RBI Act 1934; SLR $\to$ Section 24, BR Act 1949.
  * Statement 2 is factually sound: CRR balances earn zero interest (amendment to RBI Act in 2006 removed statutory floor/interest provisions); SLR securities earn their regular coupon.
  * Statement 3 is incorrect: SLR-designated securities **cannot** be pledged under normal LAF Repo. To borrow against SLR securities, banks must utilize the **Marginal Standing Facility (MSF)** under the permitted SLR-dip window at a penal interest spread.
* **LookAlike Distractors:**
  - **Trap (E):** Believing banks can double-count SLR paper for everyday regular repo liquidity borrowing.
  - **Trap (D):** Overlooking that CRR interest disallowance is a statutory reality.

---

> Generated on `2026-12-25` via `gemini-3.8-flash:high`
