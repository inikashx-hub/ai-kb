# Mini Search Catalog (<=28KB Direct Content Router)
# INSTRUCTIONS (2-BRANCH PROTOCOL + COGNITIVE ROUTING): Do NOT browse blindly.
# - COGNITIVE PRIORITY: When selecting Study Topic / Mastery URLs, prioritize `Out:BOTTLENECK` / `Out:SPEED_DRILL` and matching `Arch:` question archetypes + L1/L2 carryover; skip `Out:CRUSHED` basics unless explicitly requested.
# - BRANCH A (Direct/Synthesis): If [HOT_BOOTSTRAP]/[TOPIC_MASTERY]/[TOPIC_ROUTERS] L1+L2 or <=14 [URL_TABLE] rows answer the question, output ONLY those 1 to 14 full URLs + answer instruction.
# - BRANCH B (Mega-Topic Raw Drill): If raw Q&As/proof live inside a multi-part topic, output L1 Mastery + <=2 L2 Digests + ONLY the 1 to 2 matching Cluster Index URLs from [TOPIC_ROUTERS] to drill down in 1 hop.

[HOT_BOOTSTRAP]
- Core Trackers, Profile & Daily Brief: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-core.md
- Recent Study (14d, No Misc): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/hot-recent.md
- Semantic Cluster Map (3 clusters): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/llms-semantic.txt

[TOPIC_MASTERY]
- [sbi-po/english] Adjectives (1 sess): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/english/adjectives/mastery-sbi-po-english-adjectives-p1.md

[KB_PATTERNS]
- Pattern Analysis: 1. RBI & Monetary Policy 224 Qs (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p1.md
- Pattern Analysis: 10. Science, Technology & Defence (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p8.md
- Pattern Analysis: 11. Sports & Championships (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p9.md
- Pattern Analysis: 12. Books, Authors & Obituaries (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p9.md
- Pattern Analysis: 13. Important Days & Themes (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p10.md
- Pattern Analysis: 14. International Organisations & HQ (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p11.md
- Pattern Analysis: 15. Indian Polity & Constitution (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p12.md
- Pattern Analysis: 16. Geography, National Parks & Ramsar (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p12.md
- Pattern Analysis: 17. Art, Culture & Heritage (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p13.md
- Pattern Analysis: 18. Countries, Capitals & General Static GK (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p13.md
- Pattern Analysis: 2. Banking & Financial Awareness (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p2.md
- Pattern Analysis: 3. Indian Economy & Union Budget (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p3.md
- Pattern Analysis: 4. Government Schemes & Initiatives (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p4.md
- Pattern Analysis: 5. Appointments & Resignations (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p5.md
- Pattern Analysis: 6. Awards & Honours (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p6.md
- Pattern Analysis: 7. Summits, Conferences & Events (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p7.md
- Pattern Analysis: 8. Reports, Indices & Rankings (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p7.md
- Pattern Analysis: 9. MoUs, Partnerships & Acquisitions (document): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p8.md

[SUBJECT_CATALOGS]
- Core Semantic (4 topic(s), 2.0KB): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-core-semantic.md
- Distilled (7 topic(s), 3.1KB): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-distilled.md
- General Awareness (36 topic(s), 20.8KB): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-general-awareness.md
- English (3 topic(s), 1.9KB): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-english.md
- Miscellaneous (1 topic(s), 1.4KB): https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/sidx/cat-miscellaneous.md

[URL_TABLE]
U1: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/core-unclustered.md
U2: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/english-unclustered.md
U3: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/semantic/general-awareness-unclustered.md
U4: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-english/distilled-english-p1.md
U5: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-general-awareness/distilled-general-awareness-p1.md
U6: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-kb-patterns/distilled-kb-patterns-p14.md
U7: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/distilled/distilled-miscellaneous/distilled-miscellaneous-p1.md
U8: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch01-rbi-monetary-policy-224-qs-p1.md
U9: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch01-rbi-monetary-policy-224-qs-p2.md
U10: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch01-rbi-monetary-policy-224-qs-p3.md
U11: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch02-banking-financial-awareness-index.md
U12: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch02-banking-financial-awareness-p6.md
U13: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch03-indian-economy-union-budget-p1.md
U14: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch03-indian-economy-union-budget-p2.md
U15: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch04-government-schemes-initiatives-p1.md
U16: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch04-government-schemes-initiatives-p2.md
U17: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch04-government-schemes-initiatives-p3.md
U18: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch05-appointments-resignations-p1.md
U19: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch06-awards-honours-p1.md
U20: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch06-awards-honours-p2.md
U21: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch07-summits-conferences-events-p1.md
U22: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch08-reports-indices-rankings-p1.md
U23: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch08-reports-indices-rankings-p2.md
U24: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch09-mous-partnerships-acquisitions-p1.md
U25: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch09-mous-partnerships-acquisitions-p2.md
U26: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch10-science-technology-defence-p1.md
U27: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch10-science-technology-defence-p2.md
U28: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch11-sports-championships-p1.md
U29: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch11-sports-championships-p2.md
U30: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch12-books-authors-obituaries-p1.md
U31: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch13-important-days-themes-p1.md
U32: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch14-international-organisations-hq-p1.md
U33: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch14-international-organisations-hq-p2.md
U34: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch15-indian-polity-constitution-p1.md
U35: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch16-geography-national-parks-ramsar-p1.md
U36: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch17-art-culture-heritage-p1.md
U37: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch18-countries-capitals-general-30ab-p1.md
U38: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/general-awareness/banking-insurance-general-aware-d4c1/document-bf3f-ch18-countries-capitals-general-30ab-p2.md
U39: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/english/adjectives/c-adjectives-1863-p1.md
U40: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/english/adjectives/topic-sbi-po-english-adjectives-digest-p1.md
U41: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/miscellaneous/ai-knowledge-bundle-index-retrieva-l/c-ai-knowledg-f37c-bdb1-index.md
U42: https://raw.githubusercontent.com/inikashx-hub/ai-kb/main/_ai_bundles/packs/sbi-po/miscellaneous/ai-knowledge-bundle-index-retrieva-l/c-ai-knowledg-f37c-bdb1-p42.md

[CATALOG]
- U1 | [core-semantic] Cluster: Core · Unclustered (1 part(s), 2KB) | Sec: core • Num: 242, 278 • KW: core, unclustered, weak, areas, mistake, radar, preparation, timeline
- U2 | [core-semantic] Cluster: English · Unclustered (1 part(s), 2KB) | Sec: english • KW: english, unclustered, adjective, adverb, copular, verbs, adjectives, compound
- U3 | [core-semantic] Cluster: General Awareness · Unclustered (1 part(s), 1KB) | Sec: general-awareness • Num: 224 • KW: general, awareness, unclustered, document, rbi, monetary, policy, 224
- U4 | [distilled] Adjectives (Distilled) (1 part(s), 3KB) | Sec: Adjectives (Distilled); Key Takeaways & Formulas; Problems Solved • Q: Problems Solved
- U5§banking-insur-5e31 | [distilled] Banking & Insurance General Awareness Compendium (Distilled) (1 part(s), 5KB) | Sec: Banking & Insurance General Awareness Compendium (Distilled); TL;DR; Key Concepts, Rules & Formulas • Num: 40%, 18%, 4%, 2%, 6% • Q: Monetary Policy & Liquidity Norms | Capital Requirements & Net…
- U6 | [distilled] Examiner Pattern Index: document (18/18 Chapters Ready) (1 part(s), 3KB) | Sec: Examiner Pattern Index: document (18/18 Chapters Ready) • Num: 18/18, 224, 10, 11, 12 • KW: examiner, document, pattern, index, 18/18, chapters, ready, rbi
- U7§fixing-github-c29f | [distilled] Fixing GitHub Actions Workflow Errors (Distilled) (1 part(s), 22KB) | Sec: Fixing GitHub Actions Workflow Errors (Distilled); TL;DR; Key Concepts, Rules & Formulas • Num: 26.04, 668, 75%, 90%, 98% • Q: 1. `.github/workflows/build-pdfs.yml | 2. `render.py` (Tokenization…
- U7§knowledge-bas-988c | [distilled] Knowledge Base (Distilled) (1 part(s), 22KB) | Sec: Knowledge Base (Distilled); Knowledge Base • KW: knowledge, base, miscellaneous
- U7§mcp-scaling-p-9b71 | [distilled] MCP Scaling & Plug-and-Play Connectors — arXiv 2025–2026 Synthesis (Distilled) (1 part(s), 22KB) | Sec: MCP Scaling & Plug-and-Play Connectors — arXiv 2025–2026 Synthesis (Distilled); TL;DR; Extracted arXiv Papers (Through December 16, 2026) • Num: 2.1, 95%, 16, 2026, 2604.21816 • Q: 1. Standardized…
- U7§optimizing-tw-e19f | [distilled] Optimizing Two-Step LLM Routing (Distilled) (1 part(s), 22KB) | Sec: Optimizing Two-Step LLM Routing (Distilled); TL;DR; Key Concepts, Rules & Formulas • Num: $0, 35, 20, 34, 45 • KW: kb, min, url, urls, ai, config, context, google
- U8[P1:document/1],U9[P2:document/1],U10[P3:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch01. RBI & Monetary Policy 224 Q (3 part(s), 64KB) | Sec: Banking & Insurance General Awareness Compendium; AffairsCloud Self Evaluation Archive · Topic-Wise Previous Year Questions (2019 - 2026); Included Topic Chapters • Num: 2019, 2026, 224, 02, 642 •…
- U5§banking-insur-6384,U11,U12[P6:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch02. Banking & Financial Awarene (6 part(s), 146KB · Distilled+Index+Tail) | Sec: 2. Banking & Financial Awareness; [Chapter Context: 2. Banking & Financial Awareness] • Num: 642, Rs.1000, 10, 12, 11 • Q: 2. Banking & Financial Awareness 642 Qs | 1. Which of the following public…
- U13[P1:document/1],U14[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch03. Indian Economy & Union Budg (2 part(s), 36KB) | Sec: 3. Indian Economy & Union Budget; [Chapter Context: 3. Indian Economy & Union Budget] • Num: 156, 40%, 2026, 18%, 1986 • Q: 3. Indian Economy & Union Budget 156 Qs | 1. Which category of products…
- U15[P1:document/1],U16[P2:document/1],U17[P3:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch04. Government Schemes & Initia (3 part(s), 83KB) | Sec: 4. Government Schemes & Initiatives; [Chapter Context: 4. Government Schemes & Initiatives] • Num: 342, 2026, 2.0, 18, rs6 • Q: 4. Government Schemes & Initiatives 342 Qs | 1. Which institution…
- U18 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch05. Appointments & Resignations (1 part(s), 28KB) | Sec: 5. Appointments & Resignations • Num: 139, 12, 2025, 2027, 10 • Q: 5. Appointments & Resignations 139 Qs | 1. Who is the present Chairman of NABARD? → Shaji K.V.
- U19[P1:document/1],U20[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch06. Awards & Honours (2 part(s), 31KB) | Sec: 6. Awards & Honours; [Chapter Context: 6. Awards & Honours] • Num: rs134, 2026, 370, 10, 11 • Q: 6. Awards & Honours 134 Qs | 1. Where were the 72nd National Film Awards presented in September 2026…
- U21 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch07. Summits, Conferences & Even (1 part(s), 19KB) | Sec: 7. Summits, Conferences & Events • Num: 88, 2026, 2025, 2024, 10 • Q: 7. Summits, Conferences & Events 88 Qs | 1. Which country hosted the inaugural International Space Summit 2026, held in…
- U22[P1:document/1],U23[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch08. Reports, Indices & Rankings (2 part(s), 40KB) | Sec: 8. Reports, Indices & Rankings; [Chapter Context: 8. Reports, Indices & Rankings] • Num: 166, 10, 2026, 3.0%, 20 • Q: 8. Reports, Indices & Rankings 166 Qs | 1. Which city secured the 1st rank in…
- U24[P1:document/1],U25[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch09. MoUs, Partnerships & Acquis (2 part(s), 36KB) | Sec: 9. MoUs, Partnerships & Acquisitions; [Chapter Context: 9. MoUs, Partnerships & Acquisitions] • Num: 135, 2026, 2024, 10, 11 • Q: 9. MoUs, Partnerships & Acquisitions 135 Qs | 1. In September 2026…
- U26[P1:document/1],U27[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch10. Science, Technology & Defen (2 part(s), 49KB) | Sec: 10. Science, Technology & Defence; [Chapter Context: 10. Science, Technology & Defence] • Num: 10, 216, 100%, 2008, 6000 • Q: 10. Science, Technology & Defence 216 Qs | 1. Which space agency is…
- U28[P1:document/1],U29[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch11. Sports & Championships (2 part(s), 33KB) | Sec: 11. Sports & Championships; [Chapter Context: 11. Sports & Championships] • Num: 11, 159, 2026, 2030, 19 • Q: 11. Sports & Championships 159 Qs | 1. Who among the following Indian archers won the…
- U30 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch12. Books, Authors & Obituaries (1 part(s), 15KB) | Sec: 12. Books, Authors & Obituaries • Num: 12, 74, 2025, 2024, 10 • Q: 12. Books, Authors & Obituaries 74 Qs | 1. Who was the first Indian author to win the International Booker Prize? → Not provided in…
- U31 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch13. Important Days & Themes (1 part(s), 19KB) | Sec: 13. Important Days & Themes • Num: 13, 77, 22, 12, 1948 • Q: 13. Important Days & Themes 77 Qs | 1. When is World Water Day observed every year to raise awareness about freshwater and advocate for…
- U32[P1:document/1],U33[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch14. International Organisations (2 part(s), 32KB) | Sec: 14. International Organisations & HQ; [Chapter Context: 14. International Organisations & HQ] • Num: 14, 146, rs6, rs7, 2025 • Q: 14. International Organisations & HQ 146 Qs | 1. Where is the…
- U34 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch15. Indian Polity & Constitutio (1 part(s), 17KB) | Sec: 15. Indian Polity & Constitution • Num: 15, 75, rs6, 2026, 10 • Q: 15. Indian Polity & Constitution 75 Qs | 1. How many Union Territories in India have their own Legislative Assembly? → 3 (Delhi…
- U35 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch16. Geography, National Parks & (1 part(s), 28KB) | Sec: 16. Geography, National Parks & Ramsar • Num: 16, 148, 14, 2026, 10 • Q: 16. Geography, National Parks & Ramsar 148 Qs | 1. How many digits are there in Bhu-Aadhaar, also known as the Unique Land…
- U36 | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch17. Art, Culture & Heritage (1 part(s), 18KB) | Sec: 17. Art, Culture & Heritage • Num: 17, 88, 2026, 45, 12 • Q: 17. Art, Culture & Heritage 88 Qs | 1. As of July 2026, after the Ancient Buddhist Site of Sarnath was inscribed on the United Nations…
- U37[P1:document/1],U38[P2:document/1] | [general-awareness] Banking & Insurance General Awareness Compendium -> Ch18. Countries, Capitals & Gener (2 part(s), 43KB) | Sec: 18. Countries, Capitals & General Static GK; [Chapter Context: 18. Countries, Capitals & General Static GK] • Num: 18, 237, 2025, 23, 2006 • Q: 18. Countries, Capitals & General Static GK 237 Qs |…
- U39 | [english] Adjectives (1 part(s), 21KB) | Sec: Adjectives; 1. Errors in Degrees of Comparison; 1.1 Double Comparatives and Superlatives • Num: 1.1, 1.2, 1.3, 1.4, 1.5 • Q: Comprehensive analysis of the common errors in the usage of adjectives in…
- U40 | [english] Adjectives (Distilled) (1 part(s), 4KB) | Sec: Adjectives (Distilled); Key Takeaways & Formulas; Problems Solved • Q: Problems Solved
- U41,U42[P42:item/sha1] | [miscellaneous] AI Knowledge Bundle Index Retrieva l (42 part(s), 1035KB · Distilled+Index+Tail) | Sec: AI Knowledge Bundle Index Retrieva l; URL Context Status; Where Your Project Stands (Parts 21 → 37) • Num: 21, 37, 1/14, 8/14, 9/14 • Q: Read every URL above via URL context and answer my question…
