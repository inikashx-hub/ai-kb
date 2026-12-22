// Pre-Retrieval Curriculum-Gated Admissibility & Syllabus Node Bitmasks
// CHSR-RRF & CERB (arXiv:2609.02913): enforce exam, stage, subject & syllabus_node gating
// BEFORE Stage-1 FDE routing, FliX bitvector intersections, and Stage-2 BM25F/vector scoring.
// Pure zero-dependency module (safe across Node, Workers, and Browsers).
export const CURRICULUM_STAGES = [
    "prelims",
    "mains",
    "descriptive",
    "interview",
];
export const STAGE_BIT_BY_NAME = {
    prelims: 1 << 0, // 1
    mains: 1 << 1, // 2
    descriptive: 1 << 2, // 4
    interview: 1 << 3, // 8
};
export const EXAM_BIT_BY_NAME = {
    "sbi-po": 1 << 0, // 1
    "sbi-clerk": 1 << 1, // 2
    "ibps-po": 1 << 2, // 4
    "ibps-clerk": 1 << 3, // 8
    "rbi-grade-b": 1 << 4, // 16
    "rbi-assistant": 1 << 5, // 32
    upsc: 1 << 6, // 64
    ssc: 1 << 7, // 128
    regulatory: 1 << 8, // 256
    general: 1 << 9, // 512
};
const RAW_SYLLABUS_NODES = [
    {
        id: "quant-speed-math",
        bitIndex: 0,
        subject: "quant",
        stages: ["prelims"],
        label: "Speed Math, Simplification, Approximation, Number Series & Quadratic",
    },
    {
        id: "quant-arithmetic",
        bitIndex: 1,
        subject: "quant",
        stages: ["prelims", "mains"],
        label: "Arithmetic (Ratio, Percentage, SI/CI, P&L, TSD, Time & Work, Mixtures)",
    },
    {
        id: "quant-di-prelims",
        bitIndex: 2,
        subject: "quant",
        stages: ["prelims", "mains"],
        label: "Standard Data Interpretation (Bar, Line, Pie, Tabular, Basic Caselet)",
    },
    {
        id: "quant-di-mains",
        bitIndex: 3,
        subject: "quant",
        stages: ["mains"],
        label: "Mains High-Level DI, Variable/Missing DI, Data Sufficiency, Q1/Q2 & P&C/Prob",
    },
    {
        id: "reasoning-prelims",
        bitIndex: 4,
        subject: "reasoning",
        stages: ["prelims"],
        label: "Prelims Reasoning (Syllogism, Inequality, Alphanumeric, Blood Relation, Basic Puzzles)",
    },
    {
        id: "reasoning-mains-puzzles",
        bitIndex: 5,
        subject: "reasoning",
        stages: ["mains"],
        label: "Mains Reasoning (Multi-Variable Puzzles, Machine I/O, Coded Blood Relation/Direction)",
    },
    {
        id: "reasoning-critical",
        bitIndex: 6,
        subject: "reasoning",
        stages: ["mains"],
        label: "Critical & Verbal Reasoning (Inference, Assumption, Course of Action, Argument)",
    },
    {
        id: "english-grammar-vocab",
        bitIndex: 7,
        subject: "english",
        stages: ["prelims", "mains"],
        label: "Grammar, Error Spotting, Phrase Replacement, Cloze & Para Jumbles",
    },
    {
        id: "english-rc-inference",
        bitIndex: 8,
        subject: "english",
        stages: ["prelims", "mains"],
        label: "Reading Comprehension, Editorial Inference, Tone & Vocab in Context",
    },
    {
        id: "descriptive-essay-letter",
        bitIndex: 9,
        subject: "descriptive",
        stages: ["descriptive"],
        label: "Mains Descriptive Writing (Economic/Banking Essays, Formal Letters & Precis)",
    },
    {
        id: "ga-monetary-policy",
        bitIndex: 10,
        subject: "general-awareness",
        stages: ["mains", "interview"],
        label: "RBI Monetary Policy (MPC, Repo, SDF, MSF, CRR, SLR, Inflation & Liquidity)",
    },
    {
        id: "ga-banking-regulation",
        bitIndex: 11,
        subject: "general-awareness",
        stages: ["mains", "interview"],
        label: "Banking Regulation, Basel/CRAR/PCA, PSL, NBFC, Insolvency & RBI Circulars",
    },
    {
        id: "ga-payment-systems",
        bitIndex: 12,
        subject: "general-awareness",
        stages: ["mains", "interview"],
        label: "Digital Payments & Infrastructure (UPI, NPCI, NEFT, RTGS, IMPS, CBDC e-Rupee)",
    },
    {
        id: "ga-budget-economy",
        bitIndex: 13,
        subject: "general-awareness",
        stages: ["mains", "interview"],
        label: "Union Budget, Economic Survey, Fiscal Deficit, GDP, SEBI & Financial Markets",
    },
    {
        id: "ga-govt-schemes",
        bitIndex: 14,
        subject: "general-awareness",
        stages: ["mains", "interview"],
        label: "Government Banking & Social Schemes (PMJDY, Mudra, PMSBY, PMJJBY, APY, PLI)",
    },
    {
        id: "ga-current-affairs",
        bitIndex: 15,
        subject: "general-awareness",
        stages: ["mains"],
        label: "Current Banking Affairs, Committees, Appointments, MoUs & Rankings",
    },
    {
        id: "interview-gepi",
        bitIndex: 16,
        subject: "general-awareness",
        stages: ["interview"],
        label: "Interview, Group Exercise (GE) & Psychometric Banking Awareness",
    },
    {
        id: "computer-aptitude",
        bitIndex: 17,
        subject: "reasoning",
        stages: ["mains"],
        label: "Computer Aptitude (Networking, DBMS, Memory & Logic Gates)",
    },
];
export const SYLLABUS_NODES = RAW_SYLLABUS_NODES.map(n => ({
    ...n,
    mask: 1 << n.bitIndex,
}));
export const SYLLABUS_NODE_BY_ID = Object.fromEntries(SYLLABUS_NODES.map(n => [n.id, n]));
export const SYLLABUS_BIT_BY_ID = Object.fromEntries(SYLLABUS_NODES.map(n => [n.id, n.mask]));
const EXAM_ALIAS_MAP = {
    sbipo: "sbi-po",
    "sbi-po": "sbi-po",
    "sbi po": "sbi-po",
    sbi_po: "sbi-po",
    sbiclerk: "sbi-clerk",
    "sbi-clerk": "sbi-clerk",
    "sbi clerk": "sbi-clerk",
    sbi_clerk: "sbi-clerk",
    "sbi-ja": "sbi-clerk",
    "junior-associate": "sbi-clerk",
    ibpspo: "ibps-po",
    "ibps-po": "ibps-po",
    "ibps po": "ibps-po",
    ibps_po: "ibps-po",
    ibpsclerk: "ibps-clerk",
    "ibps-clerk": "ibps-clerk",
    "ibps clerk": "ibps-clerk",
    ibps_clerk: "ibps-clerk",
    rbigradeb: "rbi-grade-b",
    "rbi-grade-b": "rbi-grade-b",
    "rbi grade b": "rbi-grade-b",
    "rbi-assistant": "rbi-assistant",
    "rbi assistant": "rbi-assistant",
    upsc: "upsc",
    "upsc-cse": "upsc",
    "upsc cse": "upsc",
    ias: "upsc",
    ssc: "ssc",
    "ssc-cgl": "ssc",
    "ssc cgl": "ssc",
    regulatory: "regulatory",
    general: "general",
};
const STAGE_ALIAS_MAP = {
    prelims: "prelims",
    prelim: "prelims",
    preliminary: "prelims",
    pre: "prelims",
    "phase-1": "prelims",
    "phase-i": "prelims",
    "tier-1": "prelims",
    "tier-i": "prelims",
    mains: "mains",
    main: "mains",
    "phase-2": "mains",
    "phase-ii": "mains",
    "tier-2": "mains",
    "tier-ii": "mains",
    descriptive: "descriptive",
    desc: "descriptive",
    essay: "descriptive",
    letter: "descriptive",
    "phase-3": "descriptive",
    interview: "interview",
    gepi: "interview",
    "ge-pi": "interview",
    "group-exercise": "interview",
    psychometric: "interview",
    viva: "interview",
};
const SYLLABUS_ALIAS_MAP = {
    "speed-math": "quant-speed-math",
    simplification: "quant-speed-math",
    approximation: "quant-speed-math",
    "number-series": "quant-speed-math",
    quadratic: "quant-speed-math",
    arithmetic: "quant-arithmetic",
    "si-ci": "quant-arithmetic",
    "profit-and-loss": "quant-arithmetic",
    "profit-loss": "quant-arithmetic",
    percentage: "quant-arithmetic",
    "time-and-work": "quant-arithmetic",
    "time-speed-distance": "quant-arithmetic",
    "mixtures-alligation": "quant-arithmetic",
    "ratio-proportion": "quant-arithmetic",
    "prelims-di": "quant-di-prelims",
    "data-interpretation": "quant-di-prelims",
    "mains-di": "quant-di-mains",
    "data-sufficiency": "quant-di-mains",
    "quantity-comparison": "quant-di-mains",
    "caselet-di": "quant-di-mains",
    "prelims-reasoning": "reasoning-prelims",
    syllogism: "reasoning-prelims",
    inequality: "reasoning-prelims",
    "mains-puzzles": "reasoning-mains-puzzles",
    "machine-input-output": "reasoning-mains-puzzles",
    "critical-reasoning": "reasoning-critical",
    grammar: "english-grammar-vocab",
    adjectives: "english-grammar-vocab",
    cloze: "english-grammar-vocab",
    "para-jumbles": "english-grammar-vocab",
    "error-spotting": "english-grammar-vocab",
    "reading-comprehension": "english-rc-inference",
    rc: "english-rc-inference",
    descriptive: "descriptive-essay-letter",
    "essay-writing": "descriptive-essay-letter",
    "letter-writing": "descriptive-essay-letter",
    "monetary-policy": "ga-monetary-policy",
    mpc: "ga-monetary-policy",
    "repo-rate": "ga-monetary-policy",
    "banking-regulation": "ga-banking-regulation",
    "banking-awareness": "ga-banking-regulation",
    basel: "ga-banking-regulation",
    psl: "ga-banking-regulation",
    "rbi-circulars": "ga-banking-regulation",
    "payment-systems": "ga-payment-systems",
    upi: "ga-payment-systems",
    cbdc: "ga-payment-systems",
    "budget-economy": "ga-budget-economy",
    "union-budget": "ga-budget-economy",
    "economic-survey": "ga-budget-economy",
    "govt-schemes": "ga-govt-schemes",
    "government-schemes": "ga-govt-schemes",
    "current-affairs": "ga-current-affairs",
    interview: "interview-gepi",
    gepi: "interview-gepi",
    "computer-aptitude": "computer-aptitude",
};
function splitToNormalizedList(raw) {
    if (raw === null || raw === undefined)
        return [];
    const items = Array.isArray(raw) ? raw : String(raw).split(/[\s,|]+/);
    return items
        .map(v => String(v || "").trim().toLowerCase())
        .filter(Boolean);
}
function splitExamList(raw) {
    if (raw === null || raw === undefined)
        return [];
    const rawParts = Array.isArray(raw) ? raw : String(raw).split(/[,|;]+/);
    const out = [];
    for (const part of rawParts) {
        const clean = String(part || "").trim().toLowerCase().replace(/\s+/g, " ");
        if (!clean)
            continue;
        const hyphen = clean.replace(/[_\s]+/g, "-");
        if (EXAM_ALIAS_MAP[clean] || EXAM_ALIAS_MAP[hyphen]) {
            out.push(clean);
            continue;
        }
        const wsParts = clean.split(/\s+/).filter(Boolean);
        if (wsParts.length > 1 && wsParts.every(tok => Boolean(EXAM_ALIAS_MAP[tok] || EXAM_ALIAS_MAP[tok.replace(/_/g, "-")]))) {
            out.push(...wsParts);
        }
        else {
            out.push(clean);
        }
    }
    return out;
}
export function normalizeCurriculumExam(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!clean || clean === "all" || clean === "any" || clean === "*")
        return "";
    const hyphenated = clean.replace(/[_\s]+/g, "-");
    return EXAM_ALIAS_MAP[clean] || EXAM_ALIAS_MAP[hyphenated] || hyphenated;
}
export function normalizeCurriculumStage(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
    if (!clean || clean === "all" || clean === "any" || clean === "*")
        return "";
    if (clean in STAGE_ALIAS_MAP)
        return STAGE_ALIAS_MAP[clean];
    if (clean.includes("prelim"))
        return "prelims";
    if (clean.includes("descript") || clean.includes("essay"))
        return "descriptive";
    if (clean.includes("interview") || clean.includes("psychometric"))
        return "interview";
    if (clean.includes("main"))
        return "mains";
    return "";
}
export function normalizeCurriculumSyllabusNode(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/[_\s]+/g, "-");
    if (!clean || clean === "all" || clean === "any" || clean === "*")
        return "";
    if (SYLLABUS_NODE_BY_ID[clean])
        return clean;
    if (SYLLABUS_ALIAS_MAP[clean])
        return SYLLABUS_ALIAS_MAP[clean];
    const bare = clean.replace(/^(?:sbi-po|sbipo|quant|maths|reasoning|english|ga|general-awareness)[/:_-]+/, "");
    if (SYLLABUS_NODE_BY_ID[bare])
        return bare;
    if (SYLLABUS_ALIAS_MAP[bare])
        return SYLLABUS_ALIAS_MAP[bare];
    return clean;
}
export function computeExamMask(exams) {
    let mask = 0;
    for (const raw of exams) {
        const norm = normalizeCurriculumExam(raw);
        if (!norm)
            continue;
        mask |= EXAM_BIT_BY_NAME[norm] || 0;
    }
    return mask;
}
export function computeStageMask(stages) {
    let mask = 0;
    for (const raw of stages) {
        const norm = normalizeCurriculumStage(raw);
        if (!norm)
            continue;
        mask |= STAGE_BIT_BY_NAME[norm] || 0;
    }
    return mask;
}
export function computeSyllabusMask(nodes) {
    let mask = 0;
    for (const raw of nodes) {
        const norm = normalizeCurriculumSyllabusNode(raw);
        if (!norm)
            continue;
        mask |= SYLLABUS_BIT_BY_ID[norm] || 0;
    }
    return mask;
}
export function decodeExamMask(mask) {
    const m = Number(mask) || 0;
    if (m <= 0)
        return [];
    return Object.entries(EXAM_BIT_BY_NAME)
        .filter(([, bit]) => (m & bit) !== 0)
        .map(([name]) => name);
}
export function decodeStageMask(mask) {
    const m = Number(mask) || 0;
    if (m <= 0)
        return [];
    return CURRICULUM_STAGES.filter(st => (m & STAGE_BIT_BY_NAME[st]) !== 0);
}
export function decodeSyllabusMask(mask) {
    const m = Number(mask) || 0;
    if (m <= 0)
        return [];
    return SYLLABUS_NODES.filter(n => (m & n.mask) !== 0).map(n => n.id);
}
const NODE_TEXT_PATTERNS = [
    { re: /\b(?:simplification|approximation|number\s+series|missing\s+series|wrong\s+series|quadratic\s+equation|speed\s+math|bodmas)\b/i, nodeId: "quant-speed-math" },
    { re: /\b(?:percentage|ratio\s+(?:and|&)?\s*proportion|profit\s+(?:and|&)?\s*loss|simple\s+interest|compound\s+interest|si[/-]?ci|time\s+(?:and|&)\s*work|pipes?\s+(?:and|&)\s*cisterns?|time\s+speed\s+distance|boats?\s+(?:and|&)\s*streams?|mixtures?\s+(?:and|&)?\s*alligations?|partnership|ages)\b/i, nodeId: "quant-arithmetic" },
    { re: /\b(?:variable[- ]based\s+di|fill[- ]in[- ]the[- ]blank\s+di|data\s+sufficiency|quantity\s+(?:1|i)\s*(?:vs|and|&)\s*quantity\s*(?:2|ii)|q1\s*[/-]?\s*q2|mains\s+di|arithmetic\s+di|radar\s+di|funnel\s+di|candle[- ]?stick\s+di)\b/i, nodeId: "quant-di-mains" },
    { re: /\b(?:data\s+interpretation|bar\s+graph|line\s+graph|pie\s+chart|tabular\s+di|caselet)\b/i, nodeId: "quant-di-prelims" },
    { re: /\b(?:syllogism|coded\s+inequality|inequalities|alphanumeric\s+series|order\s+(?:and|&)\s*ranking|direction\s+sense|blood\s+relation)\b/i, nodeId: "reasoning-prelims" },
    { re: /\b(?:machine\s+input|input[- ]output|floor\s+(?:and|&)\s*flat|scheduling\s+puzzle|multi[- ]variable\s+puzzle|mains\s+puzzle|coded\s+blood\s+relation|coded\s+direction)\b/i, nodeId: "reasoning-mains-puzzles" },
    { re: /\b(?:critical\s+reasoning|course\s+of\s+action|statement\s+(?:and|&)\s*assumption|statement\s+(?:and|&)\s*argument|cause\s+(?:and|&)\s*effect|strong\s+and\s+weak\s+arguments)\b/i, nodeId: "reasoning-critical" },
    { re: /\b(?:descriptive|essay\s+writing|letter\s+writing|formal\s+letter|precis\s+writing)\b/i, nodeId: "descriptive-essay-letter" },
    { re: /\b(?:reading\s+comprehension|editorial\s+rc|tone\s+of\s+passage|inference\s+question)\b/i, nodeId: "english-rc-inference" },
    { re: /\b(?:error\s+spotting|sentence\s+improvement|phrase\s+replacement|cloze\s+test|para\s*jumble|adjectives?|prepositions?|tenses?|subject[- ]verb\s+agreement)\b/i, nodeId: "english-grammar-vocab" },
    { re: /\b(?:monetary\s+policy|mpc|repo\s+rate|reverse\s+repo|sdf|standing\s+deposit\s+facility|msf|marginal\s+standing\s+facility|crr|slr|open\s+market\s+operations|omo|laff?|laf|inflation\s+targeting|cpi\s+inflation|rbi\s+policy)\b/i, nodeId: "ga-monetary-policy" },
    { re: /\b(?:basel|crar|cet1|priority\s+sector\s+lending|psl|npa|prompt\s+corrective\s+action|pca\s+framework|ibc|insolvency|nbfc|scale[- ]based\s+regulation|master\s+direction|rbi\s+circular|dicgc|sarfaesi|small\s+finance\s+bank|payment\s+bank)\b/i, nodeId: "ga-banking-regulation" },
    { re: /\b(?:upi|npci|neft|rtgs|imps|cbdc|digital\s+rupee|e-rupee|aeps|bbps|cheque\s+truncation|cts|rupay|nach|fastag)\b/i, nodeId: "ga-payment-systems" },
    { re: /\b(?:union\s+budget|economic\s+survey|fiscal\s+deficit|revenue\s+deficit|primary\s+deficit|gdp\s+forecast|gdp\s+growth|sebi|capital\s+market|disinvestment|capex|fpi|fii|reit|invit)\b/i, nodeId: "ga-budget-economy" },
    { re: /\b(?:pmjdy|jan\s+dhan|mudra|pmmy|pmjjby|pmsby|atal\s+pension|apy|stand[- ]up\s+india|pli\s+scheme|financial\s+inclusion|svanidhi|sukanya\s+samriddhi)\b/i, nodeId: "ga-govt-schemes" },
    { re: /\b(?:current\s+affairs|monthly\s+ga|banking\s+appointments?|summit|mou|committee\s+head|pib\s+release|awards\s+(?:and|&)\s*honours)\b/i, nodeId: "ga-current-affairs" },
    { re: /\b(?:interview|group\s+exercise|ge[- ]pi|psychometric\s+test|hr\s+question)\b/i, nodeId: "interview-gepi" },
    { re: /\b(?:computer\s+aptitude|dbms|osi\s+model|tcp[/-]ip|flowchart|logic\s+gate|binary\s+conversion)\b/i, nodeId: "computer-aptitude" },
];
export function inferSyllabusNodesFromText({ topicKey = "", subject = "", title = "", snippet = "", category = "", authorityKind = "", stage = "", allowSubjectFallback = true, } = {}) {
    const combined = `${topicKey} ${subject} ${title} ${snippet} ${category}`.trim();
    const nodes = new Set();
    for (const { re, nodeId } of NODE_TEXT_PATTERNS) {
        if (re.test(combined)) {
            nodes.add(nodeId);
        }
    }
    const subj = String(subject || "").trim().toLowerCase();
    const normStage = normalizeCurriculumStage(stage);
    if (normStage === "descriptive" || subj === "descriptive") {
        nodes.add("descriptive-essay-letter");
    }
    if (normStage === "interview") {
        nodes.add("interview-gepi");
    }
    if (!nodes.size && authorityKind) {
        if (authorityKind === "central_bank")
            nodes.add("ga-banking-regulation");
        else if (authorityKind === "regulator" || authorityKind === "budget_survey")
            nodes.add("ga-budget-economy");
        else if (authorityKind === "govt_press")
            nodes.add("ga-govt-schemes");
    }
    if (allowSubjectFallback && !nodes.size && subj) {
        if (subj === "general-awareness" || subj === "ga" || subj === "banking") {
            nodes.add("ga-current-affairs");
        }
        else if (subj === "maths" || subj === "quant") {
            if (normStage === "mains")
                nodes.add("quant-di-mains");
            else if (normStage === "prelims")
                nodes.add("quant-speed-math");
        }
        else if (subj === "reasoning") {
            if (normStage === "mains")
                nodes.add("reasoning-mains-puzzles");
            else if (normStage === "prelims")
                nodes.add("reasoning-prelims");
        }
        else if (subj === "english") {
            nodes.add("english-grammar-vocab");
        }
    }
    return Array.from(nodes);
}
const NON_TARGET_EXAM_RE = /\b(upsc(?:\s+cse)?|civil\s+services|ias\b|ips\b|ssc(?:\s+cgl|\s+chsl|\s+mts)?|sbi\s+clerk|ibps\s+clerk|junior\s+associate|cat\s+20\d{2}|gate\s+20\d{2})\b/i;
export function resolveItemCurriculumProfile(rawTarget) {
    if (!rawTarget || typeof rawTarget !== "object") {
        return {
            exams: [],
            examMask: 0,
            stages: [],
            stageMask: 0,
            syllabusNodes: [],
            syllabusMask: 0,
            hasExplicitExam: false,
            hasExplicitStage: false,
            hasExplicitSyllabus: false,
            hasAnyCurriculumTag: false,
        };
    }
    const target = rawTarget;
    const sm = (target.syllabus_meta || target.syllabusMeta || null);
    const cm = (target.curriculum || null);
    // 1. Explicit exams
    const examList = new Set();
    for (const raw of [target.exam, ...(Array.isArray(target.exams) ? target.exams : []), sm?.exam, cm?.exam, ...(Array.isArray(cm?.exams) ? cm.exams : [])]) {
        const ne = normalizeCurriculumExam(raw);
        if (ne)
            examList.add(ne);
    }
    let examMask = Number(target.exam_mask ?? target.examMask ?? sm?.exam_mask ?? sm?.examMask ?? cm?.exam_mask ?? cm?.examMask ?? 0) || 0;
    for (const id of decodeExamMask(examMask))
        examList.add(id);
    const hasExplicitExam = examList.size > 0 || examMask > 0;
    if (!examList.size) {
        const tkey = String(target.topic_key || target.topicKey || target.key || "").trim().toLowerCase();
        const prefix = tkey.split("/")[0];
        const np = normalizeCurriculumExam(prefix);
        if (np && EXAM_BIT_BY_NAME[np]) {
            examList.add(np);
        }
        else {
            const hintText = `${target.title || ""} ${target.doc_id || ""} ${target.url || ""} ${target.session || target.session_title || ""}`;
            const nonTarget = hintText.match(NON_TARGET_EXAM_RE);
            if (nonTarget) {
                const ne = normalizeCurriculumExam(nonTarget[1]);
                if (ne)
                    examList.add(ne);
            }
            else if (/\bsbi\s*po\b/i.test(hintText)) {
                examList.add("sbi-po");
            }
        }
    }
    examMask |= computeExamMask(examList);
    // 2. Explicit syllabus_nodes & bitmask
    const syllabusList = new Set();
    for (const raw of [
        target.syllabus_node,
        target.syllabusNode,
        ...(Array.isArray(target.syllabus_nodes) ? target.syllabus_nodes : []),
        ...(Array.isArray(target.syllabusNodes) ? target.syllabusNodes : []),
        sm?.syllabusNode,
        ...(Array.isArray(sm?.syllabusNodes) ? sm.syllabusNodes : []),
        cm?.syllabusNode,
        ...(Array.isArray(cm?.syllabusNodes) ? cm.syllabusNodes : []),
    ]) {
        const ns = normalizeCurriculumSyllabusNode(raw);
        if (ns)
            syllabusList.add(ns);
    }
    let syllabusMask = Number(target.syllabus_mask ?? target.syllabusMask ?? sm?.syllabusMask ?? cm?.syllabusMask ?? 0) || 0;
    for (const id of decodeSyllabusMask(syllabusMask))
        syllabusList.add(id);
    const hasExplicitSyllabus = syllabusList.size > 0 || syllabusMask > 0;
    // 3. Explicit stages & bitmask
    const stageList = new Set();
    for (const raw of [
        target.stage,
        ...(Array.isArray(target.stages) ? target.stages : []),
        sm?.stage,
        ...(Array.isArray(sm?.stages) ? sm.stages : []),
        cm?.stage,
        ...(Array.isArray(cm?.stages) ? cm.stages : []),
    ]) {
        const st = normalizeCurriculumStage(raw);
        if (st)
            stageList.add(st);
    }
    let stageMask = Number(target.stage_mask ?? target.stageMask ?? sm?.stageMask ?? cm?.stageMask ?? 0) || 0;
    for (const st of decodeStageMask(stageMask))
        stageList.add(st);
    const hasExplicitStage = stageList.size > 0 || stageMask > 0;
    // 4. Conservative derivation of syllabus & stage ONLY when syllabus/title/topic metadata carries clear domain cues
    if (!hasExplicitSyllabus) {
        const rawKeywords = Array.isArray(target.top_keywords)
            ? target.top_keywords
            : Array.isArray(target.keywords)
                ? target.keywords
                : [];
        const rawConcepts = Array.isArray(target.concepts) ? target.concepts : [];
        const snippetParts = [
            String(target.summary || target.preview || target.snippet || ""),
            rawKeywords.slice(0, 12).map(x => String(x || "")).join(" "),
            rawConcepts.slice(0, 8).map(x => String(x || "")).join(" "),
        ].filter(Boolean);
        const inferredNodes = inferSyllabusNodesFromText({
            topicKey: String(target.topic_key || target.topicKey || target.key || ""),
            subject: String(target.subject || target.source_subject || ""),
            title: String(target.title || ""),
            snippet: snippetParts.join(" "),
            category: String(target.kind || target.category || ""),
            authorityKind: String(sm?.authorityKind || ""),
            stage: Array.from(stageList)[0] || "",
            allowSubjectFallback: false,
        });
        for (const n of inferredNodes)
            syllabusList.add(n);
    }
    syllabusMask |= computeSyllabusMask(syllabusList);
    if (!hasExplicitStage) {
        const hintText = `${target.title || ""} ${target.session || target.session_title || ""} ${target.topic_key || target.topicKey || ""}`;
        for (const tok of ["prelims", "mains", "descriptive", "interview"]) {
            if (new RegExp(`\\b${tok}\\b`, "i").test(hintText)) {
                stageList.add(tok);
            }
        }
        if (!stageList.size && syllabusList.size > 0) {
            for (const nid of syllabusList) {
                const def = SYLLABUS_NODE_BY_ID[nid];
                if (def) {
                    for (const st of def.stages)
                        stageList.add(st);
                }
            }
        }
    }
    stageMask |= computeStageMask(stageList);
    const exams = Array.from(examList);
    const stages = Array.from(stageList);
    const syllabusNodes = Array.from(syllabusList);
    return {
        exams,
        examMask,
        stages,
        stageMask,
        syllabusNodes,
        syllabusMask,
        hasExplicitExam,
        hasExplicitStage,
        hasExplicitSyllabus,
        hasAnyCurriculumTag: exams.length > 0 || stageMask > 0 || syllabusMask > 0,
    };
}
export function normalizeCurriculumPredicates(params = {}) {
    const src = params && typeof params === "object" ? params : {};
    // Exam normalization (preserve multi-word names like "SBI PO" and "RBI Grade B")
    const rawExamValues = splitExamList(src.examFilter ?? src.exams ?? src.exam ?? src.activeExam);
    const examTargetsList = Array.from(new Set(rawExamValues.map(normalizeCurriculumExam).filter(Boolean)));
    const examSet = examTargetsList.length ? new Set(examTargetsList) : null;
    let examMask = Number(src.examMask ?? src.exam_mask ?? 0) || 0;
    examMask |= computeExamMask(examTargetsList);
    // Stage normalization
    const rawStageValues = [
        ...splitToNormalizedList(src.stages ?? src.stageFilter ?? src.stage),
    ];
    const stageTargetsSet = new Set();
    for (const rv of rawStageValues) {
        const st = normalizeCurriculumStage(rv);
        if (st)
            stageTargetsSet.add(st);
    }
    let stageMask = Number(src.stageMask ?? src.stage_mask ?? 0) || 0;
    for (const st of decodeStageMask(stageMask))
        stageTargetsSet.add(st);
    const stageTargetsList = Array.from(stageTargetsSet);
    const stageSet = stageTargetsList.length ? stageTargetsSet : null;
    stageMask |= computeStageMask(stageTargetsList);
    // Syllabus node normalization
    const rawSyllabusValues = [
        ...splitToNormalizedList(src.syllabusNodes ?? src.syllabus_nodes ?? src.syllabusNode ?? src.syllabus_node),
    ];
    const syllabusSetTmp = new Set();
    for (const rv of rawSyllabusValues) {
        const ns = normalizeCurriculumSyllabusNode(rv);
        if (ns)
            syllabusSetTmp.add(ns);
    }
    let syllabusMask = Number(src.syllabusMask ?? src.syllabus_mask ?? 0) || 0;
    for (const nid of decodeSyllabusMask(syllabusMask))
        syllabusSetTmp.add(nid);
    const syllabusList = Array.from(syllabusSetTmp);
    const syllabusSet = syllabusList.length ? syllabusSetTmp : null;
    syllabusMask |= computeSyllabusMask(syllabusList);
    const curriculumStrict = Boolean(src.curriculumStrict ?? src.strictCurriculumGate ?? false);
    const activeCurriculumFilters = [];
    if (examSet || examMask > 0)
        activeCurriculumFilters.push("exam");
    if (stageSet || stageMask > 0)
        activeCurriculumFilters.push("stage");
    if (syllabusSet || syllabusMask > 0)
        activeCurriculumFilters.push("syllabus");
    return {
        examTargets: examTargetsList.length ? examTargetsList : null,
        examSet,
        examMask,
        stageTargets: stageTargetsList.length ? stageTargetsList : null,
        stageSet,
        stageMask,
        syllabusNodes: syllabusList.length ? syllabusList : null,
        syllabusSet,
        syllabusMask,
        curriculumStrict,
        hasCurriculumPredicates: activeCurriculumFilters.length > 0,
        activeCurriculumFilters,
    };
}
export function matchesCurriculumPredicates(target, predicates, opts = {}) {
    if (!predicates || !predicates.hasCurriculumPredicates)
        return true;
    if (!target || typeof target !== "object")
        return false;
    const strict = opts.strict !== undefined ? Boolean(opts.strict) : Boolean(predicates.curriculumStrict);
    const prof = resolveItemCurriculumProfile(target);
    // 1. Exam gate
    const wantExamSet = predicates.examSet;
    const wantExamMask = Number(predicates.examMask || 0);
    if ((wantExamSet && wantExamSet.size > 0) || wantExamMask > 0) {
        if (prof.exams.length > 0 || prof.examMask > 0) {
            const maskHit = wantExamMask > 0 && prof.examMask > 0 && (prof.examMask & wantExamMask) !== 0;
            const setHit = Boolean(wantExamSet && prof.exams.some(e => wantExamSet.has(e)));
            if (!maskHit && !setHit)
                return false;
        }
        else if (strict) {
            return false;
        }
    }
    // 2. Stage bitmask gate
    const wantStageSet = predicates.stageSet;
    const wantStageMask = Number(predicates.stageMask || 0);
    if ((wantStageSet && wantStageSet.size > 0) || wantStageMask > 0) {
        if (prof.stageMask > 0 || prof.stages.length > 0) {
            const maskHit = wantStageMask > 0 && prof.stageMask > 0 && (prof.stageMask & wantStageMask) !== 0;
            const setHit = Boolean(wantStageSet && prof.stages.some(st => wantStageSet.has(st)));
            if (!maskHit && !setHit)
                return false;
        }
        else if (strict) {
            return false;
        }
    }
    // 3. Syllabus node bitmask gate
    const wantSylSet = predicates.syllabusSet;
    const wantSylMask = Number(predicates.syllabusMask || 0);
    if ((wantSylSet && wantSylSet.size > 0) || wantSylMask > 0) {
        if (prof.syllabusMask > 0 || prof.syllabusNodes.length > 0) {
            const maskHit = wantSylMask > 0 && prof.syllabusMask > 0 && (prof.syllabusMask & wantSylMask) !== 0;
            const setHit = Boolean(wantSylSet && prof.syllabusNodes.some(sn => wantSylSet.has(sn)));
            if (!maskHit && !setHit)
                return false;
        }
        else if (strict) {
            return false;
        }
    }
    return true;
}
//# sourceMappingURL=curriculum.js.map