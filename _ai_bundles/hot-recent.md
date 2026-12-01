# Tier 1: Recent Distilled Summaries + Activity Digest (Last 14 Days)
Covers 8 recently updated file(s) with distilled takeaways and direct Pack/Cold links.

## Recent Activity Digest

- **Mock Scoreboard (SBI PO 2027)** (`core/Mock Scoreboard.md`, 0.3 KB, Updated: 2026-12-01)
  - Sections: Mock Scoreboard (SBI PO 2027)
- **Weak Areas & Mistake Radar** (`core/Weak Areas & Mistake Radar.md`, 0.4 KB, Updated: 2026-12-01)
  - Sections: Weak Areas & Mistake Radar, 🔥 Due Today for Spaced Revision, Top Recurring Weak Topics, Error Type Breakdown
- **SBI PO 2027 Preparation Timeline** (`core/Preparation Timeline.md`, 0.5 KB, Updated: 2026-12-01)
  - Sections: SBI PO 2027 Preparation Timeline, Weekly Focus Priorities
- **Cross-URL Semantic Synthesis** (`core/Semantic Synthesis.md`, 1.9 KB, Updated: 2026-12-01)
  - Sections: Cross-URL Semantic Synthesis, Preparation / Timeline / Mock, Google Apps Script / Git History Bloat / Git Rev Parse
- **Knowledge Base** (`chats/README.md`, 0.0 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/miscellaneous-p23.md
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.f852b78f.md
  - Sections: Knowledge Base
- **Fixing GitHub Actions Workflow Errors** (`chats/Fixing GitHub Actions Workflow Errors.md`, 289.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-fixing-github-actions-workflow-error-p1.md .. (18 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part1.dfa03082.md .. (9 bundles)
  - Prompts: I needed GitHub to run the jobs that are sent by Google apps script to convert and save Google AI Studio chats... | But, all the re-runs are failed
- **Banking & Insurance General Awareness Compendium** (`chats/document.md`, 692.7 KB, Updated: 2026-11-28)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/ch01-rbi-monetary-policy-p1.md .. (59 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-general-part1.f852b78f.md .. (29 bundles)
  - Sections: Banking & Insurance General Awareness Compendium, 1. RBI & Monetary Policy (224), 02. Banking & Financial Awareness (642), 3. Indian Economy & Union Budget (156)
- **Optimizing Two-Step LLM Routing** (`chats/Optimizing Two-Step LLM Routing.md`, 447.5 KB, Updated: 2026-11-27)
  - Pack: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/chat-optimizing-two-step-llm-routing-p1.md .. (28 parts)
  - Cold: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/cold/cold-chats-2026-11-part10.b10de096.md .. (14 bundles)
  - Prompts: Thinking of ways to get RAG like functionality in normal Google AI Studio instead of using API with the help o... | Compare method 1 and 2

## Recent Distilled & Compact Notes (Full Inline)


---
## FILE: `core/Mock Scoreboard.md`

# Mock Scoreboard (SBI PO 2027)

> Updated `2026-12-01` | Platforms: Oliveboard, PracticeMock, Guidely, Smartkeeda

| Date | Platform | Exam | Score | Percentile | Weakest Area |
|---|---|---|---|---|---|
| - | - | SBI PO | - | - | Log a scorecard in any chat to populate |


---
## FILE: `core/Weak Areas & Mistake Radar.md`

# Weak Areas & Mistake Radar

> Auto-generated on `2026-12-01` | Tracked Mistakes: **0**

## 🔥 Due Today for Spaced Revision
- No interval drills due today; focus on top recurring weak topics below.

## Top Recurring Weak Topics
- No `[TRACK | ...]` or mock errors logged yet.

## Error Type Breakdown
- Pending first tracked session.

## Recent Mistake Log & Action Drills


---
## FILE: `core/Preparation Timeline.md`

# SBI PO 2027 Preparation Timeline

- **Current Date:** 2026-12-01
- **Days to Prelims (~Aug 2027):** **257 days**
- **Days to Mains (~Sep 2027):** **293 days**
- **Active Phase:** Phase 1: Foundation, Concept Depth & Mains-Level Puzzles/DI
- **Total Distilled Chats:** 3

## Weekly Focus Priorities
- Clear `Due Today for Spaced Revision` drills before starting new mock tests.
- Maintain daily mixed Quant DI + Mains Puzzle practice alongside editorial/reading comprehension.


---
## FILE: `core/Semantic Synthesis.md`

# Cross-URL Semantic Synthesis

> Updated `2026-12-01 04:30 UTC` | Engine: `gemini-3.6-flash` | Clusters Synthesized: 2

## Preparation / Timeline / Mock

* **Common Thread**: A structured, metrics-driven approach to long-term SBI PO 2027 preparation, pairing timeline-based phase management (Phase 1: Foundation, Mains-level Puzzles/DI) with cross-platform mock telemetry (Oliveboard, PracticeMock, Guidely, Smartkeeda).
* **Recurring Bottlenecks / Architectural Decisions**: 
  * *Decision*: standardizing performance tracking via percentiles rather than raw scores to normalize for varying difficulty scales across different mock vendors.
  * *Bottleneck*: Risk of passive score tracking without an immediate feedback loop to convert identified "Weakest Areas" directly into Phase 1 study session inputs.
* **Concrete Next Action**: Execute and log a baseline Prelims mock on two distinct platforms to establish percentile variance and pinpoint the primary high-yield weak area for immediate drill work.

---

## Google Apps Script / Git History Bloat / Git Rev Parse

* **Common Thread**: Engineering an automated system that bridges Google AI Studio chat outputs to a public GitHub knowledge repository by using Google Apps Script as an orchestrator and GitHub Actions as a rendering/build engine.
* **Recurring Bottlenecks / Architectural Decisions**:
  * *Decision*: Decoupling state tracking (lightweight `tc` turn count and `th` SHA-256 delta hashes in GAS) from processing execution (deleting/rendering PDF artifacts in GitHub Actions) to avoid expensive re-runs.
  * *Bottleneck*: Synchronization errors and build bloat when queueing delta runs to GitHub Actions, requiring tight error handling around hash state evaluation and branch revision checks.
* **Concrete Next Action**: Implement explicit error handling and state rollback in Google Apps Script to prevent workflow triggers if the SHA-256 hash validation fails prior to dispatching the GitHub Actions payload.


---
## FILE: `distilled/README.md`

# Knowledge Base (Distilled)

> **Source:** `chats/README.md` | **Engine:** `none`

---

# Knowledge Base


---
## FILE: `distilled/miscellaneous/document.md`

# document (Distilled Master · 17 Segments)

- **Subject:** `miscellaneous` | **Updated:** 2026-11-28 | **Engine:** `gemini-3.6-flash`
- **Source:** `chats/document.md` ([raw](https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/chats/document.md))
- **Archive Parts:** 2 (`document - Part 01..02.md`)
- **Concepts:** static gk, banking mains general awareness, country capitals, world currencies, national institutions, demographic statistics, geographical facts, historical milestones, ramsar sites, unesco heritage, indian geography, gi tags, temple architecture, census 2011, international organizations

## Thread Overview & Latest Segments
(17 segments) This section compiles general awareness and static GK exam questions from bank mains examinations between 2019 and 2026, focusing on geography, infrastructure, and art and culture. Key geography highlights include the Krem Puri sandstone cave in Meghalaya, the 19,300-foot high Umling La Pass, and Census 2011 data. Cultural coverage details UNESCO World Heritage additions such as Sarnath as India's 45th site, regional GI tags, traditional festivals, and historical architectural styles. Compilation of general awareness and static GK questions from major banking mains exams spanning 2019 to 2021 (IBPS PO/Clerk/RRB, SBI PO/Clerk, RB

### Section 17 (`gemini-3.6-flash`)
Compilation of general awareness and static GK questions from major banking mains exams spanning 2019 to 2021 (IBPS PO/Clerk/RRB, SBI PO/Clerk, RBI Assistant/Grade B, LIC, EPFO, and ESIC). Key topics covered include country capitals, currencies, national and international organizations, geographic statistics, sports figures, and historical milestones. Essential numerical and factual details include population stats, crop classifications, and institutional headquarters across India and globally.

- Geographical & Demographic facts: 3rd most populated country is the USA; 2nd largest tea and tobacco producer is India; highest renewable water resource state is Brazil; 21 zeros exist in Kotipakoti.
- Capitals & Currencies: Riga (Latvia), Reykjavík (Iceland), Budapest (Hungary), Tehran (Iran), Cairo (Egypt), Vientiane (Laos), Hanoi (Vietnam), Helsinki (Finland), Manila (Philippines), Freetown (Sierra Leone), Brasilia (Brazil); South Korea uses Won, Oman uses Omani Rial, UK uses Pound Sterling, Philippines uses Peso.
- Institutional Locations: Serum Institute of India (Pune), Tropical Forest Research Institute (Jabalpur), Vikram Solar (Kolkata), Public Affairs Centre & Indian Institute of Astrophysics (Bengaluru), Indian Institute of Biotechnology (Hyderabad).
- Historical & Electoral Milestones: First Indian woman governor was Sarojini Naidu; Doctrine of Lapse devised by Lord Dalhousie; highest Lok Sabha 2019 polling station was Tashigang, HP (15,256 ft); first US city to ban facial recognition was San Francisco.

### Section 16 (`gemini-3.6-flash`)
This section compiles general awareness and static GK exam questions from bank mains examinations between 2019 and 2026, focusing on geography, infrastructure, and art and culture. Key geography highlights include the Krem Puri sandstone cave in Meghalaya, the 19,300-foot high Umling La Pass, and Census 2011 data. Cultural coverage details UNESCO World Heritage additions such as Sarnath as India's 45th site, regional GI tags, traditional festivals, and historical architectural styles.

- Umling La Pass in Ladakh, constructed by BRO, sits at an elevation of 19,300 feet.
- Sarnath was designated as India's 45th UNESCO World Heritage Site.
- According to the 2011 Census, the rural population of India stands at 833.1 million.
- Shri Ram Janmbhoomi Mandir in Ayodhya was designed in the Nagara style of temple architecture.
- The year 2021 marked the 50th anniversary of the signing of the Ramsar Convention.

### Section 15 (`gemini-3.6-flash`)
This segment reviews bank mains exam questions from 2019 to 2026 across international organizations, Indian polity, constitutional provisions, and environmental geography. It details key governance structures, such as the 3 Union Territories with legislative assemblies and constitutional appointments by the President. Environment and geography topics cover national parks, tiger reserves, and Ramsar sites, alongside global economic agreements like the G7 global corporate tax minimum.

- G7 Finance Ministers agreed on a 15% minimum global corporate tax rate for multinational companies.
- Only 3 Union Territories in India have their own Legislative Assembly: Delhi, Puducherry, and Jammu & Kashmir.
- Article 112 of the Indian Constitution refers to the Union Budget as the Annual Financial Statement (AFS).
- An Electronic Voting Machine (EVM) has a maximum capacity to record 2,000 votes.
- Sundarban Wetland is the largest Ramsar Site in India by area, while Kuno National Park hosted the first translocated cheetahs from Namibia under Project Cheetah.
