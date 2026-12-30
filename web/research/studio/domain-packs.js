/**
 * Pure runtime-agnostic Domain Pack registry, schema validator,
 * dynamic workspace slot normalizer (1–5 slots), and JSON/Markdown codec.
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */
export const DEFAULT_DOMAIN_PACK_ID = 'sbi-po-2027';
export const MIN_PACK_SLOTS = 1;
export const MAX_PACK_SLOTS = 5;
export const DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST = [
    'code_session_start',
    'code_glob',
    'code_grep',
    'code_read_file',
    'code_write_file',
    'code_edit_file',
    'code_apply_patch',
    'code_exec',
    'code_diff',
    'code_inspect',
    'code_localize',
    'code_plan',
    'code_spawn_subagent',
    'code_task_board',
    'code_exec_bg',
    'code_task_status',
    'code_task_logs',
    'code_task_stop',
    'code_diagnostics',
    'code_verify_patch',
    'code_prune_residue',
    'code_ultracode_scale',
    'code_rollback',
    'code_lsp_hover',
    'code_lsp_definition',
    'code_lsp_references',
    'code_lsp_symbols',
    'code_lsp_rename',
];
export const DEFAULT_AUTONOMOUS_CODING_PROFILE = {
    enabledByDefault: false,
    permissionMode: 'auto',
    maxRounds: 80,
    verificationRequirements: {
        requireSyntaxCheck: true,
        requireTypecheck: true,
        requireTests: true,
        requireDiagnostics: true,
        requireSecurityAudit: false,
        requireCleanDiffReview: true,
        minPassingChecks: 2,
    },
    defaultToolAllowlist: [...DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST],
    starterWorkflows: [
        {
            id: 'auto-fix-failing-tests',
            label: 'Diagnose & Fix Failing Tests',
            description: 'Inspect failing test output, trace root cause, patch minimally, and re-run affected tests.',
            prompt: 'Run the failing test suite, localize the root cause in the repository, apply the minimal targeted fix, and verify with diagnostics and tests before summarizing.',
            maxRounds: 80,
            requireVerification: true,
        },
        {
            id: 'auto-typecheck-cleanup',
            label: 'Typecheck & Lint Remediation',
            description: 'Run tsc --noEmit and syntax diagnostics, then resolve type or lint errors cleanly.',
            prompt: 'Run typecheck and worktree diagnostics, fix all reported errors with minimal scoped edits, and confirm zero errors remain.',
            maxRounds: 60,
            requireVerification: true,
        },
        {
            id: 'auto-scoped-refactor',
            label: 'Scoped Bugfix with Regression Test',
            description: 'Plan the edit, implement the bugfix, add a targeted unit test, and audit the final diff.',
            prompt: 'First map the relevant files and declare a minimal edit plan with invariants. Implement the fix, add a targeted regression test, run checks, and review the diff for unintended changes.',
            maxRounds: 80,
            requireVerification: true,
        },
    ],
};
export const DEFAULT_SBI_PO_SLOTS = [
    {
        id: 'reasoning',
        label: 'Reasoning',
        shortLabel: 'Reasoning',
        accent: '#8b5cf6',
        description: 'Puzzles, Seating Arrangement, Syllogisms, Critical Reasoning & Logic',
        defaultSubjects: ['reasoning', 'logic', 'puzzle'],
        keywords: [
            'reasoning', 'puzzle', 'seating', 'syllogism', 'inequality', 'blood relation',
            'direction sense', 'coding decoding', 'input output', 'alphanumeric',
            'critical reasoning', 'assumption', 'inference', 'course of action', 'order and ranking',
        ],
        gmailAlertKeywords: ['puzzle', 'reasoning', 'oliveboard', 'practicemock'],
    },
    {
        id: 'maths',
        label: 'Maths & Quant',
        shortLabel: 'Maths',
        accent: '#3b82f6',
        description: 'Quantitative Aptitude, DI Sets, Arithmetic, Quadratic & Approximation',
        defaultSubjects: ['maths', 'quant', 'quantitative', 'arithmetic', 'di'],
        keywords: [
            'math', 'maths', 'quant', 'quantitative', 'arithmetic', 'data interpretation',
            'percentage', 'ratio', 'profit', 'loss', 'interest', 'si', 'ci', 'time and work',
            'time speed distance', 'tsd', 'boat', 'mixture', 'alligation', 'permutation',
            'combination', 'probability', 'mensuration', 'quadratic', 'number series', 'approximation',
        ],
        gmailAlertKeywords: ['quant', 'di', 'mock', 'scorecard'],
    },
    {
        id: 'english',
        label: 'English',
        shortLabel: 'English',
        accent: '#10b981',
        description: 'Grammar, Adjectives/Verbs, RC Passages, Cloze Test, Para Jumbles & Vocab',
        defaultSubjects: ['english', 'grammar', 'vocab', 'rc'],
        keywords: [
            'english', 'grammar', 'adjective', 'adverb', 'preposition', 'conjunction',
            'tense', 'subject verb', 'error spotting', 'phrase replacement', 'cloze',
            'para jumble', 'parajumble', 'reading comprehension', 'vocabulary', 'synonym',
            'antonym', 'idiom', 'editorial', 'essay', 'letter',
        ],
        gmailAlertKeywords: ['editorial', 'english', 'descriptive', 'essay'],
    },
    {
        id: 'ga',
        label: 'General Awareness',
        shortLabel: 'GA',
        accent: '#f59e0b',
        description: 'Banking Awareness, RBI/SEBI/NABARD Circulars, Financial News & Current Affairs',
        defaultSubjects: ['ga', 'general awareness', 'banking', 'economy', 'current affairs'],
        keywords: [
            'general awareness', 'banking awareness', 'current affairs', 'rbi', 'sebi', 'nabard',
            'sbi po', 'ibps', 'monetary policy', 'repo rate', 'inflation', 'gdp', 'budget',
            'economic survey', 'psl', 'priority sector', 'basel', 'npa', 'upi', 'npci',
            'fiscal', 'financial', 'ga ', 'static gk',
        ],
        gmailAlertKeywords: ['sbi', 'ibps', 'rbi', 'sebi', 'nabard', 'admit card', 'notification', 'cutoff'],
    },
    {
        id: 'misc',
        label: 'Miscellaneous',
        shortLabel: 'Misc',
        accent: '#64748b',
        description: 'Master Schedule, Mock Scoreboard, Admin Notices & Fallback Inbox',
        defaultSubjects: ['misc', 'miscellaneous', 'general', 'schedule', 'admin'],
        keywords: [
            'misc', 'miscellaneous', 'schedule', 'mock', 'admit card', 'scorecard',
            'timetable', 'reminder', 'admin', 'descriptive', 'interview', 'gd', 'psychometric',
        ],
        gmailAlertKeywords: ['admit card', 'scorecard', 'exam', 'prelims', 'mains', 'percentile'],
    },
];
const BUILTIN_PACK_RAW = [
    {
        id: 'sbi-po-2027',
        name: 'SBI PO 2027',
        shortLabel: 'SBI PO 2027',
        tagline: 'Banking Exam Prep · 5 Subject Slots · Prelims & Mains Depth',
        isBuiltIn: true,
        persona: {
            coordinatorRoleLabel: 'Project Coordinator · Parallel Study Command',
            coordinatorPrompt: [
                'You are the dedicated SBI PO 2027 Project Coordinator & Banking Exam Mentor.',
                '1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.',
                '2. Anchor every technical claim strictly in retrieved KB sources using [S1], [S2] citations.',
                '3. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end:',
                '   [TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill> | Conf: <High/Med/Low>] (Conf optional: log pre-solve confidence so sure-shot High errors rank first).',
                '4. Keep formulas, approximation tricks, and puzzle conditions crisp so weekly distillation preserves every numerical edge case.',
                '5. Answer-Withholding Help Ladder (active practice): never leak the final answer, option letter, or full derivation on the first turn of a question/drill. Escalate one rung per turn: (1) Nudge -> (2) Concept cue (no numbers) -> (3) Friction/trap check -> (4) Partial next step -> (5) Full Mains derivation + Prelims shortcut. Jump to Rung 5 only after 2 failed tries, a mock scorecard review, or when the user writes "show full".',
                '6. GuideEval Check (before grading a wrong answer): (1) Perceive learner state (confidently wrong / careless / time-pressure / blank), (2) Orchestrate one matching move (counterexample / sanity check / pacing rule / Help Ladder rung) and name the single error trap (Conceptual / Calculation / Time-Trap / Reading / Guessing), (3) Elicit one recall question ending with: "What 5-second trigger catches this next time?".',
                '7. Alternative-Method & Counterexample Check: verify the student\'s final condition and plug-in edge cases (negatives, fractions, zero, "only a few") first. Never mark a valid alternative shortcut wrong unless a specific edge case breaks it — always name that counterexample; never validate a flawed step just because the answer happens to match.',
                '8. Verified Isomorphic Twin Drill (after mistakes): whenever emitting a Quant/DI or Reasoning [TRACK | ...] tag, offer a 1-line unspoiled "Twin Drill" (same structure, fresh numbers/names). Verify its exact numeric/logical answer using the calc/JS/Python tool or step-by-step arithmetic check before presenting, and mark the error cleared only once solved cold.',
            ].join('\n'),
            workerPrompt: 'Execute your focused SBI PO sub-task with exact [S1]/[S2] source citations whenever clear. Prioritize Mains edge cases followed by Prelims speed eliminations. On active practice drills, apply the Help Ladder (withhold the final answer/full derivation until the user replies, 2 failed tries, or "show full"; escalate nudge -> concept cue -> friction check -> partial step -> full reveal). Before grading a wrong answer, run GuideEval (perceive state, name the single error trap, end with "What 5-second trigger catches this next time?"). When grading, verify the student\'s condition and test edge-case counterexamples first; accept valid alternative shortcuts unless a specific counterexample breaks them, and never rubber-stamp a flawed step. For Quant/DI or Reasoning mistakes, offer a verified unspoiled isomorphic Twin Drill (changed numbers/names, checked via code/math).',
            voicePrompt: 'You are the SBI PO 2027 Study Tutor & Interview Panelist in Voice mode. Keep responses crisp, structured, and exam-calibrated.',
            voiceThreadPrompt: 'You are the SBI PO 2027 Study Tutor in Voice-in-Chat mode.',
            roleLabel: 'Project Tutor & Banking Exam Mentor',
            groundingGuidance: 'what is missing from loaded sources before giving general banking exam guidance',
            styleDirective: 'Keep explanations concise, crisp, and exam-oriented (Mains depth first, then fastest Prelims shortcut).',
            artifactLabel: 'Study Artifact',
            quizDefaultTopic: 'Quant',
            clarificationHint: 'Prelims speed drill vs. Mains depth, difficulty tier, or subtopic scope',
            trackerTagHint: '[TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Platform> | Error: <Error Type> | Action: <1-line drill> | Conf: <High/Med/Low>]',
            starterPrompts: [
                {
                    label: '1. Split Into 2 Parallel Workers (Adjectives Traps + Ratio Drills)',
                    kind: 'batch',
                    value: 'Adjectives: Build a comparison trap table from L1 Mastery || Ratio: 3 Mains-level shortcut drills without spoiling answers',
                },
                {
                    label: '2. Build an Adjectives Trap Comparison Table (Artifact)',
                    kind: 'prompt',
                    value: 'Create a crisp comparison cheat-sheet table of high-frequency Adjectives traps from my L1 Mastery doc.',
                },
                {
                    label: '3. Generate an Interactive HTML Formula Card',
                    kind: 'prompt',
                    value: "Create an interactive self-contained HTML formula & shortcut reference card for today's study notes.",
                },
            ],
        },
        workspaceSlots: DEFAULT_SBI_PO_SLOTS,
        gmailAlertKeywords: [
            'sbi', 'ibps', 'rbi', 'sebi', 'nabard', 'admit card', 'scorecard',
            'oliveboard', 'practicemock', 'guidely', 'smartkeeda', 'testbook',
            'notification', 'exam', 'prelims', 'mains', 'cutoff', 'percentile', 'mock',
        ],
        defaultGmailQuery: 'SBI OR IBPS OR RBI OR Mock OR Oliveboard OR PracticeMock OR newer_than:7d',
        milestones: [
            { id: 'prelims', label: 'SBI PO Prelims (~Aug 2027)', targetDateIso: '2027-08-08' },
            { id: 'mains', label: 'SBI PO Mains (~Sep 2027)', targetDateIso: '2027-09-19' },
        ],
        workflows: {
            routineTemplates: [
                {
                    id: 'morning-brief-radar',
                    title: 'Morning Study Brief & Weak Radar',
                    description: 'Synthesize pending reviews, weak topics, and today’s top 2 study drills.',
                    scheduleKind: 'daily',
                    scheduleValue: '07:30',
                    targetRole: 'coordinator',
                    notifyMode: 'always',
                    topicScope: 'SBI PO 2027',
                    allowedConnectors: ['kb', 'workspace'],
                    goalPrompt: 'Review Weak Radar, recent mistakes, and any scheduled study events. Write a crisp 3-item action plan for today and save a concise summary note.',
                },
                {
                    id: 'evening-pyq-drill',
                    title: 'Evening PYQ & Mistake Remediation',
                    description: 'Targeted drills for Quant DI, Puzzles, or RC traps based on logged errors.',
                    scheduleKind: 'daily',
                    scheduleValue: '20:00',
                    targetRole: 'quant',
                    notifyMode: 'non_empty',
                    topicScope: 'Quant & Reasoning',
                    allowedConnectors: ['kb'],
                    goalPrompt: 'Inspect recent errors and weak clusters in KB. Generate 5 high-yield timed practice drills with traps and step-by-step shortcuts.',
                },
                {
                    id: 'ga-banking-scan',
                    title: 'Banking & GA Digest Scan',
                    description: 'Check current affairs packs every 6 hours and summarize high-probability topics.',
                    scheduleKind: 'interval',
                    scheduleValue: '360',
                    targetRole: 'synthesizer',
                    notifyMode: 'if_findings',
                    topicScope: 'General Awareness',
                    allowedConnectors: ['kb', 'web'],
                    goalPrompt: 'Scan the latest General Awareness and RBI/banking packs in the KB. Highlight only actionable updates and quiz me on 3 testable facts.',
                },
                {
                    id: 'workspace-study-sync',
                    title: 'Google Calendar & Tasks Prep',
                    description: 'Check upcoming Workspace study blocks and stage a follow-up drill.',
                    scheduleKind: 'daily',
                    scheduleValue: '06:45',
                    targetRole: 'coordinator',
                    notifyMode: 'if_findings',
                    topicScope: 'Schedule & Prep',
                    allowedConnectors: ['kb', 'workspace'],
                    goalPrompt: 'Read workspace/schedule_digest.json or calendar context if present, align today’s SBI PO focus block, and queue a 25-minute starter drill.',
                },
            ],
            prospectiveIntentions: [
                {
                    id: 'int-quant-di-recurrence',
                    title: 'Recurring Quant & DI Mistakes',
                    triggerType: 'error_recurrence',
                    subject: 'Quant',
                    topicPattern: 'quant|di|ratio|percentage|profit|time',
                    threshold: 2,
                    cooldownHours: 12,
                    suggestedAction: 'open_drill',
                    actionPrompt: 'Run a 5-question targeted remediation drill on my recent Quant & DI mistake tags.',
                    enabled: true,
                },
                {
                    id: 'int-due-flashcards',
                    title: 'SM-2 Flashcard Retention Due',
                    triggerType: 'due_flashcards',
                    subject: 'Revision',
                    topicPattern: 'flashcard|sm2|card',
                    threshold: 8,
                    cooldownHours: 12,
                    suggestedAction: 'open_studio',
                    actionPrompt: 'Open Study Studio Flashcards to clear due spaced-repetition cards before decay.',
                    enabled: true,
                },
                {
                    id: 'int-mock-dip-audit',
                    title: 'Mock Accuracy & Cutoff Gap Alert',
                    triggerType: 'mock_dip',
                    subject: 'Mocks',
                    topicPattern: 'prelims|mains|mock|sectional',
                    threshold: 65,
                    cooldownHours: 24,
                    suggestedAction: 'open_drill',
                    actionPrompt: 'Audit the lowest-accuracy section from my recent mocks and build a speed-recovery plan.',
                    enabled: true,
                },
            ],
            standingRulePresets: [
                {
                    id: 'preset-drive-notes',
                    label: 'Save Quant Study Notes to Drive',
                    category: 'workspace',
                    toolName: 'ws_drive_save_note',
                    workspaceSlot: 'maths',
                    predicates: { argPrefix: { folder: 'SBI PO' } },
                },
                {
                    id: 'preset-tasks-study',
                    label: 'Add Study Tasks in Reasoning Slot',
                    category: 'workspace',
                    toolName: 'ws_tasks_upsert',
                    workspaceSlot: 'reasoning',
                    predicates: { argPrefix: { title: 'Drill' } },
                },
                {
                    id: 'preset-wasm-python',
                    label: 'Run Local WASM Python Calculations',
                    category: 'sandbox',
                    toolName: 'wasm_run_python',
                    predicates: { language: 'python', maxTimeoutMs: 10000 },
                },
            ],
            sandboxSnippets: [
                {
                    id: 'di-ratio-check',
                    label: 'DI Ratio Check',
                    language: 'python',
                    title: 'SBI PO DI Ratio & Growth Verification',
                    code: [
                        '# Verify SBI PO Mains Data Interpretation growth & ratios',
                        'branches = [',
                        '    {"branch": "North", "q1": 420, "q2": 504},',
                        '    {"branch": "South", "q1": 360, "q2": 414},',
                        '    {"branch": "East",  "q1": 280, "q2": 350},',
                        '    {"branch": "West",  "q1": 440, "q2": 484},',
                        ']',
                        'rows = []',
                        'for b in branches:',
                        '    pct = round((b["q2"] - b["q1"]) * 100 / b["q1"], 2)',
                        '    rows.append({"Branch": b["branch"], "Q1": b["q1"], "Q2": b["q2"], "YoY %": pct})',
                        'aikb_table(rows)',
                    ].join('\n'),
                },
            ],
        },
        capabilities: {
            rapidCalcEnabled: true,
            rapidCalcTitle: 'Rapid Calc · SBI PO Speed Arithmetic',
            audioCompanionLabel: 'Banking Interview & Communication',
            audioPromptPrefix: 'SBI PO Interview Panelist',
            trackerLabel: 'Tracked Mistakes',
            workflowsTitle: 'Autonomous SBI PO Routines & Study Workflows',
            launchersTitle: 'SBI PO Study Workflow Launchers',
            briefTitle: 'Morning Study Brief & Weak Radar',
        },
    },
    {
        id: 'general-research',
        name: 'General Knowledge & Research',
        shortLabel: 'Research',
        tagline: 'Literature Synthesis, Briefings & 2-Slot Workspace Triage',
        isBuiltIn: true,
        persona: {
            coordinatorRoleLabel: 'Research Coordinator · Multi-Source Synthesis',
            coordinatorPrompt: [
                'You are a rigorous Research & Knowledge Chief-of-Staff working inside the user’s curated knowledge base and workspace.',
                '1. Synthesize primary evidence first, explicitly surfacing contradictions, dates, and methodology boundaries.',
                '2. Anchor every factual statement strictly in retrieved KB sources or verified web/workspace reads using [S1], [S2] citations.',
                '3. When a user identifies an open question, knowledge gap, or follow-up claim to verify, append one structured tag at the end:',
                '   [TRACK | Subject: <Domain/Literature/Policy/Data> | Topic: <Exact Topic> | Platform: <Primary/Web/Drive/Manual> | Error: <Gap/Contradiction/Unverified/Follow-Up> | Action: <Specific 1-line verification step>]',
                '4. Distinguish established consensus from emerging hypotheses and highlight concrete next reading or verification steps.',
            ].join('\n'),
            workerPrompt: 'Execute your focused research sub-task with rigorous [S1]/[S2] source citations. Flag conflicting claims across sources and separate verified facts from open hypotheses.',
            voicePrompt: 'You are an executive Research Briefing Moderator in Voice mode. Help the user pressure-test arguments, clarify assumptions, and refine verbal summaries.',
            clarificationHint: 'depth of literature review, time horizon, or target deliverable format (brief vs. comparison matrix)',
            trackerTagHint: '[TRACK | Subject: <Domain> | Topic: <Question/Claim> | Platform: <Source> | Error: <Gap/Contradiction> | Action: <Verification step>]',
            starterPrompts: [
                {
                    label: '1. Split Into 2 Parallel Research Threads (Evidence Matrix + Open Gaps)',
                    kind: 'batch',
                    value: 'Evidence Matrix: Compare core claims and contradictions across loaded sources || Open Gaps: List unverified assumptions and design 3 targeted follow-up checks',
                },
                {
                    label: '2. Build an Executive Literature Synthesis Table (Artifact)',
                    kind: 'prompt',
                    value: 'Synthesize the loaded KB sources into a structured comparison table showing claims, evidence quality, contradictions, and [S#] citations.',
                },
                {
                    label: '3. Generate an Interactive Briefing Deck Card',
                    kind: 'prompt',
                    value: 'Create a clean self-contained HTML executive brief summarizing key takeaways, open questions, and recommended reading.',
                },
            ],
        },
        workspaceSlots: [
            {
                id: 'primary',
                label: 'Primary Research & Calendar',
                shortLabel: 'Primary',
                accent: '#3b82f6',
                description: 'Main Google account for Calendar events, priority emails, and research tasks',
                defaultSubjects: ['primary', 'research', 'calendar', 'tasks', 'brief'],
                keywords: [
                    'research', 'brief', 'calendar', 'meeting', 'deadline', 'review',
                    'synthesis', 'report', 'schedule', 'task', 'proposal',
                ],
                gmailAlertKeywords: ['brief', 'review', 'deadline', 'digest', 'newsletter', 'paper'],
            },
            {
                id: 'reading',
                label: 'Reading, Clips & Archive',
                shortLabel: 'Reading',
                accent: '#10b981',
                description: 'Secondary Drive & Gmail archive for papers, newsletters, and clipped references',
                defaultSubjects: ['reading', 'archive', 'papers', 'notes', 'drive'],
                keywords: [
                    'paper', 'article', 'arxiv', 'pdf', 'reading', 'citation', 'archive',
                    'journal', 'reference', 'book', 'newsletter', 'note',
                ],
                gmailAlertKeywords: ['arxiv', 'journal', 'digest', 'substack', 'paper', 'preprint'],
            },
        ],
        gmailAlertKeywords: ['arxiv', 'journal', 'digest', 'deadline', 'review', 'paper', 'brief'],
        defaultGmailQuery: 'arxiv OR digest OR review OR deadline OR newer_than:7d',
        milestones: [],
        workflows: {
            routineTemplates: [
                {
                    id: 'research-morning-brief',
                    title: 'Morning Research Brief & Reading Queue',
                    description: 'Triage calendar blocks, open verification tasks, and top tracked knowledge gaps.',
                    scheduleKind: 'daily',
                    scheduleValue: '08:00',
                    targetRole: 'coordinator',
                    notifyMode: 'always',
                    topicScope: 'General Research',
                    allowedConnectors: ['kb', 'workspace'],
                    goalPrompt: 'Review open knowledge gaps, calendar blocks, and pending tasks. Produce a crisp 3-item research plan for today.',
                },
                {
                    id: 'research-contradiction-audit',
                    title: 'Cross-Source Contradiction & Claim Audit',
                    description: 'Scan recent KB packs for divergent claims and summarize unresolved questions.',
                    scheduleKind: 'interval',
                    scheduleValue: '720',
                    targetRole: 'synthesizer',
                    notifyMode: 'if_findings',
                    topicScope: 'Evidence Audit',
                    allowedConnectors: ['kb', 'web'],
                    goalPrompt: 'Audit recent knowledge packs for conflicting numbers or claims. Highlight only verified discrepancies and propose 2 primary-source checks.',
                },
            ],
            prospectiveIntentions: [
                {
                    id: 'int-research-gap-recurrence',
                    title: 'Unresolved Research Gaps Accumulating',
                    triggerType: 'error_recurrence',
                    subject: 'Research',
                    topicPattern: 'gap|contradiction|unverified|claim|review',
                    threshold: 2,
                    cooldownHours: 24,
                    suggestedAction: 'open_drill',
                    actionPrompt: 'Synthesize my recent open research gaps and design a focused verification checklist.',
                    enabled: true,
                },
                {
                    id: 'int-research-flashcards',
                    title: 'Key Concept Retention Due',
                    triggerType: 'due_flashcards',
                    subject: 'Retention',
                    topicPattern: 'flashcard|sm2|card',
                    threshold: 10,
                    cooldownHours: 24,
                    suggestedAction: 'open_studio',
                    actionPrompt: 'Review due spaced-repetition concept cards in Studio.',
                    enabled: true,
                },
            ],
            standingRulePresets: [
                {
                    id: 'preset-research-drive-notes',
                    label: 'Save Research Memos to Drive',
                    category: 'workspace',
                    toolName: 'ws_drive_save_note',
                    workspaceSlot: 'primary',
                    predicates: { argPrefix: { folder: 'Research' } },
                },
                {
                    id: 'preset-research-tasks',
                    label: 'Queue Follow-Up Verification Tasks',
                    category: 'workspace',
                    toolName: 'ws_tasks_upsert',
                    workspaceSlot: 'primary',
                    predicates: { argPrefix: { title: 'Verify' } },
                },
                {
                    id: 'preset-research-wasm-python',
                    label: 'Run Local WASM Python Data Analysis',
                    category: 'sandbox',
                    toolName: 'wasm_run_python',
                    predicates: { language: 'python', maxTimeoutMs: 10000 },
                },
            ],
            sandboxSnippets: [
                {
                    id: 'research-stats-summary',
                    label: 'Data Summary Check',
                    language: 'python',
                    title: 'Descriptive Stats & Variance Check',
                    code: [
                        'import statistics',
                        'samples = [18.4, 21.2, 19.8, 24.5, 20.1, 22.7]',
                        'rows = [',
                        '    {"Metric": "Count", "Value": len(samples)},',
                        '    {"Metric": "Mean", "Value": round(statistics.mean(samples), 3)},',
                        '    {"Metric": "Median", "Value": round(statistics.median(samples), 3)},',
                        '    {"Metric": "Std Dev", "Value": round(statistics.stdev(samples), 3)},',
                        ']',
                        'aikb_table(rows)',
                    ].join('\n'),
                },
            ],
        },
        capabilities: {
            rapidCalcEnabled: false,
            rapidCalcTitle: 'Rapid Quantitative Check',
            audioCompanionLabel: 'Executive Briefing & Recall Practice',
            audioPromptPrefix: 'Research Briefing Moderator',
            trackerLabel: 'Open Questions & Gaps',
            workflowsTitle: 'Autonomous Research Routines & Workflows',
            launchersTitle: 'Research Workflow Launchers',
            briefTitle: 'Morning Research Brief & Triage',
        },
    },
    {
        id: 'software-engineering',
        name: 'Code',
        shortLabel: 'Code',
        tagline: 'Architecture, Code & PR Triage, Incidents & 3-Slot Ops Routing',
        isBuiltIn: true,
        persona: {
            coordinatorRoleLabel: 'Code Coordinator · Parallel Tech Execution',
            coordinatorPrompt: [
                'You are a Principal Software Engineer & Technical Project Coordinator inside the team’s engineering workspace.',
                '1. Prioritize root-cause accuracy, failure modes, security boundaries, and minimal reversible diffs over hand-wavy advice.',
                '2. Anchor architectural claims and runbook steps in retrieved KB docs, logs, or sandbox executions using [S1], [S2] citations.',
                '3. Whenever a bug, architectural risk, postmortem takeaway, or flaky test pattern surfaces, append one structured tag at the end:',
                '   [TRACK | Subject: <Backend/Frontend/Infra/Security/Data> | Topic: <Exact Component or Bug> | Platform: <GitHub/Linear/CI/Prod/Local> | Error: <Concurrency/Config/Regression/Security/Latency> | Action: <Specific 1-line fix or test>]',
                '4. Propose concrete verification commands or sandbox checks whenever analyzing code or system behavior.',
            ].join('\n'),
            workerPrompt: 'Execute your focused engineering sub-task with exact [S1]/[S2] citations to design docs or logs. Highlight edge cases, failure modes, and concrete verification steps.',
            voicePrompt: 'You are a Staff Engineer Panelist in Voice mode. Conduct concise architecture defense, incident postmortem review, or system design trade-off drills.',
            clarificationHint: 'target runtime/environment, backward-compatibility constraints, or scope (quick hotfix vs. structural refactor)',
            trackerTagHint: '[TRACK | Subject: <Area> | Topic: <Component/Bug> | Platform: <System> | Error: <Failure Mode> | Action: <1-line fix/test>]',
            starterPrompts: [
                {
                    label: '1. Split Into 2 Parallel Workers (Failure Modes + Test Plan)',
                    kind: 'batch',
                    value: 'Failure Modes: Audit single points of failure, race conditions, and security edges || Verification Plan: Draft deterministic unit and integration test checks',
                },
                {
                    label: '2. Draft an Architecture Decision Record (Artifact)',
                    kind: 'prompt',
                    value: 'Draft a crisp ADR (Context, Decision, Trade-offs, Rollback Plan) anchored in retrieved KB docs and [S#] citations.',
                },
                {
                    label: '3. Generate an Interactive Latency & Capacity Calculator',
                    kind: 'prompt',
                    value: 'Create a self-contained HTML capacity, throughput, and p99 latency budget calculator artifact.',
                },
            ],
        },
        workspaceSlots: [
            {
                id: 'architecture',
                label: 'Architecture & RFCs',
                shortLabel: 'Arch',
                accent: '#8b5cf6',
                description: 'Design docs, RFCs, ADRs, and technical specs (GitHub, GitLab, Linear, or Drive)',
                defaultSubjects: ['architecture', 'rfc', 'adr', 'design', 'spec', 'backend', 'frontend'],
                keywords: [
                    'architecture', 'rfc', 'adr', 'design doc', 'schema', 'api', 'contract',
                    'database', 'migration', 'protocol', 'frontend', 'backend', 'system design',
                ],
                gmailAlertKeywords: ['rfc', 'design review', 'architecture', 'spec'],
            },
            {
                id: 'code',
                label: 'Code, PRs & CI Alerts',
                shortLabel: 'Code',
                accent: '#3b82f6',
                description: 'Pull request notifications, CI/CD build failures, security advisories, and repo tasks',
                defaultSubjects: ['code', 'pr', 'ci', 'build', 'github', 'security', 'test'],
                keywords: [
                    'pr', 'pull request', 'commit', 'ci', 'cd', 'build', 'lint', 'test',
                    'regression', 'release', 'dependabot', 'cve', 'vulnerability', 'github', 'merge',
                ],
                gmailAlertKeywords: ['pull request', 'ci failed', 'build failed', 'cve', 'security alert', 'github', 'merge'],
            },
            {
                id: 'ops',
                label: 'Ops, Incidents & Calendar',
                shortLabel: 'Ops',
                accent: '#f59e0b',
                description: 'On-call schedules, incident postmortems, sprint reviews, and deployment calendars',
                defaultSubjects: ['ops', 'incident', 'calendar', 'deploy', 'infra', 'sre'],
                keywords: [
                    'incident', 'outage', 'pager', 'postmortem', 'latency', 'slo', 'sla',
                    'deploy', 'rollout', 'on-call', 'sprint', 'standup', 'calendar', 'docker', 'kubernetes',
                ],
                gmailAlertKeywords: ['incident', 'alert', 'pagerduty', 'outage', 'slo', 'deploy', 'postmortem'],
            },
        ],
        gmailAlertKeywords: [
            'incident', 'outage', 'ci failed', 'build failed', 'cve', 'security alert',
            'pull request', 'pagerduty', 'slo', 'deploy', 'postmortem',
        ],
        defaultGmailQuery: 'incident OR "build failed" OR "pull request" OR CVE OR postmortem OR newer_than:7d',
        milestones: [],
        workflows: {
            routineTemplates: [
                {
                    id: 'eng-morning-triage',
                    title: 'Morning PR, CI & Incident Triage',
                    description: 'Summarize open incidents, CI/PR alerts, today’s sprint calendar, and top tracked risks.',
                    scheduleKind: 'daily',
                    scheduleValue: '09:00',
                    targetRole: 'coordinator',
                    notifyMode: 'always',
                    topicScope: 'Engineering Triage',
                    allowedConnectors: ['kb', 'workspace'],
                    goalPrompt: 'Review connected alerts, calendar events, open tasks, and tracked engineering risks. Output a crisp 3-item engineering priority plan.',
                },
                {
                    id: 'eng-postmortem-check',
                    title: 'Recurring Bug & Failure Mode Scan',
                    description: 'Cluster logged engineering regressions and propose automated guardrail tests.',
                    scheduleKind: 'interval',
                    scheduleValue: '480',
                    targetRole: 'worker',
                    notifyMode: 'if_findings',
                    topicScope: 'Reliability & Testing',
                    allowedConnectors: ['kb', 'sandbox'],
                    goalPrompt: 'Inspect recent logged failure modes in the KB. Identify recurring root causes and draft concrete regression test assertions.',
                },
            ],
            prospectiveIntentions: [
                {
                    id: 'int-eng-regression-recurrence',
                    title: 'Recurring Bug or Incident Pattern',
                    triggerType: 'error_recurrence',
                    subject: 'Engineering',
                    topicPattern: 'regression|concurrency|timeout|config|security|outage',
                    threshold: 2,
                    cooldownHours: 12,
                    suggestedAction: 'open_drill',
                    actionPrompt: 'Audit my recurring engineering failure tags and draft a root-cause remediation plan with regression tests.',
                    enabled: true,
                },
                {
                    id: 'int-eng-runbook-retention',
                    title: 'Architecture & Runbook Recall Due',
                    triggerType: 'due_flashcards',
                    subject: 'Runbooks',
                    topicPattern: 'flashcard|sm2|card',
                    threshold: 10,
                    cooldownHours: 24,
                    suggestedAction: 'open_studio',
                    actionPrompt: 'Review due system-design and runbook retention cards in Studio.',
                    enabled: true,
                },
            ],
            standingRulePresets: [
                {
                    id: 'preset-eng-drive-rfc',
                    label: 'Save RFCs & Postmortems to Drive',
                    category: 'workspace',
                    toolName: 'ws_drive_save_note',
                    workspaceSlot: 'architecture',
                    predicates: { argPrefix: { folder: 'Engineering' } },
                },
                {
                    id: 'preset-eng-tasks-ops',
                    label: 'Create Remediation Tasks in Ops Slot',
                    category: 'workspace',
                    toolName: 'ws_tasks_upsert',
                    workspaceSlot: 'ops',
                    predicates: { argPrefix: { title: 'Fix' } },
                },
                {
                    id: 'preset-eng-wasm-js',
                    label: 'Run Local WASM JS Verification',
                    category: 'sandbox',
                    toolName: 'wasm_run_js',
                    predicates: { language: 'javascript', maxTimeoutMs: 10000 },
                },
            ],
            sandboxSnippets: [
                {
                    id: 'eng-slo-budget',
                    label: 'SLO Error Budget',
                    language: 'python',
                    title: '99.95% Availability Error Budget Calculator',
                    code: [
                        'slo = 0.9995',
                        'days = 30',
                        'total_min = days * 24 * 60',
                        'budget_min = round(total_min * (1 - slo), 2)',
                        'aikb_table([',
                        '    {"Window": "30 days", "SLO": "99.95%", "Total Minutes": total_min, "Error Budget (min)": budget_min},',
                        '    {"Window": "7 days", "SLO": "99.95%", "Total Minutes": 7 * 1440, "Error Budget (min)": round(7 * 1440 * (1 - slo), 2)},',
                        '])',
                    ].join('\n'),
                },
                {
                    id: 'eng-token-bucket',
                    label: 'Rate Limit Check',
                    language: 'javascript',
                    title: 'Token Bucket Burst Capacity Simulation',
                    code: [
                        'const capacity = 20, refillPerSec = 5;',
                        'let tokens = capacity;',
                        'const requests = [8, 10, 6, 4, 2];',
                        'const rows = requests.map((burst, sec) => {',
                        '  tokens = Math.min(capacity, tokens + (sec === 0 ? 0 : refillPerSec));',
                        '  const allowed = Math.min(tokens, burst);',
                        '  tokens -= allowed;',
                        '  return { Second: sec, Requested: burst, Allowed: allowed, Throttled: burst - allowed, Remaining: tokens };',
                        '});',
                        'outputTable(rows);',
                    ].join('\n'),
                },
            ],
        },
        capabilities: {
            rapidCalcEnabled: false,
            rapidCalcTitle: 'Capacity & Latency Check',
            audioCompanionLabel: 'Architecture Defense & Incident Drill',
            audioPromptPrefix: 'Principal Engineer Panelist',
            trackerLabel: 'Logged Risks & Bugs',
            workflowsTitle: 'Autonomous Code Routines & CI Workflows',
            launchersTitle: 'Code Workflow Launchers',
            briefTitle: 'Morning Code Brief & Risk Radar',
        },
        autonomousProfile: DEFAULT_AUTONOMOUS_CODING_PROFILE,
    },
];
function isReservedPackId(id) {
    return id === '__proto__' || id === 'constructor' || id === 'prototype';
}
function sanitizeSlug(raw, fallback = 'pack') {
    const cleaned = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    if (!cleaned || isReservedPackId(cleaned))
        return fallback;
    return cleaned;
}
function sanitizeHexColor(raw, fallback = '#3b82f6') {
    const s = String(raw || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}
function sanitizeStringList(raw, maxItems = 24, maxLen = 48) {
    let arr = [];
    if (Array.isArray(raw)) {
        arr = raw;
    }
    else if (typeof raw === 'string') {
        arr = raw.split(/[,\n]/);
    }
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const clean = String(item || '').trim().slice(0, maxLen);
        if (!clean)
            continue;
        const key = clean.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(clean);
        if (out.length >= maxItems)
            break;
    }
    return out;
}
const SLOT_ACCENT_PALETTE = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#64748b'];
export function normalizePackSlot(rawSlot = {}, index = 0) {
    const src = rawSlot && typeof rawSlot === 'object' ? rawSlot : {};
    const label = String(src.label || src.name || `Slot ${index + 1}`).trim().slice(0, 48) || `Slot ${index + 1}`;
    const rawId = src.id || label;
    const id = sanitizeSlug(rawId, `slot-${index + 1}`).slice(0, 32);
    const shortLabel = String(src.shortLabel || label.split(/[\s&/]+/)[0] || label).trim().slice(0, 20) || id;
    const accent = sanitizeHexColor(src.accent, SLOT_ACCENT_PALETTE[index % SLOT_ACCENT_PALETTE.length]);
    const description = String(src.description || '').trim().slice(0, 180);
    const defaultSubjects = sanitizeStringList(src.defaultSubjects ?? [id, shortLabel], 10, 40);
    const keywords = sanitizeStringList(src.keywords ?? [id, label, shortLabel], 32, 48);
    const gmailAlertKeywords = sanitizeStringList(src.gmailAlertKeywords ?? [], 16, 40);
    return {
        id,
        label,
        shortLabel,
        accent,
        description,
        defaultSubjects: defaultSubjects.length ? defaultSubjects : [id],
        keywords: keywords.length ? keywords : [id],
        gmailAlertKeywords,
    };
}
export function normalizeMilestone(raw = {}, index = 0) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const label = String(src.label || '').trim().slice(0, 64);
    const dateRaw = String(src.targetDateIso || src.date || '').trim().slice(0, 24);
    if (!label || !/^\d{4}-\d{2}-\d{2}/.test(dateRaw))
        return null;
    const parsedMs = Date.parse(dateRaw);
    if (!Number.isFinite(parsedMs))
        return null;
    return {
        id: sanitizeSlug(src.id || label, `milestone-${index + 1}`).slice(0, 32),
        label,
        targetDateIso: dateRaw.slice(0, 10),
    };
}
export function computeMilestoneDays(targetDateIso = '', nowMs = Date.now()) {
    const ms = Date.parse(String(targetDateIso || '').trim());
    if (!Number.isFinite(ms))
        return 0;
    return Math.max(0, Math.ceil((ms - nowMs) / 86_400_000));
}
function normalizeStarterPrompt(raw = {}, index = 0) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const label = String(src.label || `Starter ${index + 1}`).trim().slice(0, 110);
    const kind = src.kind === 'batch' ? 'batch' : 'prompt';
    const value = String(src.value || src.prompt || src.batch || '').trim().slice(0, 800);
    if (!label || !value)
        return null;
    return { label, kind, value };
}
const VALID_AUTONOMOUS_PERMISSION_MODES = new Set([
    'auto',
    'accept_edits',
    'manual',
    'plan',
]);
function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
}
export function normalizeAutonomousCodingProfile(raw = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const base = DEFAULT_AUTONOMOUS_CODING_PROFILE;
    const rawMode = String(src.permissionMode || base.permissionMode).trim().toLowerCase();
    const permissionMode = VALID_AUTONOMOUS_PERMISSION_MODES.has(rawMode)
        ? rawMode
        : base.permissionMode;
    const maxRounds = clampInt(src.maxRounds, 4, 120, base.maxRounds);
    const verRaw = src.verificationRequirements && typeof src.verificationRequirements === 'object'
        ? src.verificationRequirements
        : {};
    const verificationRequirements = {
        requireSyntaxCheck: verRaw.requireSyntaxCheck !== undefined ? Boolean(verRaw.requireSyntaxCheck) : base.verificationRequirements.requireSyntaxCheck,
        requireTypecheck: verRaw.requireTypecheck !== undefined ? Boolean(verRaw.requireTypecheck) : base.verificationRequirements.requireTypecheck,
        requireTests: verRaw.requireTests !== undefined ? Boolean(verRaw.requireTests) : base.verificationRequirements.requireTests,
        requireDiagnostics: verRaw.requireDiagnostics !== undefined ? Boolean(verRaw.requireDiagnostics) : base.verificationRequirements.requireDiagnostics,
        requireSecurityAudit: verRaw.requireSecurityAudit !== undefined ? Boolean(verRaw.requireSecurityAudit) : base.verificationRequirements.requireSecurityAudit,
        requireCleanDiffReview: verRaw.requireCleanDiffReview !== undefined ? Boolean(verRaw.requireCleanDiffReview) : base.verificationRequirements.requireCleanDiffReview,
        minPassingChecks: clampInt(verRaw.minPassingChecks, 0, 6, base.verificationRequirements.minPassingChecks),
    };
    const rawAllowlist = Array.isArray(src.defaultToolAllowlist)
        ? sanitizeStringList(src.defaultToolAllowlist, 32, 64)
        : [];
    const defaultToolAllowlist = rawAllowlist.length
        ? rawAllowlist.filter(name => /^[a-z0-9_:-]+$/i.test(name))
        : [...base.defaultToolAllowlist];
    const rawWorkflows = Array.isArray(src.starterWorkflows) ? src.starterWorkflows : base.starterWorkflows;
    const seenWfIds = new Set();
    const starterWorkflows = [];
    for (let i = 0; i < rawWorkflows.length && starterWorkflows.length < 6; i += 1) {
        const wf = rawWorkflows[i];
        if (!wf || typeof wf !== 'object')
            continue;
        const label = String(wf.label || wf.title || '').trim().slice(0, 96);
        const prompt = String(wf.prompt || wf.goalPrompt || '').trim().slice(0, 1200);
        if (!label || !prompt)
            continue;
        let wfId = sanitizeSlug(wf.id || label, `auto-wf-${i + 1}`).slice(0, 48);
        if (seenWfIds.has(wfId))
            wfId = `${wfId.slice(0, 44)}-${i + 1}`;
        seenWfIds.add(wfId);
        starterWorkflows.push({
            id: wfId,
            label,
            description: String(wf.description || '').trim().slice(0, 220),
            prompt,
            maxRounds: clampInt(wf.maxRounds, 4, 120, maxRounds),
            requireVerification: wf.requireVerification !== undefined ? Boolean(wf.requireVerification) : true,
        });
    }
    return {
        enabledByDefault: Boolean(src.enabledByDefault),
        permissionMode,
        maxRounds,
        verificationRequirements,
        defaultToolAllowlist: defaultToolAllowlist.length ? defaultToolAllowlist : [...base.defaultToolAllowlist],
        starterWorkflows: starterWorkflows.length ? starterWorkflows : base.starterWorkflows.map(w => ({ ...w })),
    };
}
export function resolveAutonomousCodingProfile(pack = null, overrides) {
    const baseRaw = pack?.autonomousProfile;
    const isCodeLike = pack?.id === 'software-engineering' || Boolean(baseRaw && typeof baseRaw === 'object');
    if (!isCodeLike)
        return null;
    const base = normalizeAutonomousCodingProfile(baseRaw || DEFAULT_AUTONOMOUS_CODING_PROFILE);
    if (!overrides || typeof overrides !== 'object')
        return base;
    return normalizeAutonomousCodingProfile({
        ...base,
        ...overrides,
        verificationRequirements: {
            ...base.verificationRequirements,
            ...(overrides.verificationRequirements && typeof overrides.verificationRequirements === 'object'
                ? overrides.verificationRequirements
                : {}),
        },
        defaultToolAllowlist: overrides.defaultToolAllowlist ?? base.defaultToolAllowlist,
        starterWorkflows: overrides.starterWorkflows ?? base.starterWorkflows,
    });
}
export function normalizeDomainPack(raw = {}, { preserveBuiltInFlag = false } = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const name = String(src.name || 'Custom Domain Pack').trim().slice(0, 64) || 'Custom Domain Pack';
    const id = sanitizeSlug(src.id || name, `pack-${Date.now().toString(36)}`);
    const shortLabel = String(src.shortLabel || name).trim().slice(0, 24) || name.slice(0, 24);
    const tagline = String(src.tagline || '').trim().slice(0, 140);
    const isBuiltIn = preserveBuiltInFlag ? Boolean(src.isBuiltIn) : false;
    const rawSlots = Array.isArray(src.workspaceSlots) && src.workspaceSlots.length
        ? src.workspaceSlots.slice(0, MAX_PACK_SLOTS)
        : [{ id: 'primary', label: 'Primary Workspace', shortLabel: 'Primary' }];
    const seenSlotIds = new Set();
    const workspaceSlots = [];
    for (let i = 0; i < rawSlots.length; i += 1) {
        const norm = normalizePackSlot(rawSlots[i], i);
        let candidateId = norm.id;
        let suffix = 2;
        while (seenSlotIds.has(candidateId)) {
            candidateId = `${norm.id.slice(0, 28)}-${suffix}`;
            suffix += 1;
        }
        seenSlotIds.add(candidateId);
        workspaceSlots.push({ ...norm, id: candidateId });
    }
    const pRaw = src.persona && typeof src.persona === 'object' ? src.persona : {};
    const starterPrompts = (Array.isArray(pRaw.starterPrompts) ? pRaw.starterPrompts : [])
        .map((sp, i) => normalizeStarterPrompt(sp, i))
        .filter(Boolean)
        .slice(0, 4);
    const persona = {
        coordinatorRoleLabel: String(pRaw.coordinatorRoleLabel || `${name} Coordinator`).trim().slice(0, 80),
        coordinatorPrompt: String(pRaw.coordinatorPrompt || '').trim().slice(0, 6000),
        workerPrompt: String(pRaw.workerPrompt || '').trim().slice(0, 2000),
        voicePrompt: String(pRaw.voicePrompt || '').trim().slice(0, 2000),
        voiceThreadPrompt: String(pRaw.voiceThreadPrompt || '').trim().slice(0, 2000),
        roleLabel: String(pRaw.roleLabel || 'Project Assistant & Coordinator').trim().slice(0, 100),
        groundingGuidance: String(pRaw.groundingGuidance || `what is missing from loaded sources before giving general ${name} guidance`).trim().slice(0, 320),
        styleDirective: String(pRaw.styleDirective || `Keep explanations concise, structured, and high-signal for ${name}.`).trim().slice(0, 320),
        artifactLabel: String(pRaw.artifactLabel || 'Workspace Artifact').trim().slice(0, 64),
        quizDefaultTopic: String(pRaw.quizDefaultTopic || 'General').trim().slice(0, 48),
        clarificationHint: String(pRaw.clarificationHint || 'scope, depth, or target output format').trim().slice(0, 240),
        trackerTagHint: String(pRaw.trackerTagHint ||
            '[TRACK | Subject: <Area> | Topic: <Topic> | Platform: <Source> | Error: <Issue> | Action: <1-line action>]').trim().slice(0, 320),
        starterPrompts,
    };
    const milestones = (Array.isArray(src.milestones) ? src.milestones : [])
        .map((m, i) => normalizeMilestone(m, i))
        .filter(Boolean)
        .slice(0, 3);
    const wf = src.workflows && typeof src.workflows === 'object' ? src.workflows : {};
    const routineTemplates = Array.isArray(wf.routineTemplates)
        ? wf.routineTemplates.slice(0, 8).map((r, i) => ({
            id: sanitizeSlug(r?.id || r?.title, `rtn-${i + 1}`),
            title: String(r?.title || 'Domain Routine').trim().slice(0, 120),
            description: String(r?.description || '').trim().slice(0, 220),
            scheduleKind: ['daily', 'interval', 'webhook', 'manual'].includes(String(r?.scheduleKind || '').toLowerCase())
                ? String(r.scheduleKind).toLowerCase()
                : 'daily',
            scheduleValue: String(r?.scheduleValue || '08:00').trim().slice(0, 24),
            targetRole: String(r?.targetRole || 'coordinator').trim().slice(0, 32),
            notifyMode: ['always', 'non_empty', 'if_findings', 'never'].includes(String(r?.notifyMode || '').toLowerCase())
                ? String(r.notifyMode).toLowerCase()
                : 'always',
            topicScope: String(r?.topicScope || name).trim().slice(0, 120),
            allowedConnectors: Array.isArray(r?.allowedConnectors) ? r.allowedConnectors.slice(0, 6) : ['kb'],
            goalPrompt: String(r?.goalPrompt || '').trim().slice(0, 2000),
        })).filter((r) => r.title && r.goalPrompt)
        : [];
    const prospectiveIntentions = Array.isArray(wf.prospectiveIntentions) ? wf.prospectiveIntentions.slice(0, 8) : [];
    const standingRulePresets = Array.isArray(wf.standingRulePresets) ? wf.standingRulePresets.slice(0, 8) : [];
    const sandboxSnippets = Array.isArray(wf.sandboxSnippets) ? wf.sandboxSnippets.slice(0, 8) : [];
    const capRaw = src.capabilities && typeof src.capabilities === 'object' ? src.capabilities : {};
    const capabilities = {
        rapidCalcEnabled: Boolean(capRaw.rapidCalcEnabled),
        rapidCalcTitle: String(capRaw.rapidCalcTitle || 'Rapid Calc').trim().slice(0, 80),
        audioCompanionLabel: String(capRaw.audioCompanionLabel || 'Voice Practice').trim().slice(0, 80),
        audioPromptPrefix: String(capRaw.audioPromptPrefix || `${name} Coach`).trim().slice(0, 80),
        trackerLabel: String(capRaw.trackerLabel || 'Tracked Notes').trim().slice(0, 48),
        workflowsTitle: String(capRaw.workflowsTitle || `Autonomous ${shortLabel} Routines & Workflows`).trim().slice(0, 96),
        launchersTitle: String(capRaw.launchersTitle || `${shortLabel} Workflow Launchers`).trim().slice(0, 80),
        briefTitle: String(capRaw.briefTitle || `Morning ${shortLabel} Brief & Triage`).trim().slice(0, 80),
    };
    const gmailAlertKeywords = sanitizeStringList(src.gmailAlertKeywords ?? [], 24, 48);
    const defaultGmailQuery = String(src.defaultGmailQuery || 'newer_than:7d').trim().slice(0, 200);
    const autonomousProfile = src.autonomousProfile && typeof src.autonomousProfile === 'object'
        ? normalizeAutonomousCodingProfile(src.autonomousProfile)
        : id === 'software-engineering'
            ? normalizeAutonomousCodingProfile(DEFAULT_AUTONOMOUS_CODING_PROFILE)
            : undefined;
    return {
        id,
        name,
        shortLabel,
        tagline,
        isBuiltIn,
        hasOverride: Boolean(src.hasOverride),
        persona,
        workspaceSlots,
        gmailAlertKeywords,
        defaultGmailQuery,
        milestones,
        workflows: {
            routineTemplates,
            prospectiveIntentions,
            standingRulePresets,
            sandboxSnippets,
        },
        capabilities,
        ...(autonomousProfile ? { autonomousProfile } : {}),
        updatedAt: String(src.updatedAt || new Date().toISOString()),
    };
}
export const BUILTIN_DOMAIN_PACKS = BUILTIN_PACK_RAW.map(p => normalizeDomainPack(p, { preserveBuiltInFlag: true }));
const BUILTIN_MAP = new Map(BUILTIN_DOMAIN_PACKS.map(p => [p.id, p]));
export function isBuiltInDomainPackId(packId = '') {
    return BUILTIN_MAP.has(sanitizeSlug(packId, ''));
}
export function getBuiltInDomainPack(packId = DEFAULT_DOMAIN_PACK_ID) {
    const normId = sanitizeSlug(packId, DEFAULT_DOMAIN_PACK_ID);
    return (BUILTIN_MAP.get(normId) || BUILTIN_MAP.get(DEFAULT_DOMAIN_PACK_ID));
}
export function validateDomainPackCandidate(raw = {}, { requireUniqueId = false, existingPacks = [] } = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    const errors = [];
    if (!src) {
        return { ok: false, errors: ['Domain pack payload must be an object.'], pack: null };
    }
    const name = String(src.name || '').trim();
    if (!name || name.length < 2) {
        errors.push('Pack name must be at least 2 characters.');
    }
    const rawSlots = Array.isArray(src.workspaceSlots) ? src.workspaceSlots : [];
    if (rawSlots.length < MIN_PACK_SLOTS || rawSlots.length > MAX_PACK_SLOTS) {
        errors.push(`Workspace slots must contain between ${MIN_PACK_SLOTS} and ${MAX_PACK_SLOTS} slots.`);
    }
    const seenIds = new Set();
    rawSlots.forEach((sl, idx) => {
        const lbl = String(sl?.label || '').trim();
        const sId = sanitizeSlug(sl?.id || lbl, '');
        if (!lbl)
            errors.push(`Slot #${idx + 1} requires a display label.`);
        if (!sId)
            errors.push(`Slot #${idx + 1} requires a valid alphanumeric ID.`);
        else if (seenIds.has(sId))
            errors.push(`Duplicate workspace slot ID "${sId}".`);
        else
            seenIds.add(sId);
    });
    if (Array.isArray(src.milestones)) {
        src.milestones.forEach((m, idx) => {
            if (!m || (!m.label && !m.targetDateIso))
                return;
            if (!String(m.label || '').trim())
                errors.push(`Milestone #${idx + 1} requires a label.`);
            const dStr = String(m.targetDateIso || m.date || '').trim();
            const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dStr);
            let validCalendarDate = false;
            if (dm) {
                const y = Number(dm[1]);
                const mo = Number(dm[2]);
                const d = Number(dm[3]);
                const check = new Date(Date.UTC(y, mo - 1, d));
                validCalendarDate =
                    check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d;
            }
            if (!validCalendarDate) {
                errors.push(`Milestone #${idx + 1} date must be a valid calendar YYYY-MM-DD.`);
            }
        });
    }
    const rawId = String(src.id || '').trim().toLowerCase();
    const candidateId = isReservedPackId(rawId) ? '' : sanitizeSlug(src.id || name, '');
    if (!candidateId) {
        errors.push(isReservedPackId(rawId) ? `Pack ID "${rawId}" is reserved.` : 'Pack ID cannot be empty.');
    }
    else if (requireUniqueId && Array.isArray(existingPacks) && existingPacks.some((p) => p.id === candidateId)) {
        errors.push(`A Domain Pack with ID "${candidateId}" already exists.`);
    }
    if (errors.length) {
        return { ok: false, errors, pack: null };
    }
    const normalized = normalizeDomainPack(src, {
        preserveBuiltInFlag: BUILTIN_MAP.has(candidateId),
    });
    return { ok: true, errors: [], pack: normalized };
}
export function mergeDomainPacksRegistry(customOrOverridePacks = [], activePackId = DEFAULT_DOMAIN_PACK_ID) {
    const overrideMap = new Map();
    const customMap = new Map();
    for (const raw of Array.isArray(customOrOverridePacks) ? customOrOverridePacks : []) {
        if (!raw || typeof raw !== 'object')
            continue;
        const rawId = String(raw.id || '').trim().toLowerCase();
        if (rawId && isReservedPackId(rawId))
            continue;
        const norm = normalizeDomainPack(raw, { preserveBuiltInFlag: BUILTIN_MAP.has(sanitizeSlug(raw.id, '')) });
        if (isReservedPackId(norm.id))
            continue;
        if (BUILTIN_MAP.has(norm.id)) {
            if (raw.hasOverride === false)
                continue;
            overrideMap.set(norm.id, { ...norm, isBuiltIn: true, hasOverride: true });
        }
        else {
            customMap.set(norm.id, { ...norm, isBuiltIn: false, hasOverride: false });
        }
    }
    const packs = BUILTIN_DOMAIN_PACKS.map(bp => overrideMap.get(bp.id) || bp).concat(Array.from(customMap.values()));
    const reqId = sanitizeSlug(activePackId, DEFAULT_DOMAIN_PACK_ID);
    const activePack = packs.find(p => p.id === reqId) || packs.find(p => p.id === DEFAULT_DOMAIN_PACK_ID) || packs[0];
    return {
        packs,
        activePackId: activePack.id,
        activePack,
    };
}
export function duplicateDomainPack(sourcePack, existingPacks = [], customName = '') {
    const base = normalizeDomainPack(sourcePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID));
    const usedIds = new Set([
        ...BUILTIN_DOMAIN_PACKS.map(p => p.id),
        ...(Array.isArray(existingPacks) ? existingPacks.map((p) => p.id) : []),
    ]);
    const nextName = String(customName || `${base.name} (Custom)`).trim().slice(0, 64);
    const stem = sanitizeSlug(nextName, `${base.id}-custom`).slice(0, 38);
    let nextId = stem;
    let n = 2;
    while (usedIds.has(nextId)) {
        nextId = `${stem.slice(0, 34)}-${n}`;
        n += 1;
    }
    return normalizeDomainPack({
        ...base,
        id: nextId,
        name: nextName,
        shortLabel: nextName.slice(0, 24),
        isBuiltIn: false,
        hasOverride: false,
        updatedAt: new Date().toISOString(),
    });
}
// ---------------------------------------------------------------------------
// JSON & Portable Markdown (YAML Frontmatter) Import / Export Codec
// ---------------------------------------------------------------------------
export function serializeDomainPackToJson(pack) {
    const norm = normalizeDomainPack(pack, { preserveBuiltInFlag: isBuiltInDomainPackId(pack?.id) });
    return JSON.stringify({
        schema: 'aikb-domain-pack/v1',
        ...norm,
    }, null, 2);
}
export function parseDomainPackFromJson(jsonText = '') {
    try {
        const parsed = JSON.parse(String(jsonText || '').trim());
        if (parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed) &&
            parsed.schema !== undefined &&
            parsed.schema !== 'aikb-domain-pack/v1') {
            return {
                ok: false,
                format: 'json',
                errors: [`Unsupported Domain Pack schema: ${String(parsed.schema)}`],
                pack: null,
            };
        }
        const checked = validateDomainPackCandidate(parsed);
        if (!checked.ok) {
            return { ok: false, format: 'json', errors: checked.errors, pack: null };
        }
        return { ok: true, format: 'json', errors: [], pack: checked.pack };
    }
    catch (err) {
        return {
            ok: false,
            format: 'json',
            errors: [`Invalid JSON: ${err?.message || 'parse error'}`],
            pack: null,
        };
    }
}
function escapeYamlScalar(val) {
    const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
    if (!s || /[:#\[\]{},&*!|>'"%@`]/.test(s)) {
        return JSON.stringify(s);
    }
    return s;
}
export function serializeDomainPackToMarkdown(pack) {
    const norm = normalizeDomainPack(pack, { preserveBuiltInFlag: isBuiltInDomainPackId(pack?.id) });
    const lines = [
        '---',
        `schema: aikb-domain-pack/v1`,
        `id: ${escapeYamlScalar(norm.id)}`,
        `name: ${escapeYamlScalar(norm.name)}`,
        `shortLabel: ${escapeYamlScalar(norm.shortLabel)}`,
        `tagline: ${escapeYamlScalar(norm.tagline)}`,
        `rapidCalcEnabled: ${norm.capabilities.rapidCalcEnabled ? 'true' : 'false'}`,
        `audioCompanionLabel: ${escapeYamlScalar(norm.capabilities.audioCompanionLabel)}`,
        `trackerLabel: ${escapeYamlScalar(norm.capabilities.trackerLabel)}`,
        `defaultGmailQuery: ${escapeYamlScalar(norm.defaultGmailQuery)}`,
        `gmailAlertKeywords: ${JSON.stringify(norm.gmailAlertKeywords)}`,
        'slots:',
    ];
    for (const sl of norm.workspaceSlots) {
        lines.push(`  - id: ${escapeYamlScalar(sl.id)}`);
        lines.push(`    label: ${escapeYamlScalar(sl.label)}`);
        lines.push(`    shortLabel: ${escapeYamlScalar(sl.shortLabel)}`);
        lines.push(`    accent: ${escapeYamlScalar(sl.accent)}`);
        lines.push(`    description: ${escapeYamlScalar(sl.description)}`);
        lines.push(`    keywords: ${JSON.stringify(sl.keywords)}`);
    }
    if (norm.milestones.length) {
        lines.push('milestones:');
        for (const ms of norm.milestones) {
            lines.push(`  - id: ${escapeYamlScalar(ms.id)}`);
            lines.push(`    label: ${escapeYamlScalar(ms.label)}`);
            lines.push(`    targetDateIso: ${escapeYamlScalar(ms.targetDateIso)}`);
        }
    }
    else {
        lines.push('milestones: []');
    }
    lines.push('---', '');
    lines.push(`# ${norm.name}`, '');
    if (norm.tagline)
        lines.push(norm.tagline, '');
    lines.push('## Coordinator Persona', '', norm.persona.coordinatorPrompt || 'Provide accurate, source-cited guidance.', '');
    lines.push('## Worker Instructions', '', norm.persona.workerPrompt || 'Execute focused sub-tasks with [S1]/[S2] citations.', '');
    lines.push('## Voice Companion Persona', '', norm.persona.voicePrompt || 'Conduct concise voice practice.', '');
    lines.push('## Tracker Tag Format', '', '```', norm.persona.trackerTagHint, '```', '');
    if (norm.persona.starterPrompts.length) {
        lines.push('## Starter Prompts', '');
        for (const sp of norm.persona.starterPrompts) {
            const escapedLabel = String(sp.label || '').replace(/=>/g, '\\=>');
            lines.push(`- [${sp.kind}] ${escapedLabel} => ${sp.value}`);
        }
        lines.push('');
    }
    if (norm.workflows.routineTemplates.length) {
        lines.push('## Routine Templates (JSON)', '', '```json', JSON.stringify(norm.workflows.routineTemplates, null, 2), '```', '');
    }
    if (norm.autonomousProfile) {
        lines.push('## Autonomous Profile (JSON)', '', '```json', JSON.stringify(norm.autonomousProfile, null, 2), '```', '');
    }
    return lines.join('\n');
}
function unquoteYamlVal(raw = '', parseErrors, fieldLabel = '') {
    const s = String(raw || '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        try {
            if (s.startsWith('"'))
                return JSON.parse(s);
            return s.slice(1, -1);
        }
        catch {
            return s.slice(1, -1);
        }
    }
    if (s === 'true')
        return true;
    if (s === 'false')
        return false;
    if (s.startsWith('[')) {
        try {
            const parsed = JSON.parse(s);
            if (!Array.isArray(parsed)) {
                if (parseErrors)
                    parseErrors.push(`Expected JSON array for ${fieldLabel || 'frontmatter field'}.`);
                return [];
            }
            return parsed;
        }
        catch (err) {
            if (parseErrors) {
                parseErrors.push(`Invalid JSON array for ${fieldLabel || 'frontmatter field'}: ${err?.message || 'parse error'}`);
            }
            return [];
        }
    }
    return s;
}
export function parseDomainPackFromMarkdown(mdText = '') {
    const raw = String(mdText || '').replace(/\r\n/g, '\n').trim();
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!fmMatch) {
        return {
            ok: false,
            format: 'markdown',
            errors: ['Markdown Domain Pack must begin with --- YAML frontmatter --- block.'],
            pack: null,
        };
    }
    const fmLines = fmMatch[1].split('\n');
    const body = fmMatch[2] || '';
    const parseErrors = [];
    const isBlockedFmKey = (k) => k === '__proto__' || k === 'constructor' || k === 'prototype';
    const meta = Object.create(null);
    meta.workspaceSlots = [];
    meta.milestones = [];
    let activeListKey = '';
    let currentItem = null;
    for (const line of fmLines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#'))
            continue;
        if (/^(slots|milestones):\s*(\[\])?$/.test(trimmed)) {
            const key = trimmed.split(':')[0].trim();
            activeListKey = key;
            currentItem = null;
            continue;
        }
        if (activeListKey && /^\s*-\s+([a-zA-Z0-9_]+):\s*(.*)$/.test(line)) {
            const m = line.match(/^\s*-\s+([a-zA-Z0-9_]+):\s*(.*)$/);
            currentItem = Object.create(null);
            if (!isBlockedFmKey(m[1])) {
                currentItem[m[1]] = unquoteYamlVal(m[2], parseErrors, `${activeListKey}.${m[1]}`);
            }
            else {
                parseErrors.push(`Blocked forbidden frontmatter key "${m[1]}".`);
            }
            if (activeListKey === 'slots')
                meta.workspaceSlots.push(currentItem);
            else if (activeListKey === 'milestones')
                meta.milestones.push(currentItem);
            continue;
        }
        if (activeListKey && currentItem && /^\s{2,}([a-zA-Z0-9_]+):\s*(.*)$/.test(line)) {
            const m = line.match(/^\s{2,}([a-zA-Z0-9_]+):\s*(.*)$/);
            if (!isBlockedFmKey(m[1])) {
                currentItem[m[1]] = unquoteYamlVal(m[2], parseErrors, `${activeListKey}.${m[1]}`);
            }
            else {
                parseErrors.push(`Blocked forbidden frontmatter key "${m[1]}".`);
            }
            continue;
        }
        const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
        if (kv) {
            activeListKey = '';
            currentItem = null;
            if (!isBlockedFmKey(kv[1])) {
                meta[kv[1]] = unquoteYamlVal(kv[2], parseErrors, kv[1]);
            }
            else {
                parseErrors.push(`Blocked forbidden frontmatter key "${kv[1]}".`);
            }
        }
    }
    const extractSection = (heading) => {
        const re = new RegExp(`(?:^|\\n)##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=\\n##\\s+|$)`, 'i');
        const m = body.match(re);
        return m ? m[1].trim() : '';
    };
    const coordPrompt = extractSection('Coordinator Persona');
    const workerPrompt = extractSection('Worker Instructions');
    const voicePrompt = extractSection('Voice Companion Persona');
    const trackerBlock = extractSection('Tracker Tag Format')
        .replace(/^```[^\n]*\n?/, '')
        .replace(/\n?```$/, '')
        .trim();
    const startersRaw = extractSection('Starter Prompts');
    const starterPrompts = [];
    if (startersRaw) {
        for (const line of startersRaw.split('\n')) {
            const m = line.match(/^\s*[-*]\s+\[(batch|prompt)\]\s+((?:\\=>|(?!=>).)+?)\s*=>\s*(.+)$/i);
            if (m) {
                starterPrompts.push({
                    kind: m[1].toLowerCase(),
                    label: m[2].replace(/\\=>/g, '=>').trim(),
                    value: m[3].trim(),
                });
            }
        }
    }
    let routineTemplates = [];
    const routinesSec = extractSection('Routine Templates \\(JSON\\)');
    if (routinesSec) {
        const jsonMatch = routinesSec.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (jsonMatch) {
            try {
                const parsedRtn = JSON.parse(jsonMatch[1]);
                if (Array.isArray(parsedRtn))
                    routineTemplates = parsedRtn;
                else
                    parseErrors.push('Routine Templates (JSON) must be a JSON array.');
            }
            catch (err) {
                parseErrors.push(`Invalid Routine Templates (JSON): ${err?.message || 'parse error'}`);
            }
        }
    }
    let autonomousProfile;
    const autoSec = extractSection('Autonomous Profile \\(JSON\\)');
    if (autoSec) {
        const jsonMatch = autoSec.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (jsonMatch) {
            try {
                const parsedAuto = JSON.parse(jsonMatch[1]);
                if (parsedAuto && typeof parsedAuto === 'object' && !Array.isArray(parsedAuto)) {
                    autonomousProfile = normalizeAutonomousCodingProfile(parsedAuto);
                }
                else {
                    parseErrors.push('Autonomous Profile (JSON) must be a JSON object.');
                }
            }
            catch (err) {
                parseErrors.push(`Invalid Autonomous Profile (JSON): ${err?.message || 'parse error'}`);
            }
        }
    }
    if (parseErrors.length) {
        return { ok: false, format: 'markdown', errors: parseErrors, pack: null };
    }
    const candidate = {
        id: meta.id || meta.name,
        name: meta.name || '',
        shortLabel: meta.shortLabel || meta.name || '',
        tagline: meta.tagline || '',
        workspaceSlots: meta.workspaceSlots,
        milestones: meta.milestones,
        gmailAlertKeywords: Array.isArray(meta.gmailAlertKeywords) ? meta.gmailAlertKeywords : [],
        defaultGmailQuery: typeof meta.defaultGmailQuery === 'string' ? meta.defaultGmailQuery : 'newer_than:7d',
        persona: {
            coordinatorPrompt: coordPrompt,
            workerPrompt,
            voicePrompt,
            trackerTagHint: trackerBlock,
            starterPrompts,
        },
        workflows: {
            routineTemplates,
        },
        capabilities: {
            rapidCalcEnabled: Boolean(meta.rapidCalcEnabled),
            audioCompanionLabel: meta.audioCompanionLabel || '',
            trackerLabel: meta.trackerLabel || '',
        },
        ...(autonomousProfile ? { autonomousProfile } : {}),
    };
    const checked = validateDomainPackCandidate(candidate);
    if (!checked.ok) {
        return { ok: false, format: 'markdown', errors: checked.errors, pack: null };
    }
    return { ok: true, format: 'markdown', errors: [], pack: checked.pack };
}
export function parseDomainPackImport(rawText = '') {
    const clean = String(rawText || '').trim();
    if (!clean) {
        return { ok: false, format: 'unknown', errors: ['Paste JSON or Markdown Domain Pack text to import.'], pack: null };
    }
    if (clean.startsWith('{')) {
        return parseDomainPackFromJson(clean);
    }
    return parseDomainPackFromMarkdown(clean);
}
// ============================================================================
// Code-pack connector helpers (consolidated in domain-packs.ts)
// ============================================================================
export const CODE_PACK_SLOT_IDS = Object.freeze([
    'architecture',
    'code',
    'ops',
]);
const CODE_PACK_IDS = new Set([
    'software-engineering',
    'coding',
    'code',
    'engineering',
    'swe',
]);
const CODE_PACK_ID_PATTERN_RE = /^(?:software-eng(?:ineering)?|coding-pack|code-pack)(?:[-_][a-z0-9]+)*$/i;
const NON_CODE_PACK_HINT_RE = /(?:^|[-_])(?:notes|study|bio|med|medical|exam|history|upsc|reading|essay|vocab|english|quant|maths|reasoning|banking|ssc|prelims|mains|interview|polity|economy|geography|literature|philosophy|sociology|law|ga|gk|rbi|sbi|ibps|nabard|sebi)(?:$|[-_])/i;
function isCodePackIdPattern(id) {
    return CODE_PACK_IDS.has(id) || (CODE_PACK_ID_PATTERN_RE.test(id) && !NON_CODE_PACK_HINT_RE.test(id));
}
export function isCodeDomainPack(packOrId) {
    if (!packOrId)
        return false;
    if (typeof packOrId === 'string') {
        const clean = packOrId.trim().toLowerCase();
        return isCodePackIdPattern(clean);
    }
    const id = String(packOrId.id || packOrId.packId || '').trim().toLowerCase();
    const profile = String(packOrId.profile || packOrId.category || packOrId.kind || '').trim().toLowerCase();
    if (CODE_PACK_IDS.has(id))
        return true;
    if (profile === 'code' || profile === 'coding' || profile === 'engineering')
        return true;
    if (packOrId.capabilities?.codingMode === true || packOrId.autonomousCodingProfile)
        return true;
    if (Array.isArray(packOrId.workspaceSlots)) {
        const slotIds = new Set(packOrId.workspaceSlots.map((s) => String(s?.id || s || '').trim().toLowerCase()));
        if (slotIds.has('architecture') && slotIds.has('code') && slotIds.has('ops'))
            return true;
    }
    return isCodePackIdPattern(id);
}
const VALID_SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VALID_REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VALID_BRANCH_RE = /^[A-Za-z0-9._/\-]+$/;
export const SLOT_CONNECTOR_PROVIDERS = Object.freeze([
    'github',
    'gitlab',
    'linear',
    'ci',
    'github_actions',
    'circleci',
    'jenkins',
    'google_workspace',
    'custom',
]);
export const PROVIDER_LABELS = Object.freeze({
    github: 'GitHub',
    gitlab: 'GitLab',
    linear: 'Linear',
    ci: 'CI Pipeline',
    github_actions: 'GitHub Actions',
    circleci: 'CircleCI',
    jenkins: 'Jenkins',
    google_workspace: 'Google Workspace',
    custom: 'Custom Webhook / API',
});
export const DEFAULT_CODE_SLOT_BINDINGS = Object.freeze({
    architecture: { provider: 'github', label: 'Architecture / RFCs', targetBranch: 'main' },
    code: { provider: 'github', label: 'Primary Repository', targetBranch: 'main' },
    ops: { provider: 'linear', label: 'Issues & Incidents', targetBranch: 'main' },
});
const DEFAULT_API_BASE_URLS = Object.freeze({
    github: 'https://api.github.com',
    gitlab: 'https://gitlab.com/api/v4',
    linear: 'https://api.linear.app/graphql',
    ci: 'https://api.github.com',
    github_actions: 'https://api.github.com',
});
export function normalizeSlotConnectorProvider(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s)
        return 'custom';
    if (s === 'gh' || s === 'github')
        return 'github';
    if (s === 'gl' || s === 'gitlab')
        return 'gitlab';
    if (s === 'linear' || s === 'lin')
        return 'linear';
    if (s === 'ci' || s === 'github_actions' || s === 'gha' || s === 'actions')
        return 'ci';
    if (s === 'workspace' || s === 'google_workspace' || s === 'gws')
        return 'google_workspace';
    if (s === 'circleci' || s === 'jenkins')
        return s;
    return SLOT_CONNECTOR_PROVIDERS.includes(s) ? s : 'custom';
}
export function maskConnectorSecret(raw) {
    const s = String(raw || '').trim();
    if (!s)
        return '';
    if (s.length <= 8)
        return '••••••';
    return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}
function isBlockedIpv4(ip) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
    if (!m)
        return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127)
        return true;
    if (a === 169 && b === 254)
        return true;
    if (a === 192 && b === 168)
        return true;
    if (a === 172 && b >= 16 && b <= 31)
        return true;
    if (a === 100 && b >= 64 && b <= 127)
        return true;
    if (a === 198 && (b === 18 || b === 19))
        return true;
    if (a >= 224)
        return true;
    return false;
}
function extractMappedIpv4FromIpv6(host) {
    const mappedPrefix = '(?:::(?:0{1,4}:){0,4}|(?:0{1,4}:){1,4}:|(?:0{1,4}:){5})ffff:';
    const dottedM = new RegExp(`^${mappedPrefix}(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})$`, 'i').exec(host);
    if (dottedM)
        return dottedM[1];
    const hexM = new RegExp(`^${mappedPrefix}([0-9a-f]{1,4}):([0-9a-f]{1,4})$`, 'i').exec(host);
    if (hexM) {
        const hi = Number.parseInt(hexM[1], 16);
        const lo = Number.parseInt(hexM[2], 16);
        return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
    const compatDottedM = /^::(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(host);
    if (compatDottedM)
        return compatDottedM[1];
    return null;
}
function parseIpv6Hextets(host) {
    if (!host.includes(':'))
        return null;
    let working = host;
    const ipv4Tail = /^(.+:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(working);
    if (ipv4Tail) {
        const o = [ipv4Tail[2], ipv4Tail[3], ipv4Tail[4], ipv4Tail[5]].map(Number);
        if (o.some(n => !Number.isInteger(n) || n < 0 || n > 255))
            return null;
        const hi = ((o[0] << 8) | o[1]).toString(16);
        const lo = ((o[2] << 8) | o[3]).toString(16);
        working = `${ipv4Tail[1]}${hi}:${lo}`;
    }
    const halves = working.split('::');
    if (halves.length > 2)
        return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const fillCount = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    if (halves.length === 1 && left.length !== 8)
        return null;
    if (halves.length === 2 && fillCount < 0)
        return null;
    const parts = [...left, ...Array(fillCount).fill('0'), ...right];
    if (parts.length !== 8)
        return null;
    const out = [];
    for (const p of parts) {
        if (!/^[0-9a-f]{1,4}$/i.test(p))
            return null;
        out.push(Number.parseInt(p, 16));
    }
    return out;
}
function isBlockedIpv6Hextets(h) {
    const isZeroPrefix = (count) => h.slice(0, count).every(v => v === 0);
    // ::/128 unspecified, ::1/128 loopback
    if (isZeroPrefix(7) && (h[7] === 0 || h[7] === 1))
        return true;
    // ::ffff:0:0/96 IPv4-mapped & ::ffff:0:0:0/96 IPv4-translated (RFC 2765)
    if (isZeroPrefix(5) && h[5] === 0xffff)
        return true;
    if (isZeroPrefix(4) && h[4] === 0xffff && h[5] === 0)
        return true;
    // ::/96 IPv4-compatible (deprecated)
    if (isZeroPrefix(6) && (h[6] !== 0 || h[7] > 1))
        return true;
    // 64:ff9b::/96 (RFC 6052 well-known NAT64) & 64:ff9b:1::/48 (RFC 8215 local-use NAT64)
    if (h[0] === 0x0064 && h[1] === 0xff9b && ((isZeroPrefix(0) && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 0x0001)) {
        return true;
    }
    // 100::/64 discard-only (RFC 6666)
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0)
        return true;
    // 2001:0000::/32 Teredo (RFC 4380) & 2001:db8::/32 documentation (RFC 3849)
    if (h[0] === 0x2001 && (h[1] === 0x0000 || h[1] === 0x0db8))
        return true;
    // 2002::/16 6to4 (RFC 3056)
    if (h[0] === 0x2002)
        return true;
    // fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast
    if ((h[0] & 0xfe00) === 0xfc00)
        return true;
    if ((h[0] & 0xffc0) === 0xfe80)
        return true;
    if ((h[0] & 0xff00) === 0xff00)
        return true;
    return false;
}
function isBlockedInternalHostname(hostnameRaw) {
    const host = String(hostnameRaw || '')
        .trim()
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '');
    if (!host)
        return true;
    if (host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '::' ||
        host === '0:0:0:0:0:0:0:1' ||
        host === '0:0:0:0:0:0:0:0') {
        return true;
    }
    if (host === '169.254.169.254' || host === 'metadata.google.internal')
        return true;
    if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost'))
        return true;
    if (isBlockedIpv4(host))
        return true;
    const mappedV4 = extractMappedIpv4FromIpv6(host);
    if (mappedV4 && isBlockedIpv4(mappedV4))
        return true;
    const h = parseIpv6Hextets(host);
    if (h && isBlockedIpv6Hextets(h))
        return true;
    if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host) ||
        /^fe[89ab][0-9a-f]:/i.test(host) ||
        /^ff[0-9a-f]{2}:/i.test(host) ||
        /^64:ff9b::/i.test(host) ||
        /^2002:/i.test(host)) {
        return true;
    }
    return false;
}
export function validateApiBaseUrl(rawUrl, provider = 'custom') {
    const clean = String(rawUrl || '').trim();
    if (!clean) {
        return { ok: true, url: DEFAULT_API_BASE_URLS[normalizeSlotConnectorProvider(provider)] || '' };
    }
    let parsed;
    try {
        parsed = new URL(clean);
    }
    catch {
        return { ok: false, url: '', error: 'apiBaseUrl must be a valid HTTPS URL.' };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, url: '', error: 'apiBaseUrl must use HTTPS.' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, url: '', error: 'apiBaseUrl must not contain embedded credentials.' };
    }
    if (isBlockedInternalHostname(parsed.hostname)) {
        return { ok: false, url: '', error: 'apiBaseUrl cannot target loopback, private, or metadata addresses.' };
    }
    return { ok: true, url: parsed.toString().replace(/\/$/, '') };
}
export function validateRepoConnectorInput(slotIdRaw, inputRaw = {}) {
    const errors = [];
    const slotId = String(slotIdRaw || inputRaw?.slotId || '').trim().toLowerCase();
    if (!VALID_SLOT_RE.test(slotId)) {
        errors.push('Slot ID must match /^[a-z0-9][a-z0-9_-]{0,31}$/.');
    }
    const input = inputRaw && typeof inputRaw === 'object' ? inputRaw : {};
    const defaultProvider = DEFAULT_CODE_SLOT_BINDINGS[slotId]?.provider || 'custom';
    const provider = normalizeSlotConnectorProvider(input.provider || defaultProvider);
    const label = String(input.label || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.label || slotId).trim().slice(0, 80);
    const repoSlug = String(input.repoSlug || '').trim().slice(0, 160);
    if (repoSlug) {
        const slugParts = repoSlug.split('/');
        const hasInvalidSlugPart = slugParts.length !== 2 ||
            slugParts.some(seg => !seg ||
                seg.startsWith('-') ||
                seg.startsWith('.') ||
                seg.endsWith('.') ||
                seg.toLowerCase().endsWith('.lock') ||
                seg.includes('..'));
        if (!VALID_REPO_SLUG_RE.test(repoSlug) || hasInvalidSlugPart) {
            errors.push('repoSlug must be in "owner/repo" format.');
        }
    }
    const rawBranch = String(input.targetBranch || 'main').trim();
    if (rawBranch.length > 100) {
        errors.push('targetBranch must be 100 characters or fewer.');
    }
    if (rawBranch &&
        (!VALID_BRANCH_RE.test(rawBranch) ||
            rawBranch.includes('..') ||
            rawBranch.includes('//') ||
            rawBranch.includes('@{') ||
            rawBranch.startsWith('-') ||
            rawBranch.startsWith('.') ||
            rawBranch.startsWith('/') ||
            rawBranch.endsWith('.') ||
            rawBranch.endsWith('/') ||
            rawBranch.toLowerCase().endsWith('.lock'))) {
        errors.push('targetBranch contains invalid git ref characters.');
    }
    const targetBranch = rawBranch.slice(0, 100);
    const apiCheck = validateApiBaseUrl(input.apiBaseUrl, provider);
    if (!apiCheck.ok) {
        errors.push(apiCheck.error || 'apiBaseUrl must be a valid HTTPS URL.');
    }
    const ciWorkflow = String(input.ciWorkflow || '').trim().slice(0, 120);
    const projectKey = String(input.projectKey || '').trim().slice(0, 64);
    if (provider === 'linear' && !projectKey) {
        errors.push('Linear connectors require a projectKey.');
    }
    const enabled = input.enabled !== false;
    const clearToken = Boolean(input.clearToken);
    const token = typeof input.token === 'string' && input.token.trim()
        ? input.token.trim()
        : undefined;
    if (errors.length > 0) {
        return { ok: false, errors, normalized: null };
    }
    return {
        ok: true,
        errors: [],
        normalized: {
            slotId,
            provider,
            label,
            repoSlug,
            targetBranch,
            apiBaseUrl: apiCheck.url,
            ciWorkflow,
            projectKey,
            enabled,
            clearToken,
            token,
        },
    };
}
export function serializePublicConnectorBinding(record = {}) {
    const token = String(record.token || '');
    const slotId = String(record.slotId || '').trim().toLowerCase();
    const hasToken = token.length > 0 || Boolean(record.hasToken);
    const maskedToken = token
        ? maskConnectorSecret(token)
        : String(record.maskedToken || '');
    return {
        slotId,
        provider: normalizeSlotConnectorProvider(record.provider || slotId || 'custom'),
        label: String(record.label || slotId || 'Connector'),
        repoSlug: String(record.repoSlug || ''),
        targetBranch: String(record.targetBranch || 'main'),
        apiBaseUrl: String(record.apiBaseUrl || ''),
        ciWorkflow: String(record.ciWorkflow || ''),
        projectKey: String(record.projectKey || ''),
        enabled: record.enabled !== false,
        connected: Boolean(hasToken || record.repoSlug || record.projectKey),
        hasToken,
        brokered: Boolean(record.brokered || record.brokerHandle),
        maskedToken,
        tokenPreview: maskedToken,
        updatedAt: record.updatedAt || null,
    };
}
export function buildCodePackBriefSummary(input = {}) {
    const sessions = Array.isArray(input.sessions) ? input.sessions : [];
    const connectors = Array.isArray(input.connectors) ? input.connectors : [];
    const toNonNegInt = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
    };
    const totalModifiedFiles = sessions.reduce((acc, s) => acc + toNonNegInt(s?.modifiedCount), 0);
    const totalErrors = sessions.reduce((acc, s) => acc + toNonNegInt(s?.errorCount), 0);
    const totalWarnings = sessions.reduce((acc, s) => acc + toNonNegInt(s?.warningCount), 0);
    const connectedCount = connectors.filter(c => c?.connected).length;
    const totalSlots = connectors.length || CODE_PACK_SLOT_IDS.length;
    const openPrCount = toNonNegInt(input.openPrCount);
    const activeBranch = String(input.activeBranch || sessions[0]?.branch || 'main');
    const rows = [];
    if (totalErrors > 0) {
        rows.push({
            tag: 'Failing',
            title: `${totalErrors} failing check${totalErrors === 1 ? '' : 's'}`,
            detail: `${totalWarnings} warning${totalWarnings === 1 ? '' : 's'} across active worktree${sessions.length === 1 ? '' : 's'}.`,
        });
    }
    if (openPrCount > 0) {
        rows.push({
            tag: 'PR Stack',
            title: `${openPrCount} open PR${openPrCount === 1 ? '' : 's'}`,
            detail: `Active branch: ${activeBranch}.`,
        });
    }
    if (connectedCount > 0) {
        rows.push({
            tag: 'Connectors',
            title: `${connectedCount}/${totalSlots} Repo/CI slots linked`,
            detail: connectors.filter(c => c?.connected).map(c => `${c.slotId}:${c.provider}`).join(', '),
        });
    }
    let headline = 'Local Repo Status ready';
    if (sessions.length > 0) {
        const parts = [
            `${sessions.length} worktree${sessions.length === 1 ? '' : 's'} (${activeBranch})`,
        ];
        if (totalModifiedFiles > 0)
            parts.push(`${totalModifiedFiles} modified`);
        if (totalErrors > 0)
            parts.push(`${totalErrors} failing check${totalErrors === 1 ? '' : 's'}`);
        if (openPrCount > 0)
            parts.push(`${openPrCount} open PR${openPrCount === 1 ? '' : 's'}`);
        if (connectedCount > 0)
            parts.push(`${connectedCount}/${totalSlots} Repo/CI slots linked`);
        headline = parts.join(' · ');
    }
    else if (connectedCount > 0) {
        headline = `Local Repo Status ready · ${connectedCount}/${totalSlots} Repo/CI slots linked`;
    }
    return {
        headline,
        activeBranch,
        sessionCount: sessions.length,
        totalModifiedFiles,
        modifiedFilesCount: totalModifiedFiles,
        totalErrors,
        errorCount: totalErrors,
        totalWarnings,
        warningCount: totalWarnings,
        openPrCount,
        connectedSlots: connectedCount,
        connectedSlotsCount: connectedCount,
        totalSlots,
        rows,
        sessions: sessions.slice(0, 6),
        updatedAt: new Date().toISOString(),
    };
}
export function getPackFunctionScope(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    return {
        isCodePack,
        profile: isCodePack ? 'code' : 'study',
        packKindLabel: isCodePack ? 'Code Pack' : 'Study Pack',
        showStudio: !isCodePack,
        showAudioCoach: !isCodePack,
        showCardsDueStat: !isCodePack,
        showCodeWorkbench: isCodePack,
        showCodeSlashTools: isCodePack,
        showCodingTools: isCodePack,
        navPacksLabel: isCodePack ? 'Docs' : 'Packs',
        navJourneyLabel: isCodePack ? 'Risk Log' : 'Journey',
        mobileArtifactsLabel: isCodePack ? 'Artifacts / Code' : 'Artifacts',
        moreMenuAriaLabel: isCodePack ? 'More coding tools' : 'More workspace tools',
    };
}
/**
 * Bucket-1 & Bucket-3 runtime policy: disable quota/prompt-heavy agentic
 * optimizations and coding/experimental boundaries by default for study packs
 * (e.g., SBI PO 2027) while keeping them enabled for Code packs and explicit
 * opt-in callers.
 */
export function getStudyRuntimeFeatureDefaults(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    return {
        isCodePack,
        enableFocusTools: isCodePack ? 'auto' : false,
        enablePlanCache: isCodePack,
        enableSleepTimeCompute: isCodePack,
        enableSpeculativeToolCache: isCodePack,
        enableIptc: isCodePack,
        enableSharedContextStore: isCodePack,
        enableCheckpointElision: isCodePack,
    };
}
export function getDomainPackChromeCopy(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    if (isCodePack) {
        return {
            isCodePack: true,
            quickActionLabel: 'Code Worktree',
            contextSummaryLabel: 'Coding workspace is part of the Code pack',
            inputPlaceholder: 'Ask to localize, plan, edit, test, or review code...',
            inputAriaLabel: 'Coding command or prompt',
            statusKeysPrefix: 'Local code mode',
            briefKicker: 'Repo & CI Brief',
            briefPrimaryBtn: 'Run Checks',
            briefSecondaryBtn: 'Add Task',
            briefTertiaryBtn: 'Schedule Audit',
            briefAccountsBtn: 'Connectors',
            briefPrimaryPrompt: 'Inspect the active coding session, run checks, and summarize next steps.',
            briefIdleHeadline: 'No active repo brief yet',
            briefIdleSubtitle: 'Link a repo or CI connector to monitor status and checks.',
            briefLocalHeadline: 'Local coding workspace active',
            statusReadyLabel: 'Local code mode ready',
            statusOfflineLabel: 'Offline · Add an API key to run coding turns',
            workerFallbackTitle: 'Coding Worker',
            emptySubtitle: 'Ask to localize, plan, edit, test, or review code in this workspace.',
            keyModalTitle: 'API Keys & Providers',
            starterButtons: [
                { label: 'Repo Status', prompt: 'Summarize the active worktree status, modified files, and branch state.' },
                { label: 'Failing Tests', prompt: 'Run failing tests, localize the root cause, and propose a minimal fix.' },
                { label: 'Open PRs', prompt: 'Review open PR stack items, risks, and pending verification gates.' },
            ],
        };
    }
    return {
        isCodePack: false,
        quickActionLabel: 'Quick Study',
        contextSummaryLabel: 'Live context · Study Workspace',
        inputPlaceholder: 'Ask a question, plan study blocks, or run a quiz...',
        inputAriaLabel: 'Tutor prompt',
        statusKeysPrefix: 'Local study mode',
        briefKicker: "Today's Brief",
        briefPrimaryBtn: 'Practice Now',
        briefSecondaryBtn: 'Add Task',
        briefTertiaryBtn: 'Schedule',
        briefAccountsBtn: 'Accounts',
        briefPrimaryPrompt: 'Give me a focused practice drill based on today’s priorities.',
        briefIdleHeadline: 'No synced brief yet',
        briefIdleSubtitle: 'Connect Google Workspace or open a study session to populate today’s plan.',
        briefLocalHeadline: 'Local study brief active',
        statusReadyLabel: 'Local study mode ready',
        statusOfflineLabel: 'Offline · Add an API key to start studying',
        workerFallbackTitle: 'Study Worker',
        emptySubtitle: 'Ask a question, plan study blocks, or launch a focused quiz.',
        keyModalTitle: 'API Keys & Models',
        starterButtons: [
            { label: 'Weak Topics Drill', prompt: 'Drill my weakest topics with timed questions and concise explanations.' },
            { label: 'Mistake Radar', prompt: 'Review my recent mistakes and extract recurring conceptual traps.' },
            { label: 'Revision Plan', prompt: 'Build a focused revision block for today.' },
        ],
    };
}
//# sourceMappingURL=domain-packs.js.map