// PYQ-compendium-driven daily current affairs planning, chapter matching, and trap tagging.
// Grounded in distilled/kb/document-bf3fcd-patterns-master.md (18 chapters) and ch01..ch18 pattern docs.
export const PYQ_COMPENDIUM_CHAPTERS = [
    {
        id: 'ch01',
        number: 1,
        title: 'RBI & Monetary Policy',
        patternFile: 'document-bf3fcd-ch01-rbi-monetary-policy-224-qs-pattern.md',
        questionCount: 224,
        keywords: [
            'rbi', 'reserve bank', 'monetary policy', 'mpc', 'repo rate', 'reverse repo', 'sdf', 'msf',
            'bank rate', 'crr', 'slr', 'laf', 'ndtl', 'omr', 'omo', 'inflation', 'cpi', 'cbdc', 'e-rupee',
            'pca', 'prompt corrective action', 'nbfc', 'ucb', 'sfb', 'rrb', 'basel', 'crar', 'tier 1',
            'circular', 'master direction', 'penalty', 'ombudsman', 'fema', 'lrs', 'ecb', 'psl', 'anbc',
            'neft', 'rtgs', 'imps', 'upi', 'npci', 'utkarsh', 'udgam', 'pravah', 'sachet', 'dakch', 'daksh',
        ],
        archetypes: ['Numerical Threshold', 'Portal / CBDC / Digital', 'Static Mechanics', 'Regulatory Action / Penalty', 'Committee / Report'],
        examinerTraps: ['Old vs revised rate/limit/date trap', 'Entity prefix confusion (SCB vs UCB vs SFB vs LAB)', 'NOT / Exclusion trap', 'Single-letter acronym isolation'],
        preferredDomains: ['rbi.org.in', 'm.rbi.org.in', 'npci.org.in', 'pib.gov.in'],
        recommendedFeeds: ['rbi_rss', 'pib_rss'],
    },
    {
        id: 'ch02',
        number: 2,
        title: 'Banking & Financial Awareness',
        patternFile: 'document-bf3fcd-ch02-banking-financial-awareness-pattern.md',
        questionCount: 642,
        keywords: [
            'bank', 'banking', 'sbi', 'sebi', 'irdai', 'pfrda', 'nabard', 'sidbi', 'exim', 'nhb', 'nafbid', 'nabfid',
            'psb', 'public sector bank', 'private bank', 'foreign bank', 'payment bank', 'fintech', 'upi',
            'credit card', 'debit card', 'kcc', 'mudra', 'bond', 'g-sec', 'g-secs', 't-bill', 'commercial paper',
            'certificate of deposit', 'mutual fund', 'etf', 'ipo', 'npa', 'narcl', 'arc', 'insolvency', 'ibc',
            'nclt', 'insurance', 'bancassurance', 'reinsurance', 'annuity', 'pension', 'nps', 'apy', 'demat',
            'ifsc', 'micr', 'swift', 'bic', 'lei', 'ckyc', 'aadhaar', 'digilocker', 'account aggregator',
            'dvp', 'ccil', 't+1', 'when issued', 'secondary market', 'aif', 'syndicated loan', 'miga', 'control functions', 'outsourcing',
        ],
        archetypes: ['Numerical Threshold', 'Regulator / Ownership', 'New Product / Account / Portal', 'Penalty / Licence Action', 'Capital Market Instrument'],
        examinerTraps: ['Regulator misattribution (RBI vs SEBI vs IRDAI vs PFRDA)', 'Stakeholding / subsidiary ownership swap', 'Tiered slab / tenure / cap trap'],
        preferredDomains: ['rbi.org.in', 'sebi.gov.in', 'irdai.gov.in', 'nabard.org', 'sidbi.in', 'sbi.co.in', 'pib.gov.in'],
        recommendedFeeds: ['rbi_rss', 'sebi_rss', 'pib_rss'],
    },
    {
        id: 'ch03',
        number: 3,
        title: 'Indian Economy & Union Budget',
        patternFile: 'document-bf3fcd-ch03-indian-economy-union-budget-pattern.md',
        questionCount: 156,
        keywords: [
            'budget', 'union budget', 'economic survey', 'gdp', 'gnp', 'gva', 'fiscal deficit', 'revenue deficit',
            'primary deficit', 'capex', 'capital expenditure', 'gst', 'tax', 'income tax', 'disinvestment',
            'inflation', 'wpi', 'cpi', 'iip', 'pmi', 'forex', 'foreign exchange', 'bop', 'cad', 'current account',
            'fdi', 'fpi', 'exports', 'imports', 'trade deficit', 'imf', 'world bank', 'oecd', 'adb', 'fitch',
            'moody', 's&p', 'crisil', 'icra', 'finance commission', 'niti aayog', 'msme', 'pli', 'growth forecast',
            'core sector', 'core industries', 'ici', 'base year', 'supplementary demands', 'provisional estimates', 'weightage', 'dpiit',
        ],
        archetypes: ['GDP / Forecast Revision', 'Budget Outlay / Allocation', 'Tax Slab / Threshold', 'Macroeconomic Indicator', 'Committee / Commission'],
        examinerTraps: ['FY25 vs FY26 vs FY27 projection swap', 'Agency attribution mismatch (IMF vs WB vs RBI vs ADB)', 'Nominal vs real / QoQ vs YoY confusion'],
        preferredDomains: ['indiabudget.gov.in', 'finmin.gov.in', 'pib.gov.in', 'rbi.org.in', 'dea.gov.in'],
        recommendedFeeds: ['budget_releases', 'pib_rss', 'rbi_rss'],
    },
    {
        id: 'ch04',
        number: 4,
        title: 'Government Schemes & Initiatives',
        patternFile: 'document-bf3fcd-ch04-government-schemes-in-2cc6f0-pattern.md',
        questionCount: 342,
        keywords: [
            'scheme', 'yojana', 'mission', 'abhiyan', 'portal', 'initiative', 'pm-', 'pradhan mantri',
            'pmay', 'pmjay', 'ayushman', 'pm-kisan', 'mudra', 'stand-up', 'svanidhi', 'vishwakarma',
            'surya ghar', 'pm-sgmby', 'jal jeevan', 'swachh', 'ujjwala', 'jan dhan', 'pmjdy', 'pmjjby', 'pmsby',
            'atal pension', 'sukanya', 'mahila samman', 'mgnrega', 'nrlm', 'smart city', 'amrut', 'gatishakti',
            'outlay', 'beneficiary', 'eligibility', 'subsidy', 'ministry', 'nodal agency', 'cabinet approved',
            'mnre', 'mohfw', 'nprd', 'rare disease', 'jansamarth', 'centres of excellence',
        ],
        archetypes: ['Scheme / Outlay', 'Eligibility / Age / Income Cap', 'Nodal Ministry / Agency', 'Launch Year / Validity Extension', 'Acronym Expansion'],
        examinerTraps: ['Ministry vs implementing agency mismatch', 'Central sector vs centrally sponsored funding ratio swap', 'Old vs revised outlay / deadline'],
        preferredDomains: ['pib.gov.in', 'india.gov.in', 'mygov.in', 'finmin.gov.in', 'indiabudget.gov.in'],
        recommendedFeeds: ['pib_rss', 'budget_releases'],
    },
    {
        id: 'ch05',
        number: 5,
        title: 'Appointments & Resignations',
        patternFile: 'document-bf3fcd-ch05-appointments-resignations-pattern.md',
        questionCount: 139,
        keywords: [
            'appointed', 'appointment', 'resigned', 'resignation', 'chairman', 'chairperson', 'md', 'ceo', 'cmd',
            'governor', 'deputy governor', 'president', 'prime minister', 'chief justice', 'cji', 'attorney general',
            'cag', 'cec', 'election commissioner', 'director general', 'secretary', 'secretary-general', 'ambassador', 'high commissioner',
            'succeeded', 'took charge', 'assumes charge', 'reappointed', 'tenure', 'committee head', 'brand ambassador', 'head of',
            'caretaker', 'article 111', 'appointments committee',
        ],
        archetypes: ['Committee / Appointment', 'Succession (Replaced Whom)', 'Tenure / Term Length', 'First / Youngest / Milestone'],
        examinerTraps: ['Interim vs permanent appointment confusion', 'Who succeeded whom trap', 'Similar-sounding PSU / bank chief swap'],
        preferredDomains: ['pib.gov.in', 'rbi.org.in', 'sebi.gov.in', 'sbi.co.in'],
        recommendedFeeds: ['pib_rss', 'rbi_rss'],
    },
    {
        id: 'ch06',
        number: 6,
        title: 'Awards & Honours',
        patternFile: 'document-bf3fcd-ch06-awards-honours-pattern.md',
        questionCount: 134,
        keywords: [
            'award', 'prize', 'honour', 'honor', 'nobel', 'padma', 'bharat ratna', 'booker', 'pulitzer',
            'oscar', 'academy award', 'bafta', 'grammy', 'jnanpith', 'saraswati samman', 'vyas samman',
            'dadasaheb phalke', 'khel ratna', 'arjuna', 'dronacharya', 'sahitya akademi', 'gallantry',
            'ashok chakra', 'ramon magsaysay', 'abel', 'turing', 'fields medal', 'best', 'conferred',
        ],
        archetypes: ['Award Winner & Category', 'Awarding Body / Country', 'Edition / Year Milestone', 'Citation / Work Honoured'],
        examinerTraps: ['Booker vs International Booker trap', 'Padma Vibhushan vs Padma Bhushan vs Padma Shri swap', 'Winner vs nominee / shortlist confusion'],
        preferredDomains: ['pib.gov.in', 'nobelprize.org'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch07',
        number: 7,
        title: 'Summits, Conferences & Events',
        patternFile: 'document-bf3fcd-ch07-summits-conferences-events-pattern.md',
        questionCount: 88,
        keywords: [
            'summit', 'conference', 'conclave', 'forum', 'g20', 'g7', 'brics', 'sco', 'asean', 'quad',
            'bimstec', 'saarc', 'cop', 'unfccc', 'davos', 'wef', 'un', 'unga', 'natgrid', 'global fintech',
            'hosted', 'host country', 'venue', 'edition', 'theme', 'declaration', 'inaugurated', 'expo',
        ],
        archetypes: ['Summit / Theme', 'Host City / Country', 'Edition Number', 'Next Host / Presidency'],
        examinerTraps: ['Current vs next vs previous host country trap', 'Theme wording substitution', 'Edition off-by-one error'],
        preferredDomains: ['pib.gov.in', 'mea.gov.in', 'un.org'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch08',
        number: 8,
        title: 'Reports, Indices & Rankings',
        patternFile: 'document-bf3fcd-ch08-reports-indices-rankings-pattern.md',
        questionCount: 166,
        keywords: [
            'report', 'index', 'ranking', 'rank', 'global', 'india rank', 'topped', 'hdi', 'human development',
            'happiness', 'innovation', 'competitiveness', 'hunger', 'press freedom', 'corruption', 'climate change',
            'gender gap', 'logistics', 'passport', 'henley', 'financial stability', 'world economic outlook',
            'ease of doing', 'niti aayog index', 'sdg', 'health index', 'energy transition', 'cybersecurity index',
        ],
        archetypes: ['Index / Ranking', 'Issuing Organisation', 'Top-Ranked Country', 'India Score vs Rank', 'Bottom / Total Countries'],
        examinerTraps: ['Score vs rank swap', 'Previous year rank vs current year rank', 'Publisher confusion (WEF vs UNDP vs World Bank vs WIPO)'],
        preferredDomains: ['pib.gov.in', 'rbi.org.in', 'worldbank.org', 'imf.org', 'who.int', 'un.org'],
        recommendedFeeds: ['pib_rss', 'rbi_rss'],
    },
    {
        id: 'ch09',
        number: 9,
        title: 'MoUs, Partnerships & Acquisitions',
        patternFile: 'document-bf3fcd-ch09-mous-partnerships-acq-a13df2-pattern.md',
        questionCount: 135,
        keywords: [
            'mou', 'memorandum of understanding', 'agreement', 'pact', 'partnership', 'collaboration',
            'acquisition', 'acquired', 'merger', 'merged', 'stake', 'joint venture', 'jv', 'tie-up',
            'loan agreement', 'credit line', 'financing', 'adb loan', 'world bank loan', 'aiib', 'ndb',
            'signed with', 'entered into', 'co-lending', 'strategic',
        ],
        archetypes: ['MoU / Acquisition', 'Deal Value / Loan Amount', 'Counterparties / Countries', 'Stake Percentage'],
        examinerTraps: ['USD vs INR crore amount swap', 'Acquirer vs target company reversal', 'Lender swap (ADB vs World Bank vs AIIB vs EIB)'],
        preferredDomains: ['pib.gov.in', 'rbi.org.in', 'sebi.gov.in', 'worldbank.org', 'adb.org'],
        recommendedFeeds: ['pib_rss', 'rbi_rss', 'sebi_rss'],
    },
    {
        id: 'ch10',
        number: 10,
        title: 'Science, Technology & Defence',
        patternFile: 'document-bf3fcd-ch10-science-technology-defence-pattern.md',
        questionCount: 216,
        keywords: [
            'isro', 'drdo', 'nasa', 'esa', 'jaxa', 'space', 'satellite', 'rocket', 'pslv', 'gslv', 'lvm3',
            'gaganyaan', 'chandrayaan', 'aditya', 'mission', 'missile', 'agni', 'brahmos', 'prithvi', 'akash',
            'submarine', 'ins ', 'frigate', 'destroyer', 'aircraft', 'tejas', 'rafale', 'exercise', 'naval',
            'military', 'army', 'air force', 'ai ', 'artificial intelligence', 'quantum', 'semiconductor',
            'supercomputer', 'vaccine', 'who', 'cyber', 'drone', 'uav',
            'electronic warfare', 'dlrl', 'shipborne', 'kuaizhou', 'centispace', 'beidou', 'orbit', 'bharat electronics',
        ],
        archetypes: ['Launch Vehicle / Payload', 'Defence Exercise / Partner / Venue', 'Range / Speed / Specification', 'AI / Tech Mission'],
        examinerTraps: ['Bilateral exercise partner country swap', 'Launch vehicle mismatch (PSLV vs GSLV vs LVM3)', 'Army vs Navy vs Air Force exercise mix-up'],
        preferredDomains: ['pib.gov.in', 'isro.gov.in', 'drdo.gov.in', 'mod.gov.in', 'nasa.gov'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch11',
        number: 11,
        title: 'Sports & Championships',
        patternFile: 'document-bf3fcd-ch11-sports-championships-pattern.md',
        questionCount: 159,
        keywords: [
            'sports', 'championship', 'tournament', 'cup', 'trophy', 'olympics', 'paralympics', 'asian games',
            'commonwealth', 'fifa', 'icc', 'cricket', 'ipl', 'wpl', 'bcci', 'chess', 'fide', 'grand slam',
            'wimbledon', 'australian open', 'french open', 'us open', 'badminton', 'hockey', 'football',
            'formula 1', 'f1', 'shooting', 'archery', 'athletics', 'medal', 'gold', 'winner', 'runner-up',
        ],
        archetypes: ['Tournament Winner / Runner-up', 'Host / Venue / Mascot', 'Medal Tally / Record', 'Player Country / Sport'],
        examinerTraps: ['Winner vs runner-up reversal', 'Men vs women / singles vs doubles category swap', 'Edition host confusion'],
        preferredDomains: ['pib.gov.in', 'olympics.com'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch12',
        number: 12,
        title: 'Books, Authors & Obituaries',
        patternFile: 'document-bf3fcd-ch12-books-authors-obituaries-pattern.md',
        questionCount: 74,
        keywords: [
            'book', 'author', 'authored', 'memoir', 'autobiography', 'biography', 'novel', 'released book',
            'obituary', 'passed away', 'died', 'veteran', 'former', 'notable death', 'condoled',
        ],
        archetypes: ['Book Title & Author', 'Obituary Profession / Award', 'Subject / Theme of Memoir'],
        examinerTraps: ['Book author vs person who launched/released the book', 'Deceased profession / state / highest honour mix-up'],
        preferredDomains: ['pib.gov.in'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch13',
        number: 13,
        title: 'Important Days & Themes',
        patternFile: 'document-bf3fcd-ch13-important-days-themes-pattern.md',
        questionCount: 77,
        keywords: [
            'important day', 'theme', 'world day', 'international day', 'national day', 'observed on',
            'celebrated on', 'commemorates', 'awareness day', 'week observed', 'environment day',
            'yoga day', 'health day', 'women day', 'literacy day', 'ozone day', 'wetlands day',
        ],
        archetypes: ['Observance Date', 'Annual Theme', 'Designating UN Body / Ministry'],
        examinerTraps: ['National vs International date difference (e.g. National vs World)', 'Last year theme vs current year theme'],
        preferredDomains: ['pib.gov.in', 'un.org', 'who.int'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch14',
        number: 14,
        title: 'International Organisations & HQ',
        patternFile: 'document-bf3fcd-ch14-international-organis-154fd8-pattern.md',
        questionCount: 146,
        keywords: [
            'headquarter', 'hq', 'organisation', 'organization', 'united nations', 'un', 'unesco', 'unicef',
            'who', 'wto', 'wipo', 'ilo', 'fao', 'imf', 'world bank', 'bis', 'fatf', 'fsb', 'oecd', 'iaea',
            'isa', 'cdri', 'adb', 'aiib', 'ndb', 'brics', 'nato', 'eu', 'opec', 'member country', 'joined',
        ],
        archetypes: ['Headquarters Location', 'New Member Addition', 'Chief / Director-General', 'Founding Year'],
        examinerTraps: ['Geneva vs Vienna vs Paris vs Rome vs Washington DC HQ swap', 'Member count off-by-one after new accession'],
        preferredDomains: ['un.org', 'imf.org', 'worldbank.org', 'who.int', 'wto.org', 'bis.org', 'pib.gov.in'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch15',
        number: 15,
        title: 'Indian Polity & Constitution',
        patternFile: 'document-bf3fcd-ch15-indian-polity-constitution-pattern.md',
        questionCount: 75,
        keywords: [
            'constitution', 'article', 'amendment', 'bill', 'act', 'parliament', 'lok sabha', 'rajya sabha',
            'supreme court', 'high court', 'judgment', 'verdict', 'bench', 'election', 'delimitation',
            'finance commission', 'directive principles', 'fundamental right', 'schedule', 'ordinance', 'cabinet',
        ],
        archetypes: ['Article / Amendment / Schedule', 'Act Provision / Effective Date', 'Supreme Court Ruling'],
        examinerTraps: ['Amendment Bill number vs enacted Amendment Act number', 'Article clause confusion'],
        preferredDomains: ['pib.gov.in', 'india.gov.in', 'sansad.in', 'sci.gov.in'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch16',
        number: 16,
        title: 'Geography, National Parks & Ramsar',
        patternFile: 'document-bf3fcd-ch16-geography-national-pa-e9cc71-pattern.md',
        questionCount: 148,
        keywords: [
            'national park', 'wildlife sanctuary', 'tiger reserve', 'biosphere', 'ramsar', 'wetland',
            'river', 'dam', 'project', 'port', 'airport', 'tunnel', 'expressway', 'highway', 'pass',
            'volcano', 'earthquake', 'cyclone', 'state bird', 'state animal', 'protected area', 'district', 'mineral', 'solar park', 'power plant',
            'fossil', 'species', 'paleontology', 'endemic', 'deccan traps', 'turtle', 'biodiversity',
        ],
        archetypes: ['State / District Location', 'Ramsar / Tiger Reserve Count', 'River / Tributary / Dam Pairing'],
        examinerTraps: ['Neighbouring state location swap', 'Total Ramsar / Tiger Reserve count drift after new additions'],
        preferredDomains: ['pib.gov.in', 'moef.gov.in', 'india.gov.in'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch17',
        number: 17,
        title: 'Art, Culture & Heritage',
        patternFile: 'document-bf3fcd-ch17-art-culture-heritage-pattern.md',
        questionCount: 88,
        keywords: [
            'unesco heritage', 'world heritage', 'gi tag', 'geographical indication', 'festival', 'dance',
            'classical dance', 'temple', 'museum', 'monument', 'intangible heritage', 'handicraft', 'culture',
            'commemorative', 'postage stamp', 'jataka', 'buddhist', 'india post',
        ],
        archetypes: ['GI Tag State / Product', 'UNESCO World Heritage Site', 'Festival / Dance / State'],
        examinerTraps: ['State attribution of GI tag or festival', 'Tentative list vs inscribed UNESCO site'],
        preferredDomains: ['pib.gov.in', 'unesco.org'],
        recommendedFeeds: ['pib_rss'],
    },
    {
        id: 'ch18',
        number: 18,
        title: 'Countries, Capitals & General Static GK',
        patternFile: 'document-bf3fcd-ch18-countries-capitals-ge-30ab33-pattern.md',
        questionCount: 66,
        keywords: [
            'capital', 'currency', 'country', 'border', 'strait', 'island', 'president of', 'prime minister of',
            'static gk', 'parliament name', 'official language', 'new currency', 'sovereign',
        ],
        archetypes: ['Capital & Currency Pairing', 'Country in News Static Anchor', 'Neighbouring / Maritime Geography'],
        examinerTraps: ['Administrative vs legislative capital swap', 'Similar currency name confusion (Peso / Dinar / Franc / Krone)'],
        preferredDomains: ['pib.gov.in', 'mea.gov.in'],
        recommendedFeeds: ['pib_rss'],
    },
];
const DAILY_CA_INTENT_RE = /\b(?:daily\s+(?:current\s+affairs|ca|ga|news|digest|briefing|update)|today(?:'s)?\s+(?:current\s+affairs|ca|ga|news|rbi|pib|updates?)|current\s+affairs|weekly\s+(?:current\s+affairs|ca|ga)|monthly\s+(?:current\s+affairs|ca)|banking\s+(?:ca|current\s+affairs)|pyq(?:s)?\b|previous\s+year\s+question(?:s)?|exam[- ]oriented\s+(?:news|ca|updates?)|high[- ]yield\s+(?:ca|current\s+affairs|ga))\b/i;
const WEEKLY_CA_RE = /\b(?:weekly|past\s+week|last\s+7\s+days|this\s+week)\b/i;
const TODAY_DAILY_CA_RE = /\b(?:daily|today(?:'s)?|yesterday|latest\s+news|this\s+morning)\b/i;
export const PYQ_DAILY_CA_EXCLUDED_DOMAINS = [
    'youtube.com',
    'youtu.be',
    'instagram.com',
    'facebook.com',
    'fb.com',
    'x.com',
    'twitter.com',
    'linkedin.com',
    'tiktok.com',
    'reddit.com',
    'pinterest.com',
    'threads.net',
    'traiconevents.com',
    'eventbrite.com',
    'meetup.com',
];
const MONTH_NAME_LIST = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_INDEX_BY_TOKEN = {
    january: 1, jan: 1,
    february: 2, feb: 2,
    march: 3, mar: 3,
    april: 4, apr: 4,
    may: 5,
    june: 6, jun: 6,
    july: 7, jul: 7,
    august: 8, aug: 8,
    september: 9, sep: 9, sept: 9,
    october: 10, oct: 10,
    november: 11, nov: 11,
    december: 12, dec: 12,
};
export function extractPyqTargetDateInfo(query = '', fallbackIsoDate) {
    const cleanFallback = /^\d{4}-\d{2}-\d{2}$/.test(String(fallbackIsoDate || '').slice(0, 10))
        ? String(fallbackIsoDate).slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    const q = String(query || '').trim();
    let yearNum = Number(cleanFallback.slice(0, 4));
    let monthNum = Number(cleanFallback.slice(5, 7));
    let dayNum = Number(cleanFallback.slice(8, 10));
    const isoMatch = q.match(/\b(20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/);
    const dmyTextMatch = q.match(/\b(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:of\s+)?(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s*,?\s*(20\d{2})\b/i);
    const mdyTextMatch = q.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s+(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s*,?\s*(20\d{2})\b/i);
    const slashMatch = q.match(/\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\b/);
    if (isoMatch) {
        yearNum = Number(isoMatch[1]);
        monthNum = Number(isoMatch[2]);
        dayNum = Number(isoMatch[3]);
    }
    else if (dmyTextMatch) {
        dayNum = Number(dmyTextMatch[1]);
        monthNum = MONTH_INDEX_BY_TOKEN[dmyTextMatch[2].toLowerCase()] || monthNum;
        yearNum = Number(dmyTextMatch[3]);
    }
    else if (mdyTextMatch) {
        monthNum = MONTH_INDEX_BY_TOKEN[mdyTextMatch[1].toLowerCase()] || monthNum;
        dayNum = Number(mdyTextMatch[2]);
        yearNum = Number(mdyTextMatch[3]);
    }
    else if (slashMatch) {
        dayNum = Number(slashMatch[1]);
        monthNum = Number(slashMatch[2]);
        yearNum = Number(slashMatch[3]);
    }
    const mm = String(Math.max(1, Math.min(12, monthNum))).padStart(2, '0');
    const dd = String(Math.max(1, Math.min(31, dayNum))).padStart(2, '0');
    const monthName = MONTH_NAME_LIST[Number(mm) - 1] || 'December';
    const monthShort = monthName.slice(0, 3);
    const isoDate = `${yearNum}-${mm}-${dd}`;
    return {
        isoDate,
        humanDate: `${Number(dd)} ${monthName} ${yearNum}`,
        monthYear: `${monthName} ${yearNum}`,
        dayMonthShort: `${Number(dd)} ${monthShort}`,
        year: String(yearNum),
    };
}
export function detectDailyCurrentAffairsIntent(query = '', opts = {}) {
    const q = String(query || '').trim();
    const isPyqExplicit = Boolean(opts.pyqFocus || /\b(?:pyq|previous\s+year\s+question|compendium|examiner\s+pattern|pattern\s+file)\b/i.test(q));
    const isDaily = Boolean(opts.dailyCurrentAffairs || DAILY_CA_INTENT_RE.test(q));
    let recencyHintDays = 0;
    if (isDaily) {
        if (TODAY_DAILY_CA_RE.test(q))
            recencyHintDays = 2;
        else if (WEEKLY_CA_RE.test(q))
            recencyHintDays = 7;
        else
            recencyHintDays = 3;
    }
    return { isDaily, isPyqExplicit, recencyHintDays };
}
export function matchPyqCompendiumChapters(query = '', maxChapters = 4) {
    const qLow = String(query || '').toLowerCase();
    const cap = Math.max(1, Math.min(8, maxChapters));
    const scored = [];
    for (const ch of PYQ_COMPENDIUM_CHAPTERS) {
        const matchedTerms = [];
        let kwScore = 0;
        for (const kw of ch.keywords) {
            const kwLow = kw.toLowerCase().trim();
            if (!kwLow)
                continue;
            if (kwLow.includes(' ')) {
                if (qLow.includes(kwLow)) {
                    kwScore += 3.2;
                    matchedTerms.push(kw);
                }
            }
            else {
                const re = new RegExp(`\\b${kwLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i');
                if (re.test(qLow)) {
                    kwScore += kwLow.length >= 5 ? 2.4 : 1.8;
                    matchedTerms.push(kw);
                }
            }
        }
        if (kwScore > 0) {
            // Weight prior gently by compendium historical question count so higher-yield chapters break ties
            const weightPrior = Math.log1p(ch.questionCount) * 0.25;
            scored.push({
                chapter: ch,
                score: Number((kwScore + weightPrior).toFixed(3)),
                matchedTerms: Array.from(new Set(matchedTerms)).slice(0, 6),
            });
        }
    }
    scored.sort((a, b) => b.score - a.score || b.chapter.questionCount - a.chapter.questionCount);
    if (scored.length > 0)
        return scored.slice(0, cap);
    // Broad current affairs digest fallback: return top high-yield PYQ chapters by compendium volume
    return [...PYQ_COMPENDIUM_CHAPTERS]
        .sort((a, b) => b.questionCount - a.questionCount)
        .slice(0, cap)
        .map(chapter => ({
        chapter,
        score: Number((Math.log1p(chapter.questionCount) * 0.25).toFixed(3)),
        matchedTerms: [],
    }));
}
export function buildPyqCurrentAffairsPlan(query = '', opts = {}) {
    const q = String(query || '').trim();
    const intent = detectDailyCurrentAffairsIntent(q, {
        pyqFocus: opts.pyqFocus,
        dailyCurrentAffairs: opts.dailyCurrentAffairs,
    });
    const explicitRecency = Number(opts.recencyDays) || 0;
    const matchedChapters = matchPyqCompendiumChapters(q, intent.isDaily ? 4 : 3);
    const hasExplicitChapterMatch = matchedChapters.some(m => m.matchedTerms.length > 0);
    const isPyqGrounded = intent.isDaily || intent.isPyqExplicit || hasExplicitChapterMatch;
    const recommendedRecencyDays = explicitRecency > 0
        ? explicitRecency
        : intent.isDaily
            ? intent.recencyHintDays || 2
            : 0;
    const recommendedScope = opts.requestedScope === 'local' || opts.requestedScope === 'web'
        ? opts.requestedScope
        : opts.enableKbHybrid !== false && isPyqGrounded
            ? 'hybrid'
            : 'web';
    const preferredDomains = Array.from(new Set([
        ...(Array.isArray(opts.domains) ? opts.domains : []),
        ...matchedChapters.flatMap(m => m.chapter.preferredDomains),
    ])).slice(0, 8);
    const recommendedFeeds = Array.from(new Set(matchedChapters.flatMap(m => m.chapter.recommendedFeeds)));
    const trapChecklist = Array.from(new Set(matchedChapters.flatMap(m => m.chapter.examinerTraps))).slice(0, 5);
    const patternFiles = matchedChapters.map(m => `distilled/kb/${m.chapter.patternFile}`);
    const todayLabel = String(opts.nowIsoDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const dateInfo = extractPyqTargetDateInfo(q, todayLabel);
    const expandedSubQueries = [];
    if (intent.isDaily) {
        // Strip meta-words to build crisp authoritative queries for the top matched PYQ chapters
        const focusStrip = q
            .replace(/\b(?:daily|today(?:'s)?|pyq(?:s)?|previous\s+year\s+questions?|compendium|based\s+on|using|retrieve|search|fetch|get|latest|comprehensive|current\s+affairs)\b/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (hasExplicitChapterMatch) {
            const topCh = matchedChapters[0].chapter;
            const topSite = topCh.preferredDomains[0] ? `site:${topCh.preferredDomains[0]}` : '';
            const q1 = `${focusStrip || topCh.title} ${dateInfo.humanDate} ${topSite}`.replace(/\s+/g, ' ').trim();
            if (q1)
                expandedSubQueries.push(q1.slice(0, 220));
            const archHint = topCh.id === 'ch01' || topCh.id === 'ch02'
                ? 'RBI circular monetary policy banking thresholds'
                : topCh.id === 'ch03'
                    ? 'Union Budget GDP fiscal deficit economic survey'
                    : topCh.id === 'ch04'
                        ? 'PIB government scheme outlay ministry'
                        : `${topCh.title} official announcement`;
            expandedSubQueries.push(`${archHint} ${dateInfo.humanDate}`.slice(0, 220));
            expandedSubQueries.push(`India ${topCh.title} ${dateInfo.monthYear} news updates`.slice(0, 220));
        }
        else {
            // Zero "current affairs" SEO-magnet keywords and no single-date overfitting proper nouns.
            // Pair monthYear on Exa (even indices) to absorb T-1/T-2 reporting lag, and exact humanDate on Tavily (odd indices) for day-of releases.
            expandedSubQueries.push(`RBI amendment directions circular G-Sec SEBI board banking finance loan India ${dateInfo.monthYear}`);
            expandedSubQueries.push(`PIB India core sector index cabinet approval government scheme outlay defence contract ${dateInfo.humanDate}`);
            expandedSubQueries.push(`India appointed CMD chairman UN Secretary-General ISRO DRDO satellite species environment ${dateInfo.monthYear}`);
            expandedSubQueries.push(`India championship medals National Day theme MoU agreement award report index ${dateInfo.humanDate}`);
        }
    }
    else if (hasExplicitChapterMatch && matchedChapters[0].matchedTerms.length >= 1 && q.split(/\s+/).length <= 5) {
        const topCh = matchedChapters[0].chapter;
        const hint = topCh.preferredDomains[0] ? `site:${topCh.preferredDomains[0]}` : '';
        expandedSubQueries.push(`${q} ${hint}`.replace(/\s+/g, ' ').trim().slice(0, 220));
    }
    return {
        isDailyCurrentAffairs: intent.isDaily,
        isPyqGrounded,
        recommendedRecencyDays,
        recommendedScope,
        matchedChapters,
        expandedSubQueries: Array.from(new Set(expandedSubQueries.filter(Boolean))).slice(0, intent.isDaily ? 4 : 3),
        preferredDomains,
        recommendedFeeds,
        trapChecklist,
        patternFiles,
        targetDateIso: dateInfo.isoDate,
        targetDateHuman: dateInfo.humanDate,
        reason: intent.isDaily
            ? hasExplicitChapterMatch
                ? `daily_ca_pyq_focused:${matchedChapters.map(m => m.chapter.id).join(',')}`
                : 'daily_ca_pyq_high_yield_digest'
            : hasExplicitChapterMatch
                ? `pyq_chapter_matched:${matchedChapters[0].chapter.id}`
                : 'general_query',
    };
}
export function detectHitPyqArchetypes(text = '') {
    const s = String(text || '');
    const out = [];
    if (/(?:\d+(?:\.\d+)?\s*(?:%|bps|crore|lakh|billion|million|trillion|cr\b|₹|\$)|threshold|limit|cap|slab|tenure|ceiling)/i.test(s)) {
        out.push('Numerical Threshold');
    }
    if (/\b(?:circular|notification|master\s+direction|directive|guideline|penalty|fine|licence|license|pca|revoked)\b/i.test(s)) {
        out.push('Circular / Regulatory Action');
    }
    if (/\b(?:portal|app|platform|cbdc|e-rupee|upi|dpi|digital|ai\s+|framework|launched)\b/i.test(s)) {
        out.push('Portal / Digital Initiative');
    }
    if (/\b(?:scheme|yojana|mission|abhiyan|outlay|cabinet\s+approved|subsidy|beneficiar)\b/i.test(s)) {
        out.push('Scheme / Outlay');
    }
    if (/\b(?:appointed|resigned|chairman|chairperson|md\b|ceo\b|governor|committee|panel|headed\s+by|succeeded)\b/i.test(s)) {
        out.push('Committee / Appointment');
    }
    if (/\b(?:index|rank(?:ed|ing)?|report|outlook|forecast|survey|topped|score)\b/i.test(s)) {
        out.push('Index / Ranking / Report');
    }
    if (/\b(?:summit|conference|conclave|forum|theme|host(?:ed)?|edition|cop\d+|g20|brics|sco)\b/i.test(s)) {
        out.push('Summit / Theme / Host');
    }
    if (/\b(?:mou|agreement|pact|acquired|acquisition|merger|stake|loan\s+of|credit\s+line)\b/i.test(s)) {
        out.push('MoU / Deal / Loan');
    }
    return out;
}
const PYQ_CHAPTER_WEIGHT_OVERRIDES = {
    ch02: {
        weight: 2.2,
        tier: 'tier1_core',
        maxDailySlots: 4,
        rationale: 'Top PYQ pillar (642 Qs, 21.9%) covering banks, SEBI, IRDAI, G-Secs, loans & capital markets',
    },
    ch01: {
        weight: 1.9,
        tier: 'tier1_core',
        maxDailySlots: 4,
        rationale: 'Core central-bank primacy (224 Qs, 7.6%): MPC rates, circulars, FEMA, CBDC & payment rails',
    },
    ch04: {
        weight: 1.75,
        tier: 'tier1_core',
        maxDailySlots: 3,
        rationale: 'Second-largest PYQ volume (342 Qs, 11.7%): flagship schemes, outlays, eligibility & ministries',
    },
    ch10: {
        weight: 1.4,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'High-yield Science, Tech, Space & Defence (216 Qs, 7.4%)',
    },
    ch03: {
        weight: 1.35,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Core macro indicators, GDP forecasts, core sector & budget (156 Qs, 5.3%)',
    },
    ch08: {
        weight: 1.3,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Frequent ranking, index & report questions (166 Qs, 5.7%)',
    },
    ch14: {
        weight: 1.2,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'International organisations, UN, IMF, WB & HQ anchors (146 Qs, 5.0%)',
    },
    ch05: {
        weight: 1.2,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Major domestic & global appointments (139 Qs, 4.7%)',
    },
    ch11: {
        weight: 1.15,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Sports tournaments, medal tables & editions (159 Qs, 5.4%)',
    },
    ch16: {
        weight: 1.15,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Environment, Ramsar sites, national parks & species (148 Qs, 5.0%)',
    },
    ch09: {
        weight: 1.15,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'Strategic MoUs, state pacts, deals & acquisitions (135 Qs, 4.6%)',
    },
    ch06: {
        weight: 1.1,
        tier: 'tier2_high',
        maxDailySlots: 2,
        rationale: 'National & international awards and honours (134 Qs, 4.6%)',
    },
    ch07: {
        weight: 0.85,
        tier: 'tier3_medium',
        maxDailySlots: 1,
        rationale: 'Summits, conferences & host cities (88 Qs, 3.0%)',
    },
    ch13: {
        weight: 0.85,
        tier: 'tier3_medium',
        maxDailySlots: 1,
        rationale: 'Important days & official annual themes (77 Qs, 2.6%)',
    },
    ch15: {
        weight: 0.8,
        tier: 'tier3_medium',
        maxDailySlots: 1,
        rationale: 'Polity, constitutional amendments & acts (75 Qs, 2.6%)',
    },
    ch17: {
        weight: 0.75,
        tier: 'tier3_medium',
        maxDailySlots: 1,
        rationale: 'Art, culture, GI tags & heritage (88 Qs, 3.0%)',
    },
    ch18: {
        weight: 0.55,
        tier: 'tier4_low',
        maxDailySlots: 1,
        rationale: 'Low-yield static GK, countries & capitals (66 Qs, 2.2%)',
    },
    ch12: {
        weight: 0.45,
        tier: 'tier4_low',
        maxDailySlots: 1,
        rationale: 'Low-yield books/authors & obituaries (74 Qs, 2.5%; obituary-only demoted to 0.30)',
    },
};
const PYQ_OBITUARY_ONLY_RE = /\b(?:passed\s+away|passes\s+away|obituary|obituaries|died\s+at|dies\s+at|demise|condoles?\s+the\s+(?:passing|demise)|veteran\s+.{0,40}\s+passes|no\s+more)\b/i;
const PYQ_BOOK_AUTHOR_RE = /\b(?:book|authored|author|novel|memoir|biography|autobiography|published\s+by|released\s+the\s+book)\b/i;
export function getPyqChapterWeightEntry(chapterId = '', text = '') {
    const id = String(chapterId || '').toLowerCase();
    const totalQs = PYQ_COMPENDIUM_CHAPTERS.reduce((sum, ch) => sum + ch.questionCount, 0) || 1;
    const chapter = PYQ_COMPENDIUM_CHAPTERS.find(ch => ch.id === id);
    const override = PYQ_CHAPTER_WEIGHT_OVERRIDES[id];
    const hay = String(text || '');
    const isObituary = PYQ_OBITUARY_ONLY_RE.test(hay) && !PYQ_BOOK_AUTHOR_RE.test(hay);
    if (!chapter || !override) {
        return {
            chapterId: id || 'general',
            title: chapter?.title || 'General Current Affairs',
            questionCount: chapter?.questionCount || 0,
            sharePct: 0,
            weight: isObituary ? 0.3 : 0.9,
            tier: isObituary ? 'tier4_low' : 'tier3_medium',
            maxDailySlots: 1,
            ...(isObituary ? { isObituaryDemoted: true } : {}),
            rationale: isObituary
                ? 'Obituary-only item demoted to preserve high-yield daily study slots'
                : 'Default weight for unmapped general news',
        };
    }
    if (id === 'ch12' && isObituary) {
        return {
            chapterId: chapter.id,
            title: chapter.title,
            questionCount: chapter.questionCount,
            sharePct: Number(((chapter.questionCount / totalQs) * 100).toFixed(1)),
            weight: 0.3,
            tier: 'tier4_low',
            maxDailySlots: 1,
            isObituaryDemoted: true,
            rationale: 'Obituary-only news demoted below books/authors (0.30 vs 0.45)',
        };
    }
    return {
        chapterId: chapter.id,
        title: chapter.title,
        questionCount: chapter.questionCount,
        sharePct: Number(((chapter.questionCount / totalQs) * 100).toFixed(1)),
        weight: override.weight,
        tier: override.tier,
        maxDailySlots: override.maxDailySlots,
        ...(isObituary ? { isObituaryDemoted: true } : {}),
        rationale: override.rationale,
    };
}
export function buildPyqWeightedSearchIndex() {
    return PYQ_COMPENDIUM_CHAPTERS.map(ch => getPyqChapterWeightEntry(ch.id))
        .sort((a, b) => b.weight - a.weight || b.questionCount - a.questionCount);
}
function formatPyqTierTag(tier) {
    switch (tier) {
        case 'tier1_core':
            return 'T1';
        case 'tier2_high':
            return 'T2';
        case 'tier3_medium':
            return 'T3';
        default:
            return 'T4';
    }
}
const PYQ_CH04_COLLISION_PATTERNS = [
    {
        acronym: 'PMKSY',
        re: /\bPMKSY\b/i,
        warning: 'Krishi Sinchayee Yojana (MoA&FW / Jal Shakti) vs Kisan Sampada Yojana (MoFPI)',
    },
    {
        acronym: 'SAKSHAM',
        re: /\bSAKSHAM\b/i,
        warning: 'ECI home-voting/accessibility app vs MoHFW health portal vs PCRA/MoPNG fuel conservation',
    },
    {
        acronym: 'PMVVY',
        re: /\bPMVVY\b/i,
        warning: 'Pradhan Mantri Vaya Vandana Yojana (seniors 60+, LIC) vs PMMVY (maternity, MoWCD)',
    },
    {
        acronym: 'PMMVY',
        re: /\bPMMVY\b/i,
        warning: 'Pradhan Mantri Matru Vandana Yojana (maternity, MoWCD) vs PMVVY (seniors pension, LIC)',
    },
    {
        acronym: 'DAY-NRLM',
        re: /\bDAY-NRLM\b/i,
        warning: 'Deendayal Antyodaya Yojana – Rural (MoRD) vs DAY-NULM (Urban, MoHUA)',
    },
    {
        acronym: 'DAY-NULM',
        re: /\bDAY-NULM\b/i,
        warning: 'Deendayal Antyodaya Yojana – Urban (MoHUA) vs DAY-NRLM (Rural, MoRD)',
    },
];
const PYQ_CH04_CENTRAL_TIE_RE = /\b(?:PM-|Pradhan\s+Mantri|Central\s+Sector|Centrally\s+Sponsored|Union\s+Cabinet|Ministry\s+of|MoHFW|MNRE|MoRD|MoHUA|MoMSME|MoPNG|MoSJE|MoA&FW|MoFPI|MoWCD|Jal\s+Shakti|PIB|NITI\s+Aayog)\b/i;
const PYQ_CH04_DIGITAL_PORTAL_RE = /\b(?:\d{1,2}-digit\s+(?:[A-Za-z][A-Za-z0-9-]*\s+)?(?:id|number|code|abha|udid|urn)|ABHA|UDID|FaceAuth|DigiLocker|Jan\s?Samarth|Krishi-DSS|CDP-SURAKSHA|BHASKAR|Zoowin|e-Jagriti|Sanchar\s+Saathi|Kisan\s+eMitra|digital\s+portal|national\s+portal|mobile\s+app)\b/i;
const PYQ_CH04_HARD_ANCHOR_RE = /(?:(?:\bRs\.?|₹|\bINR|\bUSD)\s?\d[\d,]*(?:\.\d+)?\s*(?:crore|cr|lakh|billion|million)?|\b\d+(?:\.\d+)?%|\b(?:capped\s+at|maximum|minimum|guarantee|subsidy|withdrawal|subvention|moratorium|excluding|except|barred|effective\s+from|extended\s+till|phase\s*(?:ii|2)|2\.0)\b)/i;
const PYQ_CH01_CORE_RULE_RE = /\b(?:SLR|CRR|SDF|MSF|LAF|MPC|CRAR|LCR|NOF|PSL|LRS|WMA|PRAVAAH|ULI|NDS-OM|e-Kuber|UDGAM|DEAF|CBDC|e-Rupee|Master\s+Direction|Amendment\s+Directions|penalty|PCA|Prompt\s+Corrective\s+Action|SCB|UCB|SFB|LAB|NBFC|D-SIB|ReBIT|FSDC|FEMA|PSS\s+Act|FREE-AI|SORR|RBI\s+Act|Section\s+\d+)\b/i;
const PYQ_CH02_CORE_RULE_RE = /\b(?:SEBI|IRDAI|PFRDA|NPCI|CCIL|NABARD|SIDBI|NHB|EXIM|NaBFID|NARCL|SCORES|Dharohar|TReDS|DRT|SGB|G-Sec|G-Secs|DvP|T\+\d|When\s+Issued|Syndicated|MIGA|AIF|REIT|InvIT|ELSS|SLR|CAR|LCR|NOF|CKYCR|CERSAI|SARFAESI|PMLA|FEMA|BR\s+Act|NI\s+Act|EPFO|NPS|APY|PPF|SCSS|MuleHunter|Digital\s+Arrest|Tokenisation|Project\s+Nexus|D-SII|AIFI|UTR|UAN|Bima|Ombudsman)\b/i;
export const PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES = {
    ch01: {
        chapterId: 'ch01',
        templateId: 'ch01_rbi_monetary_224',
        title: 'RBI & Monetary Policy (224-Q Examiner Template)',
        corpusCount: 224,
        minMultiplier: 0.5,
        maxMultiplier: 1.85,
        checklistLabel: 'RBI & Monetary Policy Exam Check (ch01)',
        checklistFields: [
            'Entity Prefix Tag: Distinguish exact rules across SCB vs UCB vs SFB vs LAB vs NBFC vs D-SIB',
            'Old vs Revised & Effective Date Audit: Flag amended thresholds (bulk deposit, caps, fees) & exact calendar dates',
            'NOT / Exclusion Filter: Spot 1–2 excluded banks/entities on lists (FREE-AI, PSL, Ombudsman, RIDF, CBDC)',
            'RBI vs NPCI vs SEBI vs FSDC/ED Ownership: Verify who regulates/owns/chairs (ULI/NDS-OM/ReBIT vs FSDC Finance Minister)',
            'LAF, Statutory & Portal Anchors: Daily SLR, Sec 42 CRR, CPI 4±2%, PRAVAAH, UDGAM, NDS-OM, e-Kuber, single-letter acronyms',
        ],
        rules: [
            {
                id: 'rbi_numerical_ratio_or_cap',
                label: 'Policy/prudential ratios, capital NOF, PSL %, or remittance/UPI limits (32%)',
                delta: 0.28,
                fieldHint: 'Archetype 1 (32.1%): Numerical Ratios, Limits & Tenures',
                test: (hay, facts) => /\b(?:repo\s+rate|reverse\s+repo|sdf|msf|bank\s+rate|crr|slr|cpi\s+target|crar|leverage\s+ratio|psl\s+target|weaker\s+sections|lrs|\$2,50,000|bulk\s+deposit|non-callable|nof|wma|upi\s+lite|imps\s+limit|neft|atm\s+interchange|pidf|frsb|i-crr|promoter\s+cap|unclaimed\s+(?:for\s+)?10\s*y|min(?:imum)?\s+maturity\s+7\s+days?|collateral-free)\b/i.test(hay) ||
                    Boolean(facts.numbers?.some(n => /%|bps|crore|cr|lakh|\$|rs|₹/i.test(n))),
            },
            {
                id: 'rbi_entity_prefix_and_exclusion',
                label: 'Entity-type scope (SCB/UCB/SFB/LAB/NBFC/D-SIB) or NOT/exclusion rule',
                delta: 0.25,
                fieldHint: 'Traps #1 & #3: Entity-Type Prefix & Exclusion Lists',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:SCB|SCBs|UCB|UCBs|SFB|SFBs|LAB|LABs|NBFC|NBFCs|D-SIB|D-SIBs|Payment\s+Bank|RRB|RRBs|CIC|CICs|AIFI|AIFIs|Salary\s+Earners|Urban\s+Cooperative\s+Bank|Small\s+Finance\s+Bank|Local\s+Area\s+Bank|exclud(?:e|es|ed|ing)|except|non-applicab(?:le|ility)|not\s+(?:eligible|applicable)|barred)\b/i.test(hay),
            },
            {
                id: 'rbi_regulatory_action_or_revision',
                label: 'Penalties, PCA, licensing, Master Directions or threshold/date revisions (15%)',
                delta: 0.25,
                fieldHint: 'Archetype 4 & Trap #2: Circulars, Penalties & Effective Dates',
                test: (hay, facts) => Boolean(facts.revisionDeltas?.length) ||
                    /\b(?:master\s+direction|amendment\s+directions|monetary\s+penalty|imposes\s+penalty|pca|prompt\s+corrective\s+action|supervisory\s+restrictions|green\s+deposits|tokenisation|tokenization|co-acceptance|second\s+schedule|wtd|whole[- ]?time\s+director|cic-to-icc|ad-ii|revised|hiked\s+from|effective\s+from|w\.e\.f\.|control\s+functions|outsourcing)\b/i.test(hay),
            },
            {
                id: 'rbi_portal_cbdc_or_dpi',
                label: 'RBI portals, DPI, Retail Direct, CBDC/e-Rupee & strategy visions (21%)',
                delta: 0.22,
                fieldHint: 'Archetype 2 (21.0%): Portals, CBDC & Digital Indexes',
                test: hay => /\b(?:PRAVAAH|ULI|NDS-OM|e-Kuber|DEAF|UDGAM|Retail\s+Direct|RDG|Daksh|SupTech|PIDF|PCR|dPCR|CISBI|CMS|CBDC|e-Rupee|Digital\s+Payments\s+Index|DPI|FI-Index|Harbinger|Regulatory\s+Sandbox|Utkarsh|NSFE|NSFI|Payments\s+Vision)\b/i.test(hay),
            },
            {
                id: 'rbi_static_act_or_mechanics',
                label: 'Static RBI Acts, LAF mechanics, subsidiaries & governance structure (16.5%)',
                delta: 0.2,
                fieldHint: 'Archetype 3 & Trap #5: Acts, Mechanics & Ownership',
                test: hay => /\b(?:RBI\s+Act|Section\s+\d+|2nd\s+Schedule|Second\s+Schedule|BR\s+Act|PSS\s+Act|FEMA|FSDC|LAF|overnight\s+parking|no\s+collateral|MPC|Monetary\s+Policy\s+Committee|Integrated\s+Ombudsman|CRPC|Chandigarh|ReBIT|Dewas|1934|1935|1949|Deputy\s+Governors?|Central\s+Board|4-year\s+tenure|paid-up\s+capital)\b/i.test(hay),
            },
            {
                id: 'rbi_committee_survey_or_report',
                label: 'RBI committees, expert panels, surveys & flagship reports (15%)',
                delta: 0.18,
                fieldHint: 'Archetypes 5 & 6: Panels, Surveys & Flagship Reports',
                test: hay => /\b(?:FREE-AI|7\s+sutras|Pushpak\s+Bhattacharyya|Ramanathan\s+Subramanian|K\.V\.\s*Kamath|U\.K\.\s*Sinha|T\.N\.\s*Manoharan|Harsh\s+Vardhan|VG\s+Kannan|Tapan\s+Ray|Trend\s+&\s+Progress|Trend\s+and\s+Progress|Currency\s+&\s+Finance|Currency\s+and\s+Finance|Financial\s+Stability\s+Report|FSR|IESH|19\s+cities|OBICUS|KLEMS|Consumer\s+Confidence|Nowcast|Residential\s+Asset\s+Price|MIBOR|SORR)\b/i.test(hay),
            },
            {
                id: 'rbi_acronym_isolation_cue',
                label: 'Single-letter acronym isolation target (SORR, KLEMS, DEAF, PCR, ULI)',
                delta: 0.12,
                fieldHint: 'Trap #4: Single-Letter Acronym Isolation',
                test: hay => /\b(?:SORR|KLEMS|DEAF|dPCR|PCR|ULI|PRAVAAH|UDGAM|BBPOU|CRILC|stands\s+for|full\s+form)\b/i.test(hay),
            },
            {
                id: 'rbi_routine_ops_or_auction',
                label: 'Routine daily liquidity/auction operations without rule or rate change',
                delta: -0.25,
                fieldHint: 'Demoted: Routine RBI operations notice without exam rule anchor',
                test: hay => /\b(?:underwriting\s+auction|t-bill\s+auction|treasury\s+bill\s+auction|state\s+development\s+loan\s+auction|sdl\s+auction|vrr\s+auction|vrrr\s+auction|scheduled\s+commercial\s+banks\s+statement\s+of\s+affairs|foreign\s+exchange\s+reserves\s+as\s+on)\b/i.test(hay) && !PYQ_CH01_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch02: {
        chapterId: 'ch02',
        templateId: 'ch02_banking_finance_642',
        title: 'Banking & Financial Awareness (642-Q Examiner Template)',
        corpusCount: 642,
        minMultiplier: 0.5,
        maxMultiplier: 1.85,
        checklistLabel: 'Banking & Financial Awareness Exam Check (ch02)',
        checklistFields: [
            'Regulator Separation: Isolate RBI (CCIL/banks/NBFCs) vs SEBI (SCORES/Dharohar/SSE/AIF) vs NPCI (UPI/AePS/BHIM/e-RUPI) vs PFRDA (APY/NPS)',
            'Entity Counts & Ownership: 12 PSBs, 43 RRBs (50:15:35; CBI=0), 12 SFBs, 2 LABs, 6 PBs, 3 D-SIIs, 5 AIFIs (not ECGC)',
            'Threshold & Tenure Precision: NBFC NOF ₹10cr, UCB CAR 9%, SFB CAR 15% / ₹200cr, DRT/Ombudsman ₹20L, Inoperative 24m, SCSS/ELSS 3yr',
            'Negative / Exclusion Trap Check: Cannot open/extend (PB no KCC; TReDS no GST; AIFIs exclude ECGC)',
            'Middle-Letter Acronyms & Statutory Acts: IDPMS, DRDA, NHIS, NBSL, FEMA 1999, PMLA 2002 (10% BO), BR Act 1949, NI Act Sec 13',
        ],
        rules: [
            {
                id: 'bf_regulatory_norm_or_capital_ratio',
                label: 'Capital NOF, CAR/LCR ratios, fees, TReDS/DRT limits & ID lengths (26%)',
                delta: 0.28,
                fieldHint: 'Archetype 1 (26%): Regulatory Norms, Ratios & Thresholds',
                test: (hay, facts) => Boolean(facts.idDigits?.length) ||
                    /\b(?:NOF|net[- ]?owned\s+funds?|CAR|CRAR|LCR|Basel\s+III|TReDS|DRT|Debt\s+Recovery\s+Tribunal|inoperative\s+account|24\s+months|liquid\s+assets|1\.5x\s+NOF|beneficial\s+owner|22-char|UTR|12-digit|UAN|ATM\s+fee|interchange|UPI123Pay|grace\s+days)\b/i.test(hay) ||
                    Boolean(facts.numbers?.some(n => /%|bps|crore|cr|lakh|\$|rs|₹|char|digit/i.test(n))),
            },
            {
                id: 'bf_payment_rail_upi_or_cyber',
                label: 'NPCI rails, global UPI tie-ups, AI fraud tools & cyber terms (16%)',
                delta: 0.25,
                fieldHint: 'Archetype 2 (16%): Digital Payments, Global UPI & Cyber',
                test: hay => /\b(?:NPCI|Project\s+Nexus|PayNow|Namibia|Peru|global\s+UPI|BHIM|UPI123Pay|UPI\s+Lite|UPI\s+ATM|AePS|Hello\s+UPI|UPI\s+AutoPay|e-RUPI|Positive\s+Pay|e-BG|RTGS|NEFT|IMPS|Tokenisation|Tokenization|MuleHunter\.AI|Digital\s+Arrest|Vishing|phygital|Pension\s+Sahayak)\b/i.test(hay),
            },
            {
                id: 'bf_capital_market_bond_or_resolution',
                label: 'SEBI, G-Secs DvP/T+1, bonds, AIF/REIT/SSE & NARCL/bad-loan resolution (14%)',
                delta: 0.25,
                fieldHint: 'Archetype 4 (14%): Capital Markets, Bonds & Resolution',
                test: hay => /\b(?:SEBI|SCORES|Dharohar|G-Sec|G-Secs|secondary\s+market|DvP|T\+\d|CCIL|When\s+Issued|SGB|Sovereign\s+Gold\s+Bond|Green\s+Bond|Masala\s+Bond|Perpetual\s+Bond|AT1|Social\s+Stock\s+Exchange|SSE|REIT|InvIT|AIF|Alternative\s+Investment\s+Fund|ELSS|NARCL|Bad\s+Bank|ARC|SARFAESI|CKYCR|CERSAI|IBC|NCLT|Syndicated\s+Term\s+Loan|MIGA|ICEX|ETF)\b/i.test(hay),
            },
            {
                id: 'bf_regulator_or_entity_boundary',
                label: 'Regulator separation, D-SII/AIFI lists, PSB/RRB ownership & bank mergers (15%)',
                delta: 0.24,
                fieldHint: 'Archetype 3 & Trap #3: Banking Structure, Stakes & Regulator Split',
                test: hay => /\b(?:D-SII|D-SIIs|GIC\s+Re|New\s+India\s+Assurance|AIFI|AIFIs|NABARD|SIDBI|NHB|EXIM|NaBFID|ECGC|RRB|RRBs|50:15:35|amalgamation|merger|universal\s+bank|D-SIB|stake|shareholding|sponsorship|sponsor\s+bank|12\s+PSBs|43\s+RRBs|12\s+SFBs|2\s+LABs|Articles\s+of\s+Association)\b/i.test(hay),
            },
            {
                id: 'bf_insurance_pension_or_social_sec',
                label: 'IRDAI, insurance, EPFO, NPS Vatsalya, APY, PPF, SCSS & DEA Fund (10%)',
                delta: 0.22,
                fieldHint: 'Archetype 6 (10%): Insurance, Pension & Small Savings',
                test: hay => /\b(?:IRDAI|PFRDA|EPFO|NPS\s+Vatsalya|NPS|APY|Atal\s+Pension|PPF|SCSS|Small\s+Savings|LIC|Saral\s+Jeevan\s+Bima|RPLI|Insurance\s+for\s+Everyone|2047|Insurance\s+Ombudsman|DEA\s+Fund|Gold\s+Monetisation|GMS|bancassurance|reinsurance)\b/i.test(hay),
            },
            {
                id: 'bf_statutory_act_or_committee',
                label: 'Banking/contract statutory Acts, SFIO, Basel & RBI/banking panels (13%)',
                delta: 0.2,
                fieldHint: 'Archetype 5: Legal Acts, Penal Clauses & Committees',
                test: hay => /\b(?:BR\s+Act|Banking\s+Regulation\s+Act|NI\s+Act|Negotiable\s+Instruments|Section\s+13|material\s+alteration|PMLA|FEMA\s+1999|SARFAESI|SFIO|PJ\s+Nayak|Janakiraman|T\s*M\s*Bhasin|ABBF|Contract\s+Act|Amendment\s+Directions|control\s+functions|prohibited\s+banks\s+from\s+outsourcing)\b/i.test(hay),
            },
            {
                id: 'bf_single_letter_acronym_or_exclusion',
                label: 'Middle-letter financial acronyms or NOT/cannot-apply exclusion traps',
                delta: 0.18,
                fieldHint: 'Traps #1 & #2: Exclusions & Single-Letter Financial Acronyms',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:IDPMS|DRDA|ESG|NHIS|NBSL|NIRYAT|USSD|NOHFC|GRIHA|MANI|MDR|CFT|ULIP|TPA|PRAN|ICCW|CCPS|not\s+(?:applicable|eligible)|cannot\s+open|prohibited\s+from|exclud(?:e|es|ed|ing)|except|barred)\b/i.test(hay),
            },
            {
                id: 'bf_promotional_or_routine_noise',
                label: 'Promotional banking card/loan offer or routine CSR fluff without rule anchor',
                delta: -0.22,
                fieldHint: 'Demoted: Commercial promo/CSR fluff without regulatory/limit substance',
                test: hay => /\b(?:festive\s+offer|cashback\s+offer|credit\s+card\s+offer|zero\s+processing\s+fee|discount\s+on\s+shopping|cricket\s+stadium|celebrity\s+campaign|opens?\s+new\s+branch)\b/i.test(hay) && !PYQ_CH02_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch04: {
        chapterId: 'ch04',
        templateId: 'ch04_schemes_12field',
        title: 'Government Schemes & Initiatives (12-Field Examiner-Proof Template)',
        corpusCount: 342,
        minMultiplier: 0.5,
        maxMultiplier: 1.85,
        checklistLabel: '12-Field Examiner-Proof Scheme Check (ch04)',
        checklistFields: [
            'Exact interior acronym letters & collision check (e.g., PMKSY, SAKSHAM, PMVVY/PMMVY, DAY-NRLM/NULM)',
            '4-layer ownership: Parent Ministry → Dept/Division → Nodal/Implementing Agency → Co-developer/Partner',
            'All 5 time markers: Launch year (static), Extension deadline, Duration/moratorium, Effective date, Target year',
            'Financing pattern & hidden breakdowns: Central Sector vs CSS ratio, state share, sub-component #1/#2, NE exceptions',
            'Hard caps, slabs, fines, age bands, group counts & ID digit counts (e.g., ABHA/UDID)',
            'Target group, digital portal/app name, explicit EXCEPT/barred exclusions, district/first pinpoint & UN SDG link',
        ],
        rules: [
            {
                id: 'portal_app_or_id_digits',
                label: 'Digital portal, app or ID digit count (2026 surge: 31%)',
                delta: 0.25,
                fieldHint: 'Field 6: Portal / App / ID Digit Count',
                test: (hay, facts) => Boolean(facts.idDigits?.length) || PYQ_CH04_DIGITAL_PORTAL_RE.test(hay),
            },
            {
                id: 'phase_or_revision_delta',
                label: 'Phase II / Version 2.0 / old→new revision delta',
                delta: 0.25,
                fieldHint: 'Field 9: Revision Delta (Previous → New)',
                test: (hay, facts) => Boolean(facts.revisionDeltas?.length) ||
                    /\b(?:phase[- ]?(?:ii|iii|iv|2|3)|2\.0|revised\s+(?:rules?|guidelines?|deadline|scheme|limit|outlay)|reopen(?:s|ed)?\s+(?:on|from)|enhanced\s+from|increased\s+from|additional\s+(?:rs\.?|₹)|replaced\s+with|superseded)\b/i.test(hay),
            },
            {
                id: 'outlay_breakdown_or_share',
                label: 'Outlay, state share, CSS pattern or reserve price breakdown',
                delta: 0.25,
                fieldHint: 'Field 4: Financing Pattern & Hidden Breakdown',
                test: (hay, facts) => /(?:(?:\bRs\.?|₹|\bUSD|\$|\bINR)\s?\d[\d,]*(?:\.\d+)?\s*(?:crore|cr|lakh|billion|million|trillion|bn|mn)?|\bstate\s+share\b|\bcentral\s+sector\b|\bcentrally\s+sponsored\b|\bCSS\b|\bfunding\s+ratio\b|\b(?:60:40|90:10|50:50)\b|\breserve\s+price\b|\bsupplementary\s+demands\b|\bsub-component\b|\bper\s+quintal\b|\/qtl\b)/i.test(hay) ||
                    Boolean(facts.numbers?.some(n => /(?:rs|₹|usd|\$|inr|crore|cr|lakh|billion|million)/i.test(n))),
            },
            {
                id: 'hard_cap_slab_or_exception',
                label: 'Hard caps, slabs, age bands, counts or NOT/EXCEPT exclusions',
                delta: 0.22,
                fieldHint: 'Fields 5 & 7: Caps / Slabs / Target / Exclusions',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:capped\s+at|loan\s+cap|maximum\s+(?:rs\.?|₹)|guarantee\s+(?:of\s+)?\d+|subsidy\s+(?:of\s+)?\d+|withdrawal\s+(?:of\s+)?\d+|interest\s+subvention|partial\s+disability|1st\s+breach|first\s+breach|age\s+(?:band|limit|group|between|\d{1,2}\s*(?:to|[-–])\s*\d{1,2}|\d{2}\+)|(?:0|15|18|60|85)\s*(?:[-–]|to|\+)\s*(?:18|35|40|45|50|70)?|min(?:imum)?\s+\d+\s+(?:members?|tribal|shg)|aspirational\s+districts|except|excluding|barred\s+from|prohibited\s+from|do\s+not\s+issue|north[- ]?east(?:ern)?\s+(?:states?|exclu)|exempt(?:ed|ion)?|pendency\s+over\s+\d+%)\b/i.test(hay),
            },
            {
                id: 'four_layer_ownership',
                label: '4-layer ownership: ministry, dept, implementing agency or co-developer',
                delta: 0.2,
                fieldHint: 'Field 2: 4-Layer Institutional Mapping',
                test: hay => /\b(?:implementing\s+agency|nodal\s+(?:agency|ministry)|co-develop(?:ed|er)|in\s+partnership\s+with|NITI\s+Aayog|NeGD|IEPFA|REC|SFAC|NSIC|SIDBI|LIC|UGC|UNDP|World\s+Bank|Piramal|DPIIT|DFS|DGHS|CTCRD|Jal\s+Shakti|MoMSME|Heavy\s+Industries|MoRD|MoSJE|MoPNG|MoWCD|MoFPI|MoHFW|MNRE)\b/i.test(hay),
            },
            {
                id: 'time_anchor_5type',
                label: '5 time markers: launch, extension, duration, effective or target year',
                delta: 0.18,
                fieldHint: 'Field 3: 5-Type Time Matrix',
                test: hay => /\b(?:launched\s+in\s+(?:19|20)\d{2}|effective\s+(?:from\s+)?(?:\d{1,2}\s+[A-Za-z]+\s+\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})|w\.e\.f\.|extended\s+(?:till|until|to)|revised\s+deadline|deadline\s+(?:is|to)|moratorium|validity\s+of\s+\d+|maturity\s+of\s+\d+|FY\d{2}[-–]\d{2}|by\s+20[2-4]\d|net[- ]?zero|within\s+\d+\s+(?:days?|months?|years?)|target\s+(?:of|year)|(?:19|20)\d{2}\s+(?:policy|act))\b/i.test(hay),
            },
            {
                id: 'un_sdg_linkage',
                label: 'UN SDG or Mission LiFE cross-mapping',
                delta: 0.18,
                fieldHint: 'Field 10: UN SDG Cross-Mapping',
                test: (hay, facts) => Boolean(facts.sdgLinks?.length) ||
                    /\b(?:UN\s+SDG|SDG\s*[-#]?\s*\d{1,2}|Sustainable\s+Development\s+Goal|Mission\s+LiFE)\b/i.test(hay),
            },
            {
                id: 'interior_acronym_or_collision',
                label: 'Interior-letter acronym or sound-alike collision risk',
                delta: 0.15,
                fieldHint: 'Fields 1 & 11: Acronym & Collision Check',
                test: (hay, facts) => Boolean(facts.acronymCollisions?.length) ||
                    /\b(?:stands\s+for|full\s+form|acronym|SHATAYU|BHAVYA|PM-ABHIM|PM-JUGA|PRAYAS|SHRESHTA|BioE3)\b/i.test(hay),
            },
            {
                id: 'district_pinpoint_or_first',
                label: 'District-level pinpoint or First in India/World milestone',
                delta: 0.15,
                fieldHint: 'Field 8: District Pinpoint / First Milestone',
                test: hay => /\b(?:first\s+(?:state|district|city|ut|village|block|in\s+india|in\s+the\s+world|adopter)|1st\s+(?:organic|solar|drone|24x7|digital)|district\s+of\s+[A-Z][a-z]+|cluster\s+in\s+[A-Z][a-z]+)\b/i.test(hay),
            },
            {
                id: 'standalone_state_scheme_generic',
                label: 'Standalone state welfare scheme without central tie-in or rule anchor',
                delta: -0.25,
                fieldHint: 'Demoted: Generic state-only schemes collapsed post-2019',
                test: (hay, facts) => /\b(?:mukhyamantri|chief\s+minister\s+launches|state\s+government\s+(?:launches|announces|unveils)|state\s+welfare\s+scheme|state\s+cabinet\s+approves)\b/i.test(hay) &&
                    !PYQ_CH04_CENTRAL_TIE_RE.test(hay) &&
                    !PYQ_CH04_HARD_ANCHOR_RE.test(hay) &&
                    !PYQ_CH04_DIGITAL_PORTAL_RE.test(hay) &&
                    !facts.idDigits?.length &&
                    !/\bfirst\s+(?:state|in\s+india|in\s+the\s+world)\b/i.test(hay),
            },
            {
                id: 'headline_only_pr_fluff',
                label: 'Brand-ambassador or ceremony-only PR without numeric/rule depth',
                delta: -0.2,
                fieldHint: 'Demoted: Headline/PR-only mention without testable facts',
                test: (hay, facts) => /\b(?:brand\s+ambassador|flagged\s+off|awareness\s+rally|poster\s+unveiled|unveils\s+logo|felicitates|ribbon\s+cutting|cultural\s+programme)\b/i.test(hay) &&
                    !PYQ_CH04_HARD_ANCHOR_RE.test(hay) &&
                    !PYQ_CH04_DIGITAL_PORTAL_RE.test(hay) &&
                    !facts.revisionDeltas?.length &&
                    !facts.exclusions?.length,
            },
        ],
    },
};
export function computePyqFactSubWeight(text = '', examFacts = {}, chapterId = '') {
    const hay = String(text || '');
    const signals = [];
    let delta = 0;
    const chKey = String(chapterId || '').toLowerCase();
    const template = chKey ? PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[chKey] : undefined;
    if (template) {
        for (const rule of template.rules) {
            if (rule.test(hay, examFacts)) {
                delta += rule.delta;
                signals.push(rule.id);
            }
        }
        if (/\b(?:underwriting\s+auction|reserve\s+money\s+and\s+money\s+supply|weekly\s+statistical\s+supplement|rbi\s+bulletin\s*[–-]|money\s+market\s+operations\s+as\s+on)\b/i.test(hay)) {
            delta -= 0.25;
            signals.push('routine_bulletin_or_auction');
        }
        if (PYQ_OBITUARY_ONLY_RE.test(hay) && !PYQ_BOOK_AUTHOR_RE.test(hay)) {
            delta -= 0.35;
            signals.push('obituary_only');
        }
        const multiplier = Math.max(template.minMultiplier, Math.min(template.maxMultiplier, Number((1 + delta).toFixed(2))));
        const scoreDelta = Number(((multiplier - 1.0) * 1.5).toFixed(2));
        return { multiplier, scoreDelta, signals, templateId: template.templateId };
    }
    if (/\b(?:directions?|regulations?|master\s+direction|guidelines?|dvp|t\+\d|bps|repo\s+rate|crr|slr|sdf|msf|base\s+year|penalt(?:y|ies)|short[- ]?sell|short\s+sales?|g-?secs?)\b/i.test(hay)) {
        delta += 0.3;
        signals.push('regulatory_rule_or_rate');
    }
    if (/(?:(?:\bRs\.?|₹|\bUSD|\$|\bINR)\s?\d[\d,]*(?:\.\d+)?\s*(?:crore|cr|lakh|billion|million|trillion|bn|mn)?|\b\d+(?:\.\d+)?\s*(?:GW|GWh|MW)\b|\b\d{1,2}-year\b)/i.test(hay) ||
        Boolean(examFacts.numbers?.some(n => /(?:rs|₹|usd|\$|inr|crore|lakh|billion|million|gw|gwh|year)/i.test(n)))) {
        delta += 0.25;
        signals.push('monetary_outlay_or_deal');
    }
    if (/\b(?:[A-Z][A-Za-z\s]{2,32}\s+Act,\s*(?:19|20)\d{2}|Article\s+\d{1,3}[A-Z]?|Resolution\s+\d{3,5}|Amendment\s+Directions)\b/i.test(hay)) {
        delta += 0.25;
        signals.push('statutory_or_resolution');
    }
    if (Boolean(examFacts.staticAnchors?.some(a => /^(?:Theme:|.*edition$)/i.test(a))) ||
        /\b\d+(?:st|nd|rd|th)\s+edition\b/i.test(hay)) {
        delta += 0.2;
        signals.push('official_day_theme');
    }
    if (/\b(?:first\s+(?:woman|female|industry\s+executive|private[- ]sector|indian|time\s+since)|tops?\s+(?:the\s+)?medal\s+table)\b/i.test(hay)) {
        delta += 0.2;
        signals.push('first_ever_milestone');
    }
    if (/\b(?:UNSC|UNGA|IMF|World\s+Bank|MIGA|WTO|WHO|UNESCO|ADB|headquartered\s+(?:in|at)|established\s+in\s+(?:19|20)\d{2})\b/i.test(hay)) {
        delta += 0.15;
        signals.push('global_hq_or_body');
    }
    if (/\b(?:underwriting\s+auction|reserve\s+money\s+and\s+money\s+supply|weekly\s+statistical\s+supplement|rbi\s+bulletin\s*[–-]|money\s+market\s+operations\s+as\s+on)\b/i.test(hay)) {
        delta -= 0.25;
        signals.push('routine_bulletin_or_auction');
    }
    if (PYQ_OBITUARY_ONLY_RE.test(hay) && !PYQ_BOOK_AUTHOR_RE.test(hay)) {
        delta -= 0.35;
        signals.push('obituary_only');
    }
    const multiplier = Math.max(0.55, Math.min(1.65, Number((1 + delta).toFixed(2))));
    const scoreDelta = Number(((multiplier - 1.0) * 1.5).toFixed(2));
    return { multiplier, scoreDelta, signals };
}
export function getPyqChapterSectionLabel(chapterId = '') {
    switch (String(chapterId || '').toLowerCase()) {
        case 'ch01':
        case 'ch02':
            return 'Banking & Finance';
        case 'ch03':
            return 'Economy & Budget';
        case 'ch04':
            return 'National Affairs & Schemes';
        case 'ch05':
            return 'Appointments & Resignations';
        case 'ch06':
            return 'Awards & Honours';
        case 'ch07':
            return 'Summits & Conferences';
        case 'ch08':
            return 'Reports & Indices';
        case 'ch09':
            return 'MoUs, Partnerships & State News';
        case 'ch10':
            return 'Science, Tech & Defence';
        case 'ch11':
            return 'Sports & Championships';
        case 'ch12':
            return 'Books, Authors & Obituaries';
        case 'ch13':
            return 'Important Days & Themes';
        case 'ch14':
            return 'International Organisations';
        case 'ch15':
            return 'Polity, Acts & Parliament';
        case 'ch16':
            return 'Environment & Geography';
        case 'ch17':
            return 'Art, Culture & Heritage';
        case 'ch18':
            return 'Countries, Capitals & Static GK';
        default:
            return 'National Affairs';
    }
}
const PYQ_OFFICIAL_HOST_RE = /(?:^|\.)(?:gov\.in|nic\.in|org\.in|rbi\.org\.in|sebi\.gov\.in|pib\.gov\.in|isro\.gov\.in|drdo\.gov\.in|nabfid\.org|nabard\.org|sidbi\.in|sbi\.co\.in|irdai\.gov\.in|pfrda\.org\.in|npci\.org\.in|un\.org|who\.int|imf\.org|worldbank\.org|adb\.org|wto\.org|unesco\.org|bis\.org|oecd\.org|olympics\.com|nobelprize\.org)$/i;
const PYQ_REPUTED_PRESS_HOST_RE = /(?:^|\.)(?:thehindu\.com|economictimes\.indiatimes\.com|timesofindia\.indiatimes\.com|indianexpress\.com|business-standard\.com|livemint\.com|moneycontrol\.com|ndtv\.com|indiatoday\.in|reuters\.com|bloomberg\.com|cnbctv18\.com|financialexpress\.com|hindustantimes\.com|deccanherald\.com|uniindia\.com|ptinews\.com|theprint\.in|businesstoday\.in|fortuneindia\.com|downtoearth\.org\.in|thehindubusinessline\.com|newindianexpress\.com|tribuneindia\.com|scroll\.in|barandbench\.com|livelaw\.in|iccbiznews\.com)$/i;
const PYQ_WRAPPER_HOST_RE = /(?:^|\.)(?:jkadworld\.com|virulworld\.com|farziupsc\.com|questionpaper4exam\.com|caalley\.com|gsmitra\.in|currentaffairspulse\.com|pw\.live)$/i;
const PYQ_WRAPPER_URL_RE = /\/(?:daily-current-affairs|current-affairs-\d|current-affairs-and-gk|master-upsc-current-affairs|news-in-short|daily-newsletter|monthly-current-affairs|weekly-current-affairs|gk-updates|next-exam|exams\/[a-z]+\/compilation|newsletter-archives)(?:[-_/]|$)/i;
const PYQ_WRAPPER_TITLE_RE = /\b(?:daily\s+current\s+affairs|current\s+affairs\s+and\s+gk|news\s+in\s+short|daily\s+newsletter|monthly\s+current\s+affairs\s+compilation|gk\s+updates\s*\(|top\s+news\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|upsc,\s*ssc\s*&\s*banking\s+notes|upsc\s+current\s+affairs\s+20\d{2}|daily,\s*weekly\s+and\s+monthly\s+current\s+affairs|school\s+assembly\s+news\s+headlines)\b/i;
export function classifyPyqDailyCaSourceKind(hit) {
    const host = extractHitHost(hit);
    const url = String(hit?.url || '').toLowerCase();
    const title = String(hit?.title || '').toLowerCase();
    const provider = String(hit?.provider || '').toLowerCase();
    if (/^(?:rbi_rss|sebi_rss|pib_rss|budget_releases)$/i.test(provider) ||
        (host && PYQ_OFFICIAL_HOST_RE.test(host) && !PYQ_WRAPPER_URL_RE.test(url))) {
        return 'official_primary';
    }
    if ((host && PYQ_WRAPPER_HOST_RE.test(host)) ||
        PYQ_WRAPPER_URL_RE.test(url) ||
        PYQ_WRAPPER_TITLE_RE.test(title)) {
        return 'aggregator_wrapper';
    }
    if (host && PYQ_REPUTED_PRESS_HOST_RE.test(host)) {
        return 'reputed_press';
    }
    return 'atomic_secondary';
}
export function extractPyqExamFacts(text = '') {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s)
        return {};
    const numMatches = s.match(/(?:(?:(?:\bRs\.?|₹|\bUSD|\$|\bINR)\s?\d[\d,]*(?:\.\d+)?\s*(?:(?:crore|cr|lakh|billion|million|trillion|bn|mn)\b)?)|\b\d+(?:\.\d+)?\s*(?:%|(?:bps|GW|GWh|MW|kg|km|crore|lakh|billion|million)\b)|\bT\+\d\b|\b\d{1,2}-year\b|\b\d+\s+(?:medals?|gold|silver|bronze|rare diseases?|satellites?|stamps?|CoEs?|days?)\b)/gi) || [];
    const numbers = Array.from(new Set(numMatches.map(m => m.trim()))).slice(0, 8);
    const staticAnchors = [];
    const baseYear = s.match(/\bbase\s+year\s+(?:of\s+)?20\d{2}(?:[-–]\d{2,4})?\b/i);
    if (baseYear)
        staticAnchors.push(baseYear[0]);
    const resMatch = s.match(/\b(?:UNSC|UN)?\s*Resolution\s+\d{3,5}(?:\s*\(20\d{2}\))?/i);
    if (resMatch)
        staticAnchors.push(resMatch[0].trim());
    const artMatch = s.match(/\bArticle\s+\d{1,3}[A-Z]?\b/i);
    if (artMatch)
        staticAnchors.push(artMatch[0]);
    const actMatch = s.match(/\b[A-Z][A-Za-z\s]{2,36}\s+Act,\s*(?:19|20)\d{2}\b/);
    if (actMatch)
        staticAnchors.push(actMatch[0].trim());
    const themeMatch = s.match(/\btheme\s*[:\-–]\s*["“]?([^"”.|]{8,85})["”]?/i);
    if (themeMatch &&
        !/\b(?:apply\s+normal|grey\s+theme|dark\s+mode|light\s+mode|print\s+this\s+page|change\s+language|font\s+size|contrast)\b/i.test(themeMatch[1])) {
        staticAnchors.push(`Theme: ${themeMatch[1].trim()}`);
    }
    const editionMatch = s.match(/\b\d+(?:st|nd|rd|th)\s+edition\b/i);
    if (editionMatch)
        staticAnchors.push(editionMatch[0]);
    const hqMatch = s.match(/\b(?:headquartered|HQ)\s+(?:in|at)\s+([A-Z][A-Za-z\s,]{2,30})/i);
    if (hqMatch)
        staticAnchors.push(`HQ: ${hqMatch[1].replace(/[.,;]+$/, '').trim()}`);
    const estMatch = s.match(/\b(?:established|incorporated|founded)\s+(?:in|on)\s+(?:[A-Za-z]+\s+\d{1,2},\s+)?(?:19|20)\d{2}\b/i);
    if (estMatch)
        staticAnchors.push(estMatch[0].trim());
    const regDirMatch = s.match(/\b(?:[A-Z][A-Za-z\s-]{2,40}\s+)?(?:Amendment\s+)?(?:Directions|Regulations|Guidelines|Framework|Policy),?\s*(?:19|20)\d{2}\b/);
    if (regDirMatch &&
        !/\b(?:privacy|cookie|editorial|terms)\s+policy\b/i.test(regDirMatch[0])) {
        staticAnchors.push(regDirMatch[0].trim());
    }
    const firstMatch = s.match(/\bfirst\s+(?:woman|female|industry\s+executive|private[- ]sector(?:\s+executive)?|indian|time\s+since\s+(?:19|20)\d{2})\b/i);
    if (firstMatch)
        staticAnchors.push(`Milestone: ${firstMatch[0].trim()}`);
    const idDigitMatches = s.match(/\b\d{1,2}-(?:digit|char(?:acter)?)\s+(?:unique\s+|alphanumeric\s+)?(?:[A-Z][A-Za-z0-9-]{1,18}(?:\s+[A-Z]{2,6})?|ID|number|code|health\s+ID|disability\s+ID|UTR|UAN)\b/gi) || [];
    const idDigits = Array.from(new Set(idDigitMatches.map(m => m.trim()))).slice(0, 4);
    const revMatches = [];
    const fromToMatches = s.match(/\b(?:(?:hiked|increased|revised|reduced|expanded)\s+)?(?:from\s+(?:Rs\.?|₹)?\s?\d[\d,]*(?:\.\d+)?%?(?:\s*(?:crore|cr|lakh))?\s+to\s+(?:Rs\.?|₹)?\s?\d[\d,]*(?:\.\d+)?%?(?:\s*(?:crore|cr|lakh|rare\s+diseases?|years?))?|extended\s+(?:till|until|to)\s+[A-Za-z0-9,\s]{4,24}|reopen(?:s|ed)?\s+on\s+[A-Za-z0-9,\s]{4,24})\b/gi) || [];
    for (const m of fromToMatches)
        revMatches.push(m.trim());
    const phaseMatches = s.match(/\b(?:[A-Z][A-Za-z-]{2,18}\s+(?:2\.0|3\.0|Phase[- ]?(?:II|III|IV|2|3))|VVP-II|RBSK\s+2\.0|WDC-PMKSY\s+2\.0)\b/g) || [];
    for (const m of phaseMatches)
        revMatches.push(m.trim());
    const revisionDeltas = Array.from(new Set(revMatches)).slice(0, 4);
    const sdgMatches = s.match(/\b(?:UN\s+SDG\s*[-#]?\s*\d{0,2}|SDG\s*[-#]?\s*\d{1,2}|Mission\s+LiFE)\b/gi) || [];
    const sdgLinks = Array.from(new Set(sdgMatches.map(m => m.trim()))).slice(0, 4);
    const exclMatches = s.match(/\b(?:excluding|except|barred\s+from|prohibited\s+from|do\s+not\s+issue)\s+[^.;|]{4,64}/gi) || [];
    const exclusions = Array.from(new Set(exclMatches.map(m => m.trim()))).slice(0, 3);
    const acronymCollisions = [];
    for (const cp of PYQ_CH04_COLLISION_PATTERNS) {
        if (cp.re.test(s)) {
            acronymCollisions.push({ acronym: cp.acronym, warning: cp.warning });
        }
    }
    const entityMatches = s.match(/\b(?:RBI|SEBI|IRDAI|PFRDA|NABARD|SIDBI|NaBFID|NHB|EXIM|NPCI|CCIL|DICGC|ECGC|NARCL|FSDC|SFIO|CERSAI|CKYCR|ReBIT|MIGA|EPFO|LIC|GIC\s+Re|PIB|MoCI|DPIIT|DFS|MNRE|MoHFW|MoD|MoHUA|MoMSME|MoRD|MoSJE|MoPNG|MoWCD|MoFPI|DRDO|BEL|DLRL|ISRO|NBCC|BSNL|UNGA|UNSC|UNDP|IMF|WTO|WHO|UNESCO|ADB|NITI Aayog|NeGD|IEPFA|REC|SFAC|NSIC|DGHS|CTCRD|UGC|Citi|HSBC|JPMorgan|MUFG|GIFT City|SCB|UCB|SFB|LAB|NBFC|D-SIB|D-SII|AIFI|PRAVAAH|ULI|NDS-OM|e-Kuber|UDGAM|DEAF|Daksh|PIDF|FREE-AI|SORR|MuleHunter\.AI|TReDS|SCORES|Dharohar|Project\s+Nexus|NPS\s+Vatsalya|PM-SGMBY|PMKSY|PMVVY|PMMVY|DAY-NRLM|DAY-NULM|VVP-II|NPRD|Jan\s?Samarth|ABHA|UDID|DigiLocker|Zoowin|BHASKAR|BeiDou|CPA|DvP|DVp)\b/g) || [];
    const entities = Array.from(new Set(entityMatches.map(e => (e === 'DVp' ? 'DvP' : e)))).slice(0, 12);
    return {
        ...(numbers.length ? { numbers } : {}),
        ...(staticAnchors.length ? { staticAnchors: Array.from(new Set(staticAnchors)).slice(0, 5) } : {}),
        ...(entities.length ? { entities } : {}),
        ...(idDigits.length ? { idDigits } : {}),
        ...(revisionDeltas.length ? { revisionDeltas } : {}),
        ...(sdgLinks.length ? { sdgLinks } : {}),
        ...(exclusions.length ? { exclusions } : {}),
        ...(acronymCollisions.length ? { acronymCollisions } : {}),
    };
}
export function buildPyqDailyCaCoverageReport(hits = []) {
    const arr = Array.isArray(hits) ? hits : [];
    const sourceMix = {
        official_primary: 0,
        reputed_press: 0,
        atomic_secondary: 0,
        aggregator_wrapper: 0,
    };
    const sectionCounts = {};
    const coveredSet = new Set();
    const tierCounts = {
        tier1_core: 0,
        tier2_high: 0,
        tier3_medium: 0,
        tier4_low: 0,
    };
    const chWeightAgg = new Map();
    let totalWeightScore = 0;
    let withNumbers = 0;
    let withStatic = 0;
    for (const h of arr) {
        const sk = h?.pyqSourceKind || classifyPyqDailyCaSourceKind(h);
        sourceMix[sk] = (sourceMix[sk] || 0) + 1;
        const sec = String(h?.pyqSection || 'National Affairs');
        sectionCounts[sec] = (sectionCounts[sec] || 0) + 1;
        let primaryChId = 'general';
        for (const chLabel of Array.isArray(h?.pyqChapters) ? h.pyqChapters : []) {
            const m = String(chLabel).match(/^(ch\d{2}):/i);
            if (m) {
                const chId = m[1].toLowerCase();
                coveredSet.add(chId);
                if (primaryChId === 'general')
                    primaryChId = chId;
            }
        }
        const wEntry = getPyqChapterWeightEntry(primaryChId, `${h?.title || ''} ${h?.snippet || ''}`);
        const effWeight = Number.isFinite(Number(h?.pyqEffectiveWeight))
            ? Number(h.pyqEffectiveWeight)
            : Number.isFinite(Number(h?.pyqWeight))
                ? Number(h.pyqWeight)
                : wEntry.weight;
        const effTier = h?.pyqWeightTier || wEntry.tier;
        tierCounts[effTier] = (tierCounts[effTier] || 0) + 1;
        totalWeightScore += effWeight;
        const prevAgg = chWeightAgg.get(primaryChId);
        if (prevAgg) {
            prevAgg.count += 1;
            prevAgg.weight = Math.max(prevAgg.weight, effWeight);
        }
        else {
            chWeightAgg.set(primaryChId, { chapterId: primaryChId, count: 1, weight: effWeight });
        }
        const facts = h?.pyqExamFacts || {};
        if (Array.isArray(facts.numbers) && facts.numbers.length > 0)
            withNumbers += 1;
        if (Array.isArray(facts.staticAnchors) && facts.staticAnchors.length > 0)
            withStatic += 1;
    }
    const totalHits = arr.length;
    const pct = (n) => (totalHits > 0 ? Math.round((n / totalHits) * 100) : 0);
    const highYieldTargets = ['ch01', 'ch02', 'ch03', 'ch04', 'ch05', 'ch08', 'ch09', 'ch10', 'ch11', 'ch13', 'ch16'];
    const coveredChapterIds = Array.from(coveredSet).sort();
    const missingHighYieldChapterIds = highYieldTargets.filter(id => !coveredSet.has(id));
    const topWeightedChapters = Array.from(chWeightAgg.values())
        .sort((a, b) => b.count * b.weight - a.count * a.weight)
        .slice(0, 6);
    return {
        totalHits,
        atomicStoryPct: pct(totalHits - sourceMix.aggregator_wrapper),
        withNumbersPct: pct(withNumbers),
        withStaticAnchorsPct: pct(withStatic),
        sourceMix,
        sectionCounts,
        coveredChapterIds,
        missingHighYieldChapterIds,
        weightedIndex: {
            totalWeightScore: Number(totalWeightScore.toFixed(2)),
            avgWeight: totalHits > 0 ? Number((totalWeightScore / totalHits).toFixed(2)) : 0,
            tierCounts,
            topWeightedChapters,
        },
    };
}
export function annotateHitsWithPyqBlueprint(hits = [], plan, prefetchedPassagesByUrl) {
    if (!Array.isArray(hits) || !hits.length || !plan?.isPyqGrounded)
        return hits;
    return hits.map(hit => {
        const pref = prefetchedPassagesByUrl?.get(String(hit?.url || ''))
            || prefetchedPassagesByUrl?.get(String(hit?.canonicalUrl || ''))
            || null;
        const prefExcerpt = pref?.passageText ? String(pref.passageText).slice(0, 2200) : '';
        const hay = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.quoteSpan || ''} ${prefExcerpt}`.trim();
        const hitChapters = matchPyqCompendiumChapters(hay, 2).filter(m => m.matchedTerms.length > 0);
        const chosen = hitChapters.length > 0 ? hitChapters : plan.matchedChapters.slice(0, 1);
        const primaryChId = chosen[0]?.chapter.id || '';
        const pyqSection = getPyqChapterSectionLabel(primaryChId);
        const pyqSourceKind = classifyPyqDailyCaSourceKind(hit);
        const weightEntry = getPyqChapterWeightEntry(primaryChId, hay);
        const archetypes = detectHitPyqArchetypes(hay);
        const pyqExamFacts = extractPyqExamFacts(hay);
        const factSub = computePyqFactSubWeight(hay, pyqExamFacts, primaryChId);
        const effectiveWeight = Number((weightEntry.weight * factSub.multiplier).toFixed(2));
        const host = String(hit?.domain || '').toLowerCase().replace(/^www\./, '');
        const onPreferredDomain = plan.preferredDomains.some(d => host === d || host.endsWith(`.${d}`));
        const sourceBonus = pyqSourceKind === 'official_primary'
            ? 1.4
            : pyqSourceKind === 'reputed_press'
                ? 0.9
                : pyqSourceKind === 'aggregator_wrapper'
                    ? -2.0
                    : 0;
        const priorityScore = Number(((hitChapters.length > 0 ? hitChapters[0].score : 0.2) +
            archetypes.length * 0.45 +
            (onPreferredDomain ? 0.9 : 0) +
            sourceBonus +
            (weightEntry.weight - 1.0) * 0.8 +
            factSub.scoreDelta +
            ((pyqExamFacts.numbers?.length || 0) > 0 ? 0.35 : 0) +
            ((pyqExamFacts.staticAnchors?.length || 0) > 0 ? 0.4 : 0)).toFixed(2));
        const trapCues = Array.from(new Set(chosen.flatMap(c => c.chapter.examinerTraps))).slice(0, 2);
        const hasFacts = Boolean(pyqExamFacts.numbers?.length ||
            pyqExamFacts.staticAnchors?.length ||
            pyqExamFacts.entities?.length ||
            pyqExamFacts.idDigits?.length ||
            pyqExamFacts.revisionDeltas?.length ||
            pyqExamFacts.sdgLinks?.length ||
            pyqExamFacts.exclusions?.length ||
            pyqExamFacts.acronymCollisions?.length);
        return {
            ...hit,
            pyqChapters: chosen.map(c => `${c.chapter.id}: ${c.chapter.title} (${c.chapter.questionCount} Qs)`),
            pyqSection,
            pyqSourceKind,
            pyqWeight: weightEntry.weight,
            pyqWeightTier: weightEntry.tier,
            pyqFactSubWeight: factSub.multiplier,
            ...(factSub.signals.length ? { pyqFactSignals: factSub.signals } : {}),
            ...(factSub.templateId ? { pyqSubWeightTemplate: factSub.templateId } : {}),
            pyqEffectiveWeight: effectiveWeight,
            ...(archetypes.length ? { pyqArchetypes: archetypes } : {}),
            ...(hasFacts ? { pyqExamFacts } : {}),
            pyqPriorityScore: priorityScore,
            ...(trapCues.length ? { pyqTrapCues: trapCues } : {}),
        };
    });
}
export function isHitRelevantToPyqQuery(hit, query = '') {
    const hay = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.url || ''}`.toLowerCase();
    const qLow = String(query || '').toLowerCase();
    const intent = detectDailyCurrentAffairsIntent(qLow);
    // Broad daily current affairs digests accept official items across any PYQ chapter
    if (intent.isDaily) {
        const chMatches = matchPyqCompendiumChapters(hay, 1);
        if (chMatches.some(m => m.matchedTerms.length > 0))
            return true;
    }
    const stop = new Set([
        'what', 'when', 'where', 'with', 'from', 'that', 'this', 'latest', 'today', 'daily', 'current',
        'affairs', 'news', '2024', '2025', '2026', '2027', 'india', 'indian', 'based', 'year', 'previous',
        'questions', 'compendium', 'search', 'retrieve', 'update', 'updates', 'about', 'for', 'the', 'and',
    ]);
    const qToks = qLow.split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !stop.has(t));
    if (qToks.length === 0)
        return true;
    return qToks.some(t => hay.includes(t));
}
export function extractHitHost(hit) {
    const explicitDom = String(hit?.domain || '').toLowerCase().trim().replace(/^www\./, '');
    if (explicitDom)
        return explicitDom;
    const rawUrl = String(hit?.url || '').trim();
    const m = rawUrl.match(/^https?:\/\/([^/?#:]+)/i);
    return m ? String(m[1] || '').toLowerCase().replace(/^www\./, '') : '';
}
function extractExplicitUrlYearMonth(urlNoQuery = "") {
    const ymName = urlNoQuery.match(/\/(20\d{2})\/(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)(?:\/|$)/i);
    if (ymName) {
        const month = MONTH_INDEX_BY_TOKEN[ymName[2].toLowerCase()];
        if (month)
            return { year: Number(ymName[1]), month };
    }
    const nameYear = urlNoQuery.match(/\/(?:month\/)?(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)[-_/](20\d{2})(?:\/|$|\.pdf)/i);
    if (nameYear) {
        const month = MONTH_INDEX_BY_TOKEN[nameYear[1].toLowerCase()];
        if (month)
            return { year: Number(nameYear[2]), month };
    }
    const ymDigits = urlNoQuery.match(/\/(20\d{2})\/(0?[1-9]|1[0-2])(?:\/|$)/);
    if (ymDigits) {
        return { year: Number(ymDigits[1]), month: Number(ymDigits[2]) };
    }
    const compactPdf = urlNoQuery.match(/\/[a-z]*(20\d{2})(0[1-9]|1[0-2])\d{2,}\.pdf$/i);
    if (compactPdf) {
        return { year: Number(compactPdf[1]), month: Number(compactPdf[2]) };
    }
    return null;
}
function extractExplicitUrlDayMonthYear(urlNoQuery = "") {
    const dmy = urlNoQuery.match(/(?:^|[-_/])(0?[1-9]|[12]\d|3[01])[-_](january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)[-_](20\d{2})(?:[-_/]|$|\.html?|\.pdf)/i);
    if (dmy) {
        const month = MONTH_INDEX_BY_TOKEN[dmy[2].toLowerCase()];
        if (month) {
            return `${dmy[3]}-${String(month).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
        }
    }
    const mdy = urlNoQuery.match(/(?:^|[-_/])(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)[-_](0?[1-9]|[12]\d|3[01])[-_](20\d{2})(?:[-_/]|$|\.html?|\.pdf)/i);
    if (mdy) {
        const month = MONTH_INDEX_BY_TOKEN[mdy[1].toLowerCase()];
        if (month) {
            return `${mdy[3]}-${String(month).padStart(2, '0')}-${String(Number(mdy[2])).padStart(2, '0')}`;
        }
    }
    const iso = urlNoQuery.match(/(?:^|[-_/])(20\d{2})[-_/](0[1-9]|1[0-2])[-_/](0[1-9]|[12]\d|3[01])(?:[-_/]|$|\.html?)/);
    if (iso) {
        return `${iso[1]}-${iso[2]}-${iso[3]}`;
    }
    return null;
}
export function isPyqDailyCaNoisyHit(hit, opts = {}) {
    if (!hit || typeof hit !== 'object')
        return true;
    const isDaily = opts.isDailyCurrentAffairs !== false;
    const url = String(hit.url || '').trim();
    const host = extractHitHost(hit);
    const explicitDomains = Array.isArray(opts.domains)
        ? opts.domains.map(d => String(d || '').toLowerCase().trim().replace(/^www\./, '')).filter(Boolean)
        : [];
    const explicitlyAllowed = explicitDomains.length > 0 &&
        explicitDomains.some(d => host === d || host.endsWith(`.${d}`));
    if (explicitlyAllowed)
        return false;
    if (host &&
        PYQ_DAILY_CA_EXCLUDED_DOMAINS.some(ex => host === ex || host.endsWith(`.${ex}`))) {
        return true;
    }
    const urlNoQuery = url.split(/[?#]/)[0].toLowerCase();
    if (/\.(?:xml|rss|atom)$/i.test(urlNoQuery) ||
        /\/(?:pressreleases_rss|notifications_rss|rss|atom|feed)(?:\.[a-z0-9]+)?\/?$/i.test(urlNoQuery) ||
        /\/(?:shorts|reel|reels|watch)(?:\/|$)/i.test(urlNoQuery)) {
        return true;
    }
    const isOfficial = /\.(?:gov\.in|nic\.in|org\.in)$/i.test(host) || host === 'un.org' || host === 'who.int';
    const titleAndUrl = `${hit.title || ''} ${url}`.toLowerCase();
    // Filter taxonomy, pagination, and bare section archive/hub pages (e.g. /category/rbi?page=2, /news, /current-affairs-2)
    if (/\/(?:category|tag|tags|author|topics)\//i.test(urlNoQuery)) {
        return true;
    }
    if (/[?&](?:page|paged)=\d+/i.test(url) && !/[?&](?:prid|id)=/i.test(url)) {
        return true;
    }
    try {
        const pathname = new URL(url).pathname.toLowerCase();
        if (!isOfficial &&
            /^\/(?:(?:news|latest-news|updates|archives?|current-affairs(?:-2)?|daily-current-affairs|daily-ca|national-news|banking-awareness|banking-current-affairs|economy|business|finance|markets\/(?:india|today))\/?)$/i.test(pathname)) {
            return true;
        }
        if (!isOfficial && pathname === '/') {
            return true;
        }
        if (!isOfficial &&
            isDaily &&
            /\/(?:banking-current-affairs|markets\/(?:india|today))\/?$/i.test(pathname)) {
            return true;
        }
    }
    catch {
        // Ignore malformed URL parse and fall through to remaining rules
    }
    if (isDaily) {
        // Filter Devanagari-only duplicate news titles on English daily CA queries
        if (/[\u0900-\u097F]/.test(String(hit.title || ''))) {
            return true;
        }
        // Filter static GK listicles, tenders pages, routine daily market-ops tables, and internal book-contest results
        if (/(?:^|\.)(?:vedantu\.com|byjus\.com|toppr\.com|geeksforgeeks\.org)$/i.test(host) &&
            /\/general-knowledge\//i.test(urlNoQuery)) {
            return true;
        }
        if (/\/tenders?(?:\/|$)/i.test(urlNoQuery) ||
            /\bmoney\s+market\s+operations\s+as\s+on\b/i.test(titleAndUrl) ||
            /\bscheme\s+for\s+writing\s+books\s+originally\s+in\s+hindi\b/i.test(titleAndUrl)) {
            return true;
        }
        // Filter bare official portal/index titles that carry no specific story headline
        const rawTitleTrim = String(hit.title || '').trim();
        if (/^(?:press\s+releases?|notifications?|press\s+release\s+page|factsheet\s+details(?:\s*:\s*factsheet\s+details)?|rbi\s+bulletin\s*[–-]\s*[a-z]+\s+\d{4})(?:\s*[:/|–-]\s*(?:official\s+website\s+of\s+reserve\s+bank\s+of\s+india|reserve\s+bank\s+of\s+india|press\s+information\s+bureau|pib))?$/i.test(rawTitleTrim)) {
            return true;
        }
        // Filter routine individual SEBI enforcement recovery notices (e.g. PAN defaulter attachments/release orders)
        if (/\/enforcement\/recovery-proceedings\//i.test(urlNoQuery) ||
            (/\b(?:notice\s+of\s+attachment|release\s+order|recovery\s+proceedings)\b/i.test(titleAndUrl) && /\bpan\s*:/i.test(titleAndUrl))) {
            return true;
        }
        // Filter clearly off-month static magazine PDFs and stale archive/roundup URLs
        const targetIso = String(opts.targetIsoDate || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(targetIso)) {
            const tgtYear = Number(targetIso.slice(0, 4));
            const tgtMonth = Number(targetIso.slice(5, 7));
            const explicitYm = extractExplicitUrlYearMonth(urlNoQuery);
            if (explicitYm) {
                const monthGap = (tgtYear - explicitYm.year) * 12 + (tgtMonth - explicitYm.month);
                if (monthGap >= 2 || monthGap <= -2) {
                    return true;
                }
            }
            const explicitDayIso = extractExplicitUrlDayMonthYear(urlNoQuery);
            if (explicitDayIso) {
                const tgtMs = Date.parse(`${targetIso}T00:00:00Z`);
                const dayMs = Date.parse(`${explicitDayIso}T00:00:00Z`);
                if (Number.isFinite(tgtMs) && Number.isFinite(dayMs)) {
                    const dayGap = Math.abs(tgtMs - dayMs) / 86_400_000;
                    if (dayGap >= 4 && !isOfficial) {
                        return true;
                    }
                }
            }
        }
    }
    if (!isOfficial &&
        /\b(?:book\s+your\s+pass|buy\s+tickets|register\s+now\s+for\s+(?:the\s+)?(?:summit|conference)|youtube\s+shorts?|instagram\s+reel)\b/i.test(titleAndUrl)) {
        return true;
    }
    return false;
}
const PYQ_EVENT_STOPWORD_RE = /^(?:the|and|for|with|from|that|this|into|over|after|amid|under|india|indian|news|today|daily|current|affairs|update|updates|latest|dec|december|nov|november|2026|2025|2024|pdf|live|highlights|check|full|list|know|here|what|when|how|why|says|said|keeps|unchanged|announces|announced|releases|released|report|press|release|circular|reserve|bank|appointed|appoints|appointment|named|names|chosen|picked|elected|former|ex|new|first|head|chief|chairman|managing|director|president|secretary|general|extends|support|country|industry|executive|sector|mandates|short|approvals|deadlock|govt|government|ministry|minister|union|national|state|sets|gets|marks|signs|launches|launched)$/;
function extractPyqRareTitleTokens(title = '') {
    const normalized = String(title || '')
        .toLowerCase()
        .replace(/['’]s\b/g, '')
        .replace(/\breserve\s+bank\s+of\s+india\b/g, ' rbi ')
        .replace(/\bsecurities\s+and\s+exchange\s+board\s+of\s+india\b/g, ' sebi ')
        .replace(/\bg[- ]?secs?\b/g, ' gsec ')
        .replace(/\bshort[- ]?(?:sell|selling|sales?)\b/g, ' shortsell ')
        .replace(/\bnon[- ]?banks?\b/g, ' nonbank ')
        .replace(/\bprivate[- ]?sector\b/g, ' privatesector ')
        .replace(/\bdirection\b/g, ' direction ');
    const toks = normalized
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .map(t => (t.length >= 5 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t))
        .filter(t => t.length >= 3 && !PYQ_EVENT_STOPWORD_RE.test(t));
    return Array.from(new Set(toks));
}
export function arePyqTitlesSameEvent(titleA = '', titleB = '') {
    const rawA = String(titleA || '').toLowerCase();
    const rawB = String(titleB || '').toLowerCase();
    const namePairs = [
        /\bcatherine\s+pollard\b/,
        /\btarun\s+chhabra\b/,
        /\bjagannath\s+nayak\b/,
    ];
    for (const np of namePairs) {
        if (np.test(rawA) && np.test(rawB))
            return true;
    }
    const a = extractPyqRareTitleTokens(titleA);
    const b = extractPyqRareTitleTokens(titleB);
    if (a.length === 0 || b.length === 0)
        return false;
    const setB = new Set(b);
    let shared = 0;
    for (const tok of a) {
        if (setB.has(tok))
            shared += 1;
    }
    if (shared >= 3)
        return true;
    const minLen = Math.min(a.length, b.length);
    return minLen >= 2 && shared >= 2 && shared / minLen >= 0.5;
}
export function buildPyqEventClusterKey(hit) {
    const hay = `${hit?.title || ''} ${String(hit?.snippet || '').slice(0, 140)}`.toLowerCase();
    if (/\b(?:mpc|monetary\s+policy\s+committee|repo\s+rate)\b/.test(hay) && /\b(?:rbi|reserve\s+bank|repo)\b/.test(hay)) {
        const rateMatch = hay.match(/\b(\d+(?:\.\d+)?)\s*%/);
        return `cluster:rbi_mpc_${rateMatch ? rateMatch[1] : 'rate'}`;
    }
    if (/\bnational\s+consumer\s+(?:rights\s+)?day\b/.test(hay)) {
        return 'cluster:national_consumer_day';
    }
    if (/\b(?:good\s+governance\s+day|atal\s+bihari\s+vajpayee)\b/.test(hay) && /\b(?:dec|december|25)\b/.test(hay)) {
        return 'cluster:good_governance_day';
    }
    const titleTokens = extractPyqRareTitleTokens(String(hit?.title || '')).sort().slice(0, 5);
    if (titleTokens.length === 0) {
        return `url:${String(hit?.canonicalUrl || hit?.url || Math.random())}`;
    }
    return `cluster:${titleTokens.join('_')}`;
}
function parsePublishedTimestampMs(raw = '') {
    const s = String(raw || '').trim();
    if (!s)
        return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        const isoMs = Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(isoMs))
            return isoMs;
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : null;
}
export function scorePyqTargetDateFreshness(hit, targetIsoDate = '', targetHumanDate = '') {
    const targetIso = String(targetIsoDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetIso))
        return 0;
    const targetYear = targetIso.slice(0, 4);
    const targetYm = targetIso.slice(0, 7);
    const targetDay = Number(targetIso.slice(8, 10));
    const monthIdx = Number(targetIso.slice(5, 7)) - 1;
    const monthName = (MONTH_NAME_LIST[monthIdx] || 'december').toLowerCase();
    const monthShort = monthName.slice(0, 3);
    const pubRaw = String(hit?.publishedAt || hit?.publishedDate || '').trim();
    const text = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.url || ''} ${pubRaw}`.toLowerCase();
    let score = 0;
    const tgtMs = Date.parse(`${targetIso}T00:00:00Z`);
    const pubMs = parsePublishedTimestampMs(pubRaw);
    if (pubRaw.startsWith(targetIso)) {
        score += 3.5;
    }
    else if (pubMs !== null && Number.isFinite(tgtMs)) {
        const pubIso = new Date(pubMs).toISOString().slice(0, 10);
        const diffDays = Math.abs(tgtMs - pubMs) / 86_400_000;
        if (pubIso === targetIso)
            score += 3.5;
        else if (diffDays <= 2)
            score += 2.6;
        else if (diffDays <= 3)
            score += 1.8;
        else if (diffDays <= 7)
            score += 0.35;
        else if (diffDays <= 21)
            score -= 0.6;
        else
            score -= 2.2;
    }
    const exactDateRe = new RegExp(`(?:\\b${targetDay}(?:st|nd|rd|th)?\\s+(?:${monthName}|${monthShort})\\b|\\b(?:${monthName}|${monthShort})\\s+${targetDay}(?:st|nd|rd|th)?\\b|${targetIso})`, 'i');
    const hasExactDayMatch = exactDateRe.test(text) || Boolean(targetHumanDate && text.includes(targetHumanDate.toLowerCase()));
    if (hasExactDayMatch) {
        score += 2.8;
    }
    else if (text.includes(`${monthName} ${targetYear}`) || text.includes(`${monthShort} ${targetYear}`) || text.includes(targetYm)) {
        const urlLow = String(hit?.url || '').toLowerCase();
        const isMonthlyHubUrl = /\/month\/[a-z]+-\d{4}\/?$/i.test(urlLow) ||
            new RegExp(`/${monthName}-${targetYear}/?$`, 'i').test(urlLow);
        score += isMonthlyHubUrl ? 0.25 : 0.8;
    }
    // Penalize clearly stale years unless the target year is also present
    const staleYearMatch = text.match(/\b(201\d|202[0-5])\b/);
    if (staleYearMatch && !text.includes(targetYear)) {
        score -= 2.5;
    }
    return score;
}
export function filterAndDiversifyPyqDailyCaHits(hits = [], plan, opts = {}) {
    const input = Array.isArray(hits) ? hits : [];
    if (!input.length)
        return [];
    const maxHits = Math.max(1, Math.min(24, Number(opts.maxHits) || 20));
    const targetIso = opts.targetIsoDate || plan?.targetDateIso || '';
    const targetHuman = plan?.targetDateHuman || '';
    const cleanHits = input.filter(h => !isPyqDailyCaNoisyHit(h, { domains: opts.domains, targetIsoDate: targetIso, isDailyCurrentAffairs: true }));
    const nonNoisePool = cleanHits.length > 0 ? cleanHits : input;
    // Prefer atomic single-story primary & press sources; drop SEO digest wrappers whenever at least min(maxHits, 10) atomic stories exist
    const atomicPool = nonNoisePool.filter(h => classifyPyqDailyCaSourceKind(h) !== 'aggregator_wrapper');
    const pool = atomicPool.length >= Math.min(maxHits, 10) ? atomicPool : nonNoisePool;
    const maxPerCluster = Math.max(1, Number(opts.maxPerEventCluster) || 1);
    const maxPerDomain = Math.max(1, Number(opts.maxPerDomain) || 3);
    const tgtMs = /^\d{4}-\d{2}-\d{2}$/.test(String(targetIso || '').slice(0, 10))
        ? Date.parse(`${String(targetIso).slice(0, 10)}T00:00:00Z`)
        : NaN;
    const enriched = pool.map((hit, origIdx) => {
        const hay = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.quoteSpan || ''}`.trim();
        const chMatch = matchPyqCompendiumChapters(hay, 1).filter(m => m.matchedTerms.length > 0);
        const chapterId = chMatch[0]?.chapter.id || 'general';
        const weightEntry = getPyqChapterWeightEntry(chapterId, hay);
        const host = extractHitHost(hit) || `dom-${origIdx}`;
        const clusterKey = buildPyqEventClusterKey(hit);
        const freshnessScore = scorePyqTargetDateFreshness(hit, targetIso, targetHuman);
        const sourceKind = classifyPyqDailyCaSourceKind(hit);
        const onPreferred = Array.isArray(plan?.preferredDomains)
            ? plan.preferredDomains.some(d => host === d || host.endsWith(`.${d}`))
            : false;
        const isLiveAuthorityFeed = /^(?:rbi_rss|sebi_rss|pib_rss|budget_releases)$/i.test(String(hit?.provider || ''));
        const pubMs = parsePublishedTimestampMs(String(hit?.publishedAt || hit?.publishedDate || ''));
        const isFreshDated = (pubMs !== null && Number.isFinite(tgtMs) && Math.abs(tgtMs - pubMs) / 86_400_000 <= 3.5) ||
            freshnessScore >= 2.5;
        const isFreshAuthorityHit = isLiveAuthorityFeed && isFreshDated;
        const sourceQualityBonus = sourceKind === 'official_primary'
            ? isFreshDated ? 2.0 : 0.4
            : sourceKind === 'reputed_press'
                ? 1.3
                : sourceKind === 'aggregator_wrapper'
                    ? -3.5
                    : 0;
        const examFacts = extractPyqExamFacts(hay);
        const factSub = computePyqFactSubWeight(hay, examFacts, chapterId);
        const richnessBonus = (examFacts.numbers?.length ? Math.min(0.8, examFacts.numbers.length * 0.25) : 0) +
            (examFacts.staticAnchors?.length ? 0.5 : 0);
        const weightBonus = (weightEntry.weight - 1.0) * 1.4;
        const baseScore = (Number.isFinite(Number(hit?.rrfScore)) ? Number(hit.rrfScore) * 4 : 0) +
            (Number.isFinite(Number(hit?.score)) ? Number(hit.score) * 2 : Math.max(0, 1.5 - origIdx * 0.04)) +
            (chMatch[0] ? Math.min(3, chMatch[0].score * 0.4) : 0) +
            (onPreferred ? 0.9 : 0) +
            (isFreshAuthorityHit ? 1.5 : 0) +
            sourceQualityBonus +
            richnessBonus +
            weightBonus +
            factSub.scoreDelta +
            freshnessScore;
        return {
            hit,
            origIdx,
            chapterId,
            weightEntry,
            factSub,
            host,
            clusterKey,
            baseScore,
        };
    });
    const selected = [];
    const selectedUrls = new Set();
    const clusterCounts = new Map();
    const domainCounts = new Map();
    const chapterCounts = new Map();
    const tryPickNext = (strictClusterCap, strictDomainCap, chapterCapRelax, dedupeByTitleOverlap) => {
        let bestIdx = -1;
        let bestScore = -Infinity;
        for (let i = 0; i < enriched.length; i += 1) {
            const item = enriched[i];
            const urlKey = String(item.hit?.canonicalUrl || item.hit?.url || item.origIdx);
            if (selectedUrls.has(urlKey))
                continue;
            if ((clusterCounts.get(item.clusterKey) || 0) >= strictClusterCap)
                continue;
            if (dedupeByTitleOverlap &&
                selected.some(prev => arePyqTitlesSameEvent(String(prev.hit?.title || ''), String(item.hit?.title || '')))) {
                continue;
            }
            const effDomCap = /^(?:rbi\.org\.in|pib\.gov\.in|sebi\.gov\.in)$/i.test(item.host)
                ? Math.max(strictDomainCap, 4)
                : strictDomainCap;
            if ((domainCounts.get(item.host) || 0) >= effDomCap)
                continue;
            const chSeen = chapterCounts.get(item.chapterId) || 0;
            const keepTightCap = (item.weightEntry.tier === 'tier1_core' || item.weightEntry.tier === 'tier4_low') &&
                chapterCapRelax < 99;
            const tierSlotCap = keepTightCap
                ? item.weightEntry.maxDailySlots
                : item.weightEntry.maxDailySlots + chapterCapRelax;
            if (chSeen >= tierSlotCap)
                continue;
            const wScale = Math.max(0.45, item.weightEntry.weight * item.factSub.multiplier);
            const diversityBonus = (chSeen === 0 ? 1.25 : chSeen === 1 ? 0.35 : -0.5 * Math.min(4, chSeen - 1)) * wScale;
            const effective = item.baseScore + diversityBonus;
            if (effective > bestScore) {
                bestScore = effective;
                bestIdx = i;
            }
        }
        if (bestIdx === -1)
            return false;
        const chosen = enriched[bestIdx];
        const urlKey = String(chosen.hit?.canonicalUrl || chosen.hit?.url || chosen.origIdx);
        selected.push(chosen);
        selectedUrls.add(urlKey);
        clusterCounts.set(chosen.clusterKey, (clusterCounts.get(chosen.clusterKey) || 0) + 1);
        domainCounts.set(chosen.host, (domainCounts.get(chosen.host) || 0) + 1);
        chapterCounts.set(chosen.chapterId, (chapterCounts.get(chosen.chapterId) || 0) + 1);
        return true;
    };
    // Pass 1: Strict event-cluster, title-overlap dedup, domain diversity, and PYQ tier slot caps
    while (selected.length < maxHits && tryPickNext(maxPerCluster, maxPerDomain, 0, true)) { }
    // Pass 2: Relax domain & Tier 2/3 chapter caps slightly while keeping Tier 1 & Tier 4 capped for balanced breadth
    while (selected.length < maxHits && tryPickNext(maxPerCluster, maxPerDomain + 2, 1, true)) { }
    // Pass 3: Fill remaining clean unique-event slots up to maxHits
    while (selected.length < maxHits && tryPickNext(99, 99, 99, true)) { }
    // Pass 4: Last-resort fill only if pool had fewer than maxHits distinct events
    while (selected.length < maxHits && tryPickNext(99, 99, 99, false)) { }
    return selected.slice(0, maxHits).map(s => s.hit);
}
export function formatPyqCurrentAffairsSection(plan, annotatedHits = [], coverage = null) {
    if (!plan || !plan.isPyqGrounded || !plan.matchedChapters.length)
        return '';
    const lines = [
        plan.isDailyCurrentAffairs
            ? 'PYQ Compendium Current Affairs Blueprint:'
            : 'PYQ Compendium Alignment:',
    ];
    const chList = plan.matchedChapters
        .map(m => `${m.chapter.id.toUpperCase()} ${m.chapter.title} (${m.chapter.questionCount} Qs)`)
        .join(' | ');
    lines.push(`- Chapters: ${chList}`);
    if (plan.targetDateHuman) {
        lines.push(`- Target Date: ${plan.targetDateHuman} (${plan.targetDateIso || ''})`);
    }
    if (plan.recommendedRecencyDays > 0) {
        lines.push(`- Freshness Window: last ${plan.recommendedRecencyDays} day(s) | Scope: ${plan.recommendedScope}`);
    }
    if (plan.recommendedFeeds.length > 0) {
        lines.push(`- Authority Feeds: ${plan.recommendedFeeds.join(', ')}`);
    }
    if (coverage && coverage.totalHits > 0) {
        lines.push(`- Source Quality: ${coverage.atomicStoryPct}% atomic (${coverage.sourceMix.official_primary} official, ${coverage.sourceMix.reputed_press} press, ${coverage.sourceMix.atomic_secondary} secondary, ${coverage.sourceMix.aggregator_wrapper} wrappers) | Numbers: ${coverage.withNumbersPct}% | Static Anchors: ${coverage.withStaticAnchorsPct}%`);
        if (coverage.weightedIndex) {
            const tc = coverage.weightedIndex.tierCounts;
            lines.push(`- Weighted Index: avg ${coverage.weightedIndex.avgWeight} (total ${coverage.weightedIndex.totalWeightScore}) | Tiers: T1=${tc.tier1_core}, T2=${tc.tier2_high}, T3=${tc.tier3_medium}, T4=${tc.tier4_low}`);
        }
        if (coverage.missingHighYieldChapterIds.length > 0) {
            lines.push(`- Uncovered High-Yield Chapters: ${coverage.missingHighYieldChapterIds.join(', ')}`);
        }
    }
    if (plan.trapChecklist.length > 0) {
        lines.push(`- Examiner Traps to Verify: ${plan.trapChecklist.slice(0, 3).join(' | ')}`);
    }
    if (plan.isDailyCurrentAffairs && Array.isArray(annotatedHits) && annotatedHits.length > 0) {
        const bySection = new Map();
        for (const h of annotatedHits) {
            const sec = String(h?.pyqSection || 'National Affairs');
            const list = bySection.get(sec) || [];
            list.push(h);
            bySection.set(sec, list);
        }
        lines.push('\nStructured Exam Digest (by PYQ Section):');
        for (const [sec, items] of bySection.entries()) {
            lines.push(`\n### ${sec}`);
            for (const h of items) {
                const cite = h?.citeKey ? `[${h.citeKey}] ` : '';
                const tierBadge = h?.pyqWeightTier && Number.isFinite(Number(h?.pyqWeight))
                    ? `[${formatPyqTierTag(h.pyqWeightTier)} w=${Number(h.pyqEffectiveWeight ?? h.pyqWeight).toFixed(2)}${Number.isFinite(Number(h?.pyqFactSubWeight)) && h.pyqFactSubWeight !== 1 ? ` (×${Number(h.pyqFactSubWeight).toFixed(2)})` : ''}] `
                    : '';
                const facts = h?.pyqExamFacts || {};
                const factBits = [];
                if (facts.numbers?.length)
                    factBits.push(`Figures: ${facts.numbers.slice(0, 4).join(', ')}`);
                if (facts.staticAnchors?.length)
                    factBits.push(`Static: ${facts.staticAnchors.slice(0, 2).join('; ')}`);
                if (facts.idDigits?.length)
                    factBits.push(`ID Digits: ${facts.idDigits.slice(0, 2).join(', ')}`);
                if (facts.revisionDeltas?.length)
                    factBits.push(`Revision: ${facts.revisionDeltas.slice(0, 2).join('; ')}`);
                if (facts.sdgLinks?.length)
                    factBits.push(`SDG: ${facts.sdgLinks.slice(0, 2).join(', ')}`);
                if (facts.exclusions?.length)
                    factBits.push(`Exclusions: ${facts.exclusions.slice(0, 1).join('; ')}`);
                if (facts.acronymCollisions?.length) {
                    factBits.push(`Collision: ${facts.acronymCollisions.map(c => `${c.acronym} (${c.warning})`).join('; ')}`);
                }
                if (facts.entities?.length)
                    factBits.push(`Entities: ${facts.entities.slice(0, 4).join(', ')}`);
                if (Array.isArray(h?.pyqFactSignals) && h.pyqFactSignals.length > 0) {
                    factBits.push(`Sub-weights: ${h.pyqFactSignals.slice(0, 4).join(', ')}`);
                }
                lines.push(`- ${cite}${tierBadge}${h?.title || h?.url}${h?.publishedAt ? ` (${String(h.publishedAt).slice(0, 10)})` : ''}`);
                if (factBits.length) {
                    lines.push(`  ${factBits.join(' | ')}`);
                }
                if (Array.isArray(h?.pyqTrapCues) && h.pyqTrapCues.length > 0) {
                    lines.push(`  Trap: ${h.pyqTrapCues[0]}`);
                }
            }
        }
    }
    return lines.join('\n');
}
export function shouldAutoDeliverDailyCaDocument(userText = '') {
    const text = String(userText || '').trim();
    if (!text || text.length > 220)
        return false;
    const intent = detectDailyCurrentAffairsIntent(text);
    if (!intent.isDaily)
        return false;
    if (/\b(?:quiz|mcq|mcqs|test\s+me|flashcards?|compare|explain\s+question|audio|podcast|write\s+code|debug|refactor|sql)\b/i.test(text)) {
        return false;
    }
    return true;
}
export function formatPyqCurrentAffairsDocument(plan, annotatedHits = [], coverage = null, costMeter = null) {
    const dateLabel = plan?.targetDateHuman || 'Today';
    const isoSlug = String(plan?.targetDateIso || 'daily').replace(/[^0-9-]/g, '') || 'daily';
    const title = `Daily Current Affairs — ${dateLabel} (PYQ-Weighted)`;
    const key = `daily-ca-${isoSlug}`;
    const items = Array.isArray(annotatedHits) ? annotatedHits : [];
    const bySection = new Map();
    for (const h of items) {
        const sec = String(h?.pyqSection || 'National Affairs');
        const list = bySection.get(sec) || [];
        list.push(h);
        bySection.set(sec, list);
    }
    const orderedSections = Array.from(bySection.entries())
        .map(([sec, secItems]) => {
        const sorted = [...secItems].sort((a, b) => {
            const wa = Number(a?.pyqEffectiveWeight ?? a?.pyqWeight ?? 0);
            const wb = Number(b?.pyqEffectiveWeight ?? b?.pyqWeight ?? 0);
            if (wb !== wa)
                return wb - wa;
            return Number(b?.pyqPriorityScore || 0) - Number(a?.pyqPriorityScore || 0);
        });
        const totalWeight = sorted.reduce((sum, x) => sum + Number(x?.pyqEffectiveWeight ?? x?.pyqWeight ?? 0), 0);
        return { sec, items: sorted, totalWeight: Number(totalWeight.toFixed(2)) };
    })
        .sort((a, b) => b.totalWeight - a.totalWeight || b.items.length - a.items.length);
    const lines = [
        `# ${title}`,
        '',
        `> Ordered by **PYQ Compendium Weightage × Fact Sub-Weights** (2,935 historical questions across 18 chapters).`,
        '',
    ];
    if (coverage && coverage.totalHits > 0) {
        const tc = coverage.weightedIndex?.tierCounts;
        lines.push('## Digest Summary');
        lines.push('');
        lines.push(`- **Stories:** ${coverage.totalHits} (${coverage.atomicStoryPct}% atomic — ${coverage.sourceMix.official_primary} official, ${coverage.sourceMix.reputed_press} press, ${coverage.sourceMix.atomic_secondary} secondary)`);
        if (tc) {
            lines.push(`- **Weighted Score:** avg **${coverage.weightedIndex.avgWeight}** (total ${coverage.weightedIndex.totalWeightScore}) · T1=${tc.tier1_core}, T2=${tc.tier2_high}, T3=${tc.tier3_medium}, T4=${tc.tier4_low}`);
        }
        lines.push(`- **Exam Fact Density:** ${coverage.withNumbersPct}% with figures · ${coverage.withStaticAnchorsPct}% with static/statutory anchors`);
        if (coverage.missingHighYieldChapterIds.length > 0) {
            lines.push(`- **Uncovered High-Yield Chapters:** ${coverage.missingHighYieldChapterIds.map(c => c.toUpperCase()).join(', ')}`);
        }
        if (costMeter) {
            lines.push(`- **Search Cost Meter:** Exa ${costMeter.exaCalls || 0} calls ($${Number(costMeter.estimatedExaUsd || 0).toFixed(3)}) · Tavily ${costMeter.tavilyCalls || 0} calls (${costMeter.tavilyCredits || 0} credits) · RSS ${costMeter.rssCalls || 0} free calls`);
        }
        lines.push('');
        if (orderedSections.length > 0) {
            lines.push('| Section (PYQ Priority Order) | Stories | Total Effective Weight |');
            lines.push('| --- | ---: | ---: |');
            for (const s of orderedSections) {
                lines.push(`| ${s.sec} | ${s.items.length} | ${s.totalWeight.toFixed(2)} |`);
            }
            lines.push('');
        }
    }
    for (const s of orderedSections) {
        lines.push(`## ${s.sec} _(weight ${s.totalWeight.toFixed(2)})_`);
        lines.push('');
        for (const h of s.items) {
            const cite = h?.citeKey ? `[${h.citeKey}] ` : '';
            const tier = h?.pyqWeightTier ? formatPyqTierTag(h.pyqWeightTier) : 'T3';
            const wEff = Number(h?.pyqEffectiveWeight ?? h?.pyqWeight ?? 1).toFixed(2);
            const subStr = Number.isFinite(Number(h?.pyqFactSubWeight)) && Number(h.pyqFactSubWeight) !== 1
                ? ` ×${Number(h.pyqFactSubWeight).toFixed(2)}`
                : '';
            const safeTitle = String(h?.title || h?.url || 'Untitled').replace(/\]/g, '\\]');
            const link = h?.url ? `[${safeTitle}](${h.url})` : safeTitle;
            const pub = h?.publishedAt ? ` _(${String(h.publishedAt).slice(0, 10)})_` : '';
            lines.push(`### ${cite}[${tier} w=${wEff}${subStr}] ${link}${pub}`);
            if (h?.snippet) {
                lines.push(String(h.snippet).replace(/\s+/g, ' ').trim().slice(0, 360));
            }
            const facts = h?.pyqExamFacts || {};
            const bullets = [];
            if (facts.numbers?.length)
                bullets.push(`**Key Figures:** ${facts.numbers.slice(0, 5).join(', ')}`);
            if (facts.staticAnchors?.length)
                bullets.push(`**Static / Statutory:** ${facts.staticAnchors.slice(0, 3).join('; ')}`);
            if (facts.idDigits?.length)
                bullets.push(`**ID / Digit Count:** ${facts.idDigits.slice(0, 3).join(', ')}`);
            if (facts.revisionDeltas?.length)
                bullets.push(`**Revision / Phase Delta:** ${facts.revisionDeltas.slice(0, 3).join('; ')}`);
            if (facts.sdgLinks?.length)
                bullets.push(`**SDG / Sustainability Link:** ${facts.sdgLinks.slice(0, 3).join(', ')}`);
            if (facts.exclusions?.length)
                bullets.push(`**Exclusions / Exceptions:** ${facts.exclusions.slice(0, 2).join('; ')}`);
            if (facts.acronymCollisions?.length) {
                bullets.push(`**Acronym Collision Alert:** ${facts.acronymCollisions.map(c => `${c.acronym} — ${c.warning}`).join(' | ')}`);
            }
            if (facts.entities?.length)
                bullets.push(`**Entities:** ${facts.entities.slice(0, 6).join(', ')}`);
            if (Array.isArray(h?.pyqFactSignals) && h.pyqFactSignals.length > 0) {
                const tplSuffix = h?.pyqSubWeightTemplate ? ` _(${h.pyqSubWeightTemplate})_` : '';
                bullets.push(`**Fact Sub-Weights${tplSuffix}:** ${h.pyqFactSignals.join(', ')}`);
            }
            if (Array.isArray(h?.pyqTrapCues) && h.pyqTrapCues.length > 0) {
                bullets.push(`**Examiner Trap:** ${h.pyqTrapCues[0]}`);
            }
            if (bullets.length > 0) {
                for (const b of bullets)
                    lines.push(`- ${b}`);
            }
            lines.push('');
        }
    }
    const activeTemplates = [];
    for (const chId of ['ch02', 'ch01', 'ch04']) {
        const tpl = PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[chId];
        if (!tpl)
            continue;
        const isPresent = items.some(h => String(h?.pyqSubWeightTemplate || '') === tpl.templateId ||
            (Array.isArray(h?.pyqChapters) && h.pyqChapters.some((c) => new RegExp(`^${chId}:`, 'i').test(String(c)))) ||
            (chId === 'ch04' && String(h?.pyqSection || '') === 'National Affairs & Schemes'));
        if (isPresent)
            activeTemplates.push(tpl);
    }
    if (plan?.trapChecklist?.length || activeTemplates.length > 0) {
        lines.push('## Daily Revision Checklist');
        lines.push('');
        for (const trap of (plan?.trapChecklist || []).slice(0, 5)) {
            lines.push(`- [ ] ${trap}`);
        }
        for (const tpl of activeTemplates) {
            lines.push('');
            lines.push(`### ${tpl.checklistLabel}`);
            lines.push('');
            for (const field of tpl.checklistFields) {
                lines.push(`- [ ] ${field}`);
            }
        }
        lines.push('');
    }
    const markdown = lines.join('\n').trim();
    const introText = `Here is your **PYQ-weighted daily current affairs document** for **${dateLabel}** (${items.length} atomic stories, ordered from highest to lowest exam weightage).`;
    const wrappedArtifact = `${introText}\n\n<kb-artifact title="${title.replace(/"/g, '&quot;')}" key="${key}" type="markdown">\n${markdown}\n</kb-artifact>`;
    return { title, key, introText, markdown, wrappedArtifact };
}
//# sourceMappingURL=pyq-current-affairs.js.map