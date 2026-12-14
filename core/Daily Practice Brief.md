# Daily Think-First Practice Brief (2026-12-14)

**Phase 1 Calibration (244 Days to Prelims | 280 Days to Mains):** Your Mistake Radar and Mock Scoreboard are currently fresh slates. Treat today's drills as your baseline diagnostic—**write down your exact thought process and chosen trigger before scrolling to Section 3**, then log any traps you fell for.

---

## 1. 5 Targeted Trap Drills (Attempt & write your thought process first)

### Drill 1 — Quant (Arithmetic: Mixture & Variable Base)
A vessel contains a mixture of milk and water in the ratio $5:3$. Exactly $24$ liters of the mixture is drawn out and replaced with $24$ liters of water. Subsequently, $20\%$ of the *resulting* mixture is drawn out and replaced with pure milk, making the final ratio of milk to water $11:9$. Find the initial quantity of water in the vessel.
- (A) $24\text{ L}$
- (B) $30\text{ L}$
- (C) $36\text{ L}$
- (D) $45\text{ L}$
- (E) $50\text{ L}$

### Drill 2 — Quant (Data Sufficiency: Algebraic Domain & Sign)
Is $a^2 + b^2 > 2ab$?
- **Statement I:** $a = 2b - 3$, where $b$ is a real number.
- **Statement II:** $a$ and $b$ are non-zero real numbers such that $a \times b < 0$.

Choose the correct option:
- (A) Statement I alone is sufficient, while Statement II alone is not.
- (B) Statement II alone is sufficient, while Statement I alone is not.
- (C) Either Statement I alone or Statement II alone is sufficient.
- (D) Both Statements I and II together are necessary.
- (E) Neither Statement I nor Statement II is sufficient.

### Drill 3 — Reasoning (Syllogism: "Only a few" & "Can never be")
**Statements:**
- Only a few Ledgers are Audits.
- No Audit is a Balance.
- All Balances are Credits.

**Conclusions:**
- I. All Ledgers being Credits is a possibility.
- II. Some Audits can never be Credits.
- III. All Audits being Ledgers is a possibility.

Choose the correct option:
- (A) Only I follows
- (B) Only I and III follow
- (C) Only II and III follow
- (D) Only I and II follow
- (E) All I, II, and III follow

### Drill 4 — Reasoning (Mains Blood Relation: Case Elimination)
In a family of $7$ members ($A, B, C, D, E, F, G$) spanning three generations, there are exactly two married couples, and every mentioned sibling belongs to these $7$ members. $C$ is the only daughter of $A$. $A$ has only two children, one of whom is $B$. $E$ is the sister-in-law of $C$. $F$ is the nephew of $B$, who is unmarried. $D$ is the father-in-law of $G$. How is $G$ related to $F$?
- (A) Mother
- (B) Uncle
- (C) Father
- (D) Grandfather
- (E) Cannot be determined

### Drill 5 — English (RC Inference & Distortion Trap)
*Read the excerpt carefully:*
> Over the past decade, mid-sized regional banks have aggressively digitized customer onboarding to match fintech competitors. While branch footfall for routine transactions dropped by $40\%$, overall operating expenses barely budged because legacy core-banking maintenance and cybersecurity compliance costs surged proportionally.

Which of the following can be **validly inferred** from the passage?
- (A) Digitizing customer onboarding failed to reduce the transaction volume at physical branches.
- (B) Regional banks would have lowered operating expenses if they had avoided fintech competition.
- (C) Savings from reduced branch traffic were largely neutralized by rising technology and compliance overheads.
- (D) Legacy core-banking systems are fundamentally incompatible with modern cybersecurity standards.
- (E) Customer acquisition rates at regional banks remained stagnant despite aggressive digitization.

---

## 2. 3 PYQ-Pattern GA / Banking Questions

### Q1. RBI Monetary Policy & Liquidity Tools
Consider the following statements regarding the **Standing Deposit Facility (SDF)** introduced by the Reserve Bank of India:
- I. SDF enables the RBI to absorb excess liquidity from eligible institutions without offering government securities as collateral.
- II. The SDF rate serves as the floor of the Liquidity Adjustment Facility (LAF) corridor, replacing the fixed reverse repo rate in that role.
- III. Balances held by banks with the RBI under SDF are eligible for inclusion in their **Cash Reserve Ratio (CRR)** maintenance.

Which of the above statements is/are **correct**?
- (A) Only I
- (B) Only I and II
- (C) Only II and III
- (D) Only I and III
- (E) All I, II, and III

### Q2. Priority Sector Lending (PSL) Norms
Which of the following statements regarding **Priority Sector Lending (PSL)** guidelines in India is/are **incorrect**?
- I. Domestic scheduled commercial banks must allocate at least $40\%$ of their Adjusted Net Bank Credit (ANBC) or Credit Equivalent Amount of Off-Balance Sheet Exposure (CEOBE), whichever is higher, to the priority sector.
- II. Small Finance Banks (SFBs) are mandated to meet an overall PSL target of $75\%$ of their ANBC.
- III. Regional Rural Banks (RRBs) have an overall PSL target of $40\%$ of their ANBC, identical to foreign banks with $20$ or more branches.

Choose the correct option:
- (A) Only I
- (B) Only II
- (C) Only III
- (D) Only I and III
- (E) Only II and III

### Q3. Deposit Insurance Framework (DICGC)
Under the Deposit Insurance and Credit Guarantee Corporation (DICGC) Act, which of the following deposits is **NOT** covered by the ₹5 lakh deposit insurance protection?
- (A) Savings and Fixed Deposits held by individuals in Regional Rural Banks (RRBs)
- (B) Deposits held by Non-Resident Indians (NRIs) in NRE/NRO accounts with scheduled commercial banks in India
- (C) Deposits held by a State Government or the Central Government with an insured commercial bank
- (D) Deposits held by individuals in RBI-regulated Urban Co-operative Banks (UCBs)
- (E) Recurring deposits held jointly by two individuals in a Small Finance Bank

---

## 3. Verification & Optimal 5-Second Triggers

### Trap Drills — Answers & Triggers

1. **Drill 1 — Answer: (B) $30\text{ L}$**
   - **The Trap:** Applying the $20\%$ removal to the *initial* milk/water quantities, or forgetting that replacing $20\%$ of the mixture with pure milk adds $20\%$ of the *constant total volume* ($8k$) back to milk.
   - **5-Second Trigger:** Notice total volume stays $8k$ throughout! After Step 2 removes $20\%$, water is simply $0.8 \times (\text{Water after Step 1})$.
   - **Verification:** Let initial total $= 8k$ (Milk $= 5k$, Water $= 3k$).
     - After Step 1 ($-24\text{ L}$ mix, $+24\text{ L}$ water): $\text{Milk} = 5k - 15$, $\text{Water} = 3k + 15$.
     - After Step 2 ($-20\%$ mix, $+1.6k$ milk): $\text{Milk} = 0.8(5k - 15) + 1.6k = 5.6k - 12$; $\text{Water} = 0.8(3k + 15) = 2.4k + 12$.
     - $\frac{5.6k - 12}{2.4k + 12} = \frac{11}{9} \implies 50.4k - 108 = 26.4k + 132 \implies 24k = 240 \implies k = 10$.
     - Initial water $= 3k = 30\text{ L}$.

2. **Drill 2 — Answer: (B) Statement II alone is sufficient**
   - **The Trap:** Plugging arbitrary numbers into Statement I ($b = 0, 1, 2$) and concluding $a^2 + b^2 > 2ab$ is always true, missing the boundary case $a = b$.
   - **5-Second Trigger:** Rewrite the target inequality immediately: $a^2 + b^2 - 2ab > 0 \iff (a - b)^2 > 0 \iff \text{Is } a \neq b\text{?}$
   - **Verification:**
     - **Statement I:** $a = 2b - 3$. If $b = 3$, then $a = 3 \implies a = b$ (Answer: No). If $b = 0$, $a = -3 \implies a \neq b$ (Answer: Yes). **Insufficient.**
     - **Statement II:** $a \times b < 0 \implies a$ and $b$ have opposite signs $\implies a$ can *never* equal $b$. Thus $(a - b)^2 > 0$ is always Yes. **Sufficient.**

3. **Drill 3 — Answer: (B) Only I and III follow**
   - **The Trap:** Misreading *"Only a few Ledgers are Audits"* as symmetric (thinking *All Audits cannot be Ledgers*), and misreading *"can never be"* as a possibility instead of a **definite** negative check.
   - **5-Second Trigger:** `"Only a few X are Y"` restricts $X \not\subseteq Y$, **not** $Y \subseteq X$. `"Can never be"` $= \text{Definite "Some are not"}$.
   - **Verification:**
     - **I (True):** No negative link exists between $L$ and $C$; all $L$ (including the $L \cap A$ overlap) can sit inside $C \setminus B$.
     - **II (False):** Audits cannot touch $B$, but $B \subseteq C$ leaves space inside $C \setminus B$. All Audits *can* be Credits, so "can never be" fails.
     - **III (True):** Since "Only a few $L$ are $A$" only stops all $L$ from entering $A$, all $A$ can sit completely inside $L$.

4. **Drill 4 — Answer: (C) Father**
   - **The Trap:** Assuming $G$ could be either mother or father, or failing to test who the second married couple can be.
   - **5-Second Trigger:** Count couples ($2$) and lock unmarried $B$ first: $A$'s two children are $C\text{ (F)}$ and $B\text{ (unmarried)}$.
   - **Verification:**
     - Since $B$ is unmarried and there are only $2$ couples, the second couple must be $C$ and someone, with Couple 1 being $A$ and $D$ (since $D$ is father-in-law of $G$, making $G$ the spouse of $D$'s child $C$).
     - Thus $D\text{ (M)} = A\text{ (F)}$; children are $B\text{ (M, unmarried)}$ and $C\text{ (F)} = G\text{ (M)}$.
     - $E$ is $G$'s sister (sister-in-law of $C$), and $F$ is the son of $C$ and $G$ (nephew of $B$). Total $= 7$ members. Hence $G$ is **Father** of $F$.

5. **Drill 5 — Answer: (C)**
   - **The Trap:** Choosing (D) by extrapolating *"surged maintenance and compliance costs"* into *"incompatible"*, or (B) via an unsupported counterfactual.
   - **5-Second Trigger:** Match the exact causal anchor: `expenses barely budged` $+$ `because ... surged proportionally` $=$ **offsetting savings**.
   - **Verification:** A $40\%$ footfall drop implies branch-level routine savings (refuting A), yet total operating expenses stayed flat solely because tech/compliance costs rose proportionally—directly supporting (C).

---

### GA / Banking — Answers & Triggers

1. **Q1 — Answer: (B) Only I and II**
   - **5-Second Trigger:** `SDF = Collateral-free floor of LAF; counts for SLR, NOT CRR.`
   - **Verification:** Introduced in April 2022 under Section 17 of the RBI Act, SDF absorbs liquidity without collateral (I is true) and replaced the fixed reverse repo rate as the LAF floor (II is true). Crucially, SDF balances are eligible for **SLR** maintenance under Section 24 of the BR Act, 1949, **not** CRR (III is false).

2. **Q2 — Answer: (C) Only III**
   - **5-Second Trigger:** Spot the question polarity first (**INCORRECT**), then check the rural/inclusion bank bracket: `SFBs & RRBs = 75%`.
   - **Verification:** Domestic SCBs and foreign banks ($\ge 20$ branches) have a $40\%$ PSL target (I is true). Both SFBs (II is true) and **RRBs** have a **$75\%$** PSL target of ANBC, not $40\%$ (III is false).

3. **Q3 — Answer: (C)**
   - **5-Second Trigger:** DICGC protects *public/individual* depositors, **never** Governments or inter-bank deposits.
   - **Verification:** DICGC covers all commercial banks (including RRBs, SFBs, Payment Banks, local area banks), eligible cooperative banks, and NRI deposits (NRE/NRO). Deposits of Central/State Governments, foreign governments, and inter-bank deposits are explicitly excluded.

---
*Phase 1 Logging Prompt:* Note which of the 5 drills tripped your first instinct and share your thought process in our next session to seed your **Mistake Radar**.

> Generated on `2026-12-14` via `gemini-4-hydrogen:high`
