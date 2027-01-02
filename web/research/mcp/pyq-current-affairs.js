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
            'securities and exchange board', 'foreign portfolio', 'fpi', 'treasury bill', 'government securities', 'underwriting auction', 'settlement order', 'recovery certificate',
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
        recommendedFeeds: ['budget_releases', 'pib_rss', 'rbi_rss', 'wto_news_rss'],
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
        recommendedFeeds: ['pib_rss', 'un_news_rss'],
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
        recommendedFeeds: ['pib_rss', 'rbi_rss', 'un_news_rss'],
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
        recommendedFeeds: ['pib_rss', 'un_news_rss'],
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
        recommendedFeeds: ['pib_rss', 'un_news_rss', 'wto_news_rss'],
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
const DAILY_CA_INTENT_RE = /(?:\b(?:daily\s+(?:current\s+affairs|ca|ga|news|digest|briefing|update)|today(?:'s)?\s+(?:current\s+affairs|ca|ga|news|rbi|pib|updates?)|current\s+affairs|general\s+awareness|ga\s+(?:digest|updates?|news|briefing|notes|current\s+affairs)|weekly\s+(?:current\s+affairs|ca|ga)|monthly\s+(?:current\s+affairs|ca|ga)|banking\s+(?:ca|current\s+affairs)|pyq(?:s)?\b|previous\s+year\s+question(?:s)?|exam[- ]oriented\s+(?:news|ca|ga|updates?)|high[- ]yield\s+(?:ca|current\s+affairs|ga)|aaj\s+(?:ka|ki|ke)\s+(?:current\s+affairs|ca|ga|news|samachar|khabar|taaza|taza)|kal\s+(?:ka|ki|ke)\s+(?:current\s+affairs|ca|ga|news|samachar)|taza\s+khabar|taaza\s+khabar|hal\s+hi\s+mein|haali\s+mein|pichle\s+hafte\s+(?:ka|ki|ke)\s+(?:news|ca|ga|current\s+affairs|samachar)|is\s+hafte\s+(?:ka|ki|ke)\s+(?:news|ca|ga|current\s+affairs|samachar)|is\s+mahine\s+(?:ka|ki|ke)\s+(?:news|ca|ga|current\s+affairs|samachar)|samsamayiki|samanya\s+jagrukta|samachar)\b|(?:समसामयिकी|करेंट\s*अफेयर्स|सामान्य\s*जागरूकता|आज\s+क[ाीे]\s+(?:समाचार|खबर|न्यूज़|न्यूज|करेंट|सामान्य)|कल\s+क[ाीे]\s+(?:समाचार|खबर|करेंट)|दैनिक\s+(?:समाचार|समसामयिकी|करेंट)|ताज[ा़]\s*खबर|हाल\s+ही\s+में|पिछले\s+हफ्ते|इस\s+हफ्ते|इस\s+महीने|नवीनतम\s+(?:समाचार|खबर|करेंट)))/i;
const WEEKLY_CA_RE = /\b(?:weekly|past\s+week|last\s+7\s+days|this\s+week|pichle\s+hafte|is\s+hafte)\b|(?:पिछले\s+हफ्ते|इस\s+हफ्ते|साप्ताहिक)/i;
const TODAY_DAILY_CA_RE = /\b(?:daily|today(?:'s)?|yesterday|latest\s+news|this\s+morning|aaj\s+(?:ka|ki|ke)|kal\s+(?:ka|ki|ke)|taza\s+khabar|taaza\s+khabar|hal\s+hi\s+mein|haali\s+mein)\b|(?:आज|कल|ताज[ा़]\s*खबर|दैनिक|हाल\s+ही\s+में)/i;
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
const HEADLINE_PREAMBLE_RE = /^(?:please\s+)?(?:use\s+.*?:|(?:here\s+are\s+)?(?:the\s+|these\s+|my\s+|today(?:'s)?\s+)?(?:daily\s+)?(?:current\s+affairs\s+|exam\s+|news\s+)?(?:headlines?|topics?|items?|articles?|stories|points?|list)(?:\s+(?:below|for|from|to\s+(?:search|check|verify|retrieve|cover|analyze|summarise|summarize)))?[^:\n]{0,80}:|(?:retrieve|search|fetch|verify|check|cover|get|find|expand|give\s+me|prepare|build|make)\s+(?:exam[- ]relevant\s+)?(?:content|details|facts|notes|digest|briefing|current\s+affairs|news|info|information)?\s*(?:based\s+on|for|from|about|on)\s+(?:these|the\s+following|my)\s*(?:headlines?|topics?|items?|news|articles?)?\s*:?)\s*$/i;
const HEADLINE_INLINE_LEAD_RE = /^(?:(?:daily\s+current\s+affairs|current\s+affairs|general\s+awareness|exam[- ]relevant\s+(?:content|news|ca)|retrieve|search|fetch|verify|check|cover|get|find|give\s+me|prepare|build)\b[^:\n]{0,120}\b(?:headlines?|topics?|items?|following|below)\s*:?|(?:from|for|using|based\s+on)\s+(?:these|the\s+following|my)\s+(?:headlines?|topics?|items?|news|articles?)\s*:?)\s*/i;
function cleanSingleHeadline(raw = '') {
    return String(raw || '')
        .replace(/^\s*(?:\d{1,2}[.)\]:\-]\s+|[-*•–—▪▸]\s+|\[\s*[xX ]?\s*\]\s+)/, '')
        .replace(/^\*\*(.+?)\*\*$/, '$1')
        .replace(/\s+/g, ' ')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();
}
export function extractProvidedHeadlines(query = '', maxHeadlines = 12) {
    const raw = String(query || '').trim();
    if (!raw)
        return [];
    const cap = Math.max(1, Math.min(16, Number(maxHeadlines) || 12));
    // Case 1: Inline numbered list on one line (e.g. "1. RBI ... 2. SEBI ... 3. ISRO ...")
    const inlineNumberedSplit = raw
        .replace(HEADLINE_INLINE_LEAD_RE, '')
        .split(/(?:^|\s+)(?=\d{1,2}[.)]\s+[A-Z\u0900-\u097F])/);
    const inlineNumbered = inlineNumberedSplit
        .filter(seg => /^\d{1,2}[.)]\s+/.test(seg.trim()))
        .map(cleanSingleHeadline)
        .filter(h => h.length >= 12 && h.length <= 260 && !HEADLINE_PREAMBLE_RE.test(h));
    if (inlineNumbered.length >= 2) {
        return Array.from(new Set(inlineNumbered)).slice(0, cap);
    }
    // Case 2: Multi-line list (numbered, bulleted, or plain headline lines)
    const rawLines = raw.split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
    if (rawLines.length >= 2) {
        const lineCandidates = [];
        for (let i = 0; i < rawLines.length; i += 1) {
            let line = rawLines[i];
            if (i === 0 && HEADLINE_PREAMBLE_RE.test(line))
                continue;
            if (HEADLINE_PREAMBLE_RE.test(line))
                continue;
            const isMarked = /^\s*(?:\d{1,2}[.)\]:\-]\s+|[-*•–—▪▸]\s+|\[\s*[xX ]?\s*\]\s+)/.test(line);
            if (i === 0 && !isMarked && HEADLINE_INLINE_LEAD_RE.test(line)) {
                const stripped = line.replace(HEADLINE_INLINE_LEAD_RE, '').trim();
                if (stripped.length < 12)
                    continue;
                line = stripped;
            }
            const cleaned = cleanSingleHeadline(line);
            if (cleaned.length < 12 || cleaned.length > 260)
                continue;
            if (HEADLINE_PREAMBLE_RE.test(cleaned))
                continue;
            // Plain unmarked lines must look headline-like (at least 3 words)
            if (!isMarked && cleaned.split(/\s+/).length < 3)
                continue;
            lineCandidates.push(cleaned);
        }
        if (lineCandidates.length >= 2) {
            return Array.from(new Set(lineCandidates)).slice(0, cap);
        }
    }
    // Case 3: Semicolon-separated headline list ("RBI ...; SEBI ...; ISRO ...")
    const strippedLead = raw.replace(HEADLINE_INLINE_LEAD_RE, '').trim();
    if (strippedLead.includes(';')) {
        const semiParts = strippedLead
            .split(/\s*;\s*/)
            .map(cleanSingleHeadline)
            .filter(h => h.length >= 16 && h.length <= 260 && h.split(/\s+/).length >= 4 && !HEADLINE_PREAMBLE_RE.test(h));
        if (semiParts.length >= 2) {
            return Array.from(new Set(semiParts)).slice(0, cap);
        }
    }
    // Case 4: Single explicit headline after a preamble ("retrieve from this headline: RBI ...")
    if (rawLines.length === 1 && /\bheadlines?\s*:/i.test(raw)) {
        const afterColon = cleanSingleHeadline(raw.split(/headlines?\s*:/i).slice(1).join(':'));
        if (afterColon.length >= 14 && afterColon.length <= 260 && afterColon.split(/\s+/).length >= 3) {
            return [afterColon];
        }
    }
    return [];
}
function normalizeHeadlinePhrases(text = '') {
    return String(text || '')
        .toLowerCase()
        .replace(/['’]s\b/g, '')
        .replace(/\breserve\s+bank\s+of\s+india\b/g, ' rbi ')
        .replace(/\bsecurities\s+and\s+exchange\s+board\s+of\s+india\b/g, ' sebi ')
        .replace(/\bpriority\s+sector\s+lending\b/g, ' psl ')
        .replace(/\basset\s+management\s+compan(?:y|ies)\b/g, ' amc ')
        .replace(/\bforeign\s+portfolio\s+investors?\b/g, ' fpi ')
        .replace(/\bglobal\s+innovation\s+index\b/g, ' gii innovation index ')
        .replace(/\bworld\s+intellectual\s+property\s+organi[sz]ation\b/g, ' wipo ')
        .replace(/\bunited\s+nations\b/g, ' un ')
        .replace(/[^a-z0-9\s]/g, ' ');
}
function stemHeadlineToken(t = '') {
    if (t.length >= 6 && t.endsWith('es') && !t.endsWith('sses'))
        return t.slice(0, -2);
    if (t.length >= 5 && t.endsWith('s') && !t.endsWith('ss'))
        return t.slice(0, -1);
    if (t.length >= 6 && t.endsWith('ing'))
        return t.slice(0, -3);
    if (t.length >= 5 && t.endsWith('ed'))
        return t.slice(0, -2);
    return t;
}
function tokenizeHeadlineForMatch(text = '') {
    const stop = new Set([
        'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'amid', 'under',
        'india', 'indian', 'news', 'today', 'daily', 'current', 'affairs', 'update', 'updates', 'latest',
        'will', 'has', 'have', 'had', 'its', 'are', 'was', 'were', 'been', 'being', 'about', 'worth',
        'new', 'says', 'said', 'gets', 'sets', 'marks', 'keeps', 'first', 'more', 'most', 'than', 'also',
        'crore', 'lakh', 'million', 'billion', 'percent', 'year', 'years', '2024', '2025', '2026', '2027',
        'based', 'using', 'headline', 'headlines', 'retrieve', 'search', 'check', 'verify', 'meeting',
        'across', 'top', 'release', 'releases', 'released', 'revise', 'revises', 'revised',
        'amend', 'amends', 'amended', 'approve', 'approves', 'approved', 'deploy', 'deploys', 'deployed',
        'raise', 'raises', 'raising', 'state', 'states', 'economy', 'economies', 'framework', 'norm', 'norms',
        'direction', 'directions', 'master', 'ranking', 'rank', 'ranked', 'innovative',
    ]);
    return Array.from(new Set(normalizeHeadlinePhrases(text)
        .split(/\s+/)
        .map(t => stemHeadlineToken(t))
        .filter(t => t.length >= 2 && !stop.has(t))));
}
function computeHeadlineHitOverlap(headline = '', hit = {}) {
    const hToks = tokenizeHeadlineForMatch(headline);
    if (!hToks.length)
        return 0;
    const hay = normalizeHeadlinePhrases(`${hit?.title || ''} ${hit?.snippet || ''} ${hit?.quoteSpan || ''}`);
    const titleLow = normalizeHeadlinePhrases(String(hit?.title || ''));
    const hayWords = hay.split(/\s+/).map(stemHeadlineToken);
    const titleWords = titleLow.split(/\s+/).map(stemHeadlineToken);
    const haySet = new Set(hayWords);
    const titleSet = new Set(titleWords);
    let matched = 0;
    let titleMatched = 0;
    for (const tok of hToks) {
        const inHay = haySet.has(tok) || (tok.length >= 4 && hay.includes(tok));
        if (inHay) {
            matched += 1;
            if (titleSet.has(tok) || (tok.length >= 4 && titleLow.includes(tok))) {
                titleMatched += 1;
            }
        }
    }
    const coverage = matched / hToks.length;
    const titleBonus = titleMatched / hToks.length;
    if (matched < 2 && !(hToks.length === 1 && matched === 1))
        return 0;
    return Number((coverage * 0.75 + titleBonus * 0.25).toFixed(3));
}
export function matchHitsToProvidedHeadlines(headlines = [], hits = []) {
    const list = Array.isArray(headlines) ? headlines.filter(Boolean) : [];
    if (!list.length)
        return [];
    const pool = Array.isArray(hits) ? hits : [];
    const results = list.map((headline, idx) => {
        const chMatches = matchPyqCompendiumChapters(headline, 1).filter(m => m.matchedTerms.length > 0);
        const chId = chMatches[0]?.chapter.id || 'general';
        const chTitle = chMatches[0]?.chapter.title || 'General Current Affairs';
        const wEntry = getPyqChapterWeightEntry(chId, headline);
        let bestHit = null;
        let bestScore = 0;
        for (const h of pool) {
            const ov = computeHeadlineHitOverlap(headline, h);
            if (ov < 0.34)
                continue;
            const eff = Number(h?.pyqEffectiveWeight ?? h?.pyqWeight ?? wEntry.weight);
            const rankScore = ov + Math.min(0.25, eff * 0.06);
            if (rankScore > bestScore) {
                bestScore = rankScore;
                bestHit = h;
            }
        }
        const overlapScore = bestHit ? computeHeadlineHitOverlap(headline, bestHit) : 0;
        const facts = bestHit?.pyqExamFacts || {};
        return {
            index: idx + 1,
            headline,
            chapterId: chId,
            chapterTitle: chTitle,
            weight: wEntry.weight,
            tier: wEntry.tier,
            matched: Boolean(bestHit),
            overlapScore,
            ...(bestHit?.citeKey ? { citeKey: String(bestHit.citeKey) } : {}),
            ...(bestHit?.title ? { title: String(bestHit.title) } : {}),
            ...(bestHit?.url ? { url: String(bestHit.url) } : {}),
            ...(bestHit && Number.isFinite(Number(bestHit.pyqFactSubWeight)) ? { pyqFactSubWeight: Number(bestHit.pyqFactSubWeight) } : {}),
            ...(bestHit && Number.isFinite(Number(bestHit.pyqEffectiveWeight)) ? { pyqEffectiveWeight: Number(bestHit.pyqEffectiveWeight) } : {}),
            ...(Array.isArray(bestHit?.pyqFactSignals) && bestHit.pyqFactSignals.length
                ? { pyqFactSignals: bestHit.pyqFactSignals.map(String) }
                : {}),
            ...(Array.isArray(facts.numbers) && facts.numbers.length ? { examFigures: facts.numbers.slice(0, 4) } : {}),
        };
    });
    results.sort((a, b) => Number(b.pyqEffectiveWeight ?? b.weight) - Number(a.pyqEffectiveWeight ?? a.weight) ||
        a.index - b.index);
    return results;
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
            // Prevent UN/policy briefings that merely quote a "Secretary-General" / "Governor" from polluting Appointments (ch05)
            if (ch.id === 'ch05' &&
                !/\b(?:appoint(?:ed|s|ment|ing)?|resign(?:ed|s|ation)?|elect(?:ed|ion|s)?|re-?elect(?:ed|ion)?|nam(?:ed|es)|sworn|took\s+charge|takes\s+charge|assumed\s+office|step(?:ped|s)?\s+down|successor|replaces|replaced|outgoing|incoming|tenure|term\s+extended)\b/i.test(qLow)) {
                continue;
            }
            // Single source of truth: reuse PYQ chapter weight prior instead of a separate log1p(questionCount) scale
            const weightPrior = 0.6 + getPyqChapterWeightEntry(ch.id).weight * 0.45;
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
    // Broad current affairs digest fallback: return top high-yield PYQ chapters by unified weight
    return [...PYQ_COMPENDIUM_CHAPTERS]
        .sort((a, b) => getPyqChapterWeightEntry(b.id).weight - getPyqChapterWeightEntry(a.id).weight || b.questionCount - a.questionCount)
        .slice(0, cap)
        .map(chapter => ({
        chapter,
        score: Number((0.6 + getPyqChapterWeightEntry(chapter.id).weight * 0.45).toFixed(3)),
        matchedTerms: [],
    }));
}
export function buildPyqCurrentAffairsPlan(query = '', opts = {}) {
    const q = String(query || '').trim();
    const providedHeadlines = extractProvidedHeadlines(q, 12);
    const hasProvidedHeadlines = providedHeadlines.length > 0;
    const intent = detectDailyCurrentAffairsIntent(q, {
        pyqFocus: opts.pyqFocus,
        dailyCurrentAffairs: opts.dailyCurrentAffairs,
    });
    const explicitRecency = Number(opts.recencyDays) || 0;
    const todayLabel = String(opts.nowIsoDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const dateInfo = extractPyqTargetDateInfo(q, todayLabel);
    // Build per-headline chapter/weight/sub-weight plans without mashing or truncating headlines
    const headlineItems = providedHeadlines.map((headline, idx) => {
        const chMatches = matchPyqCompendiumChapters(headline, 1).filter(m => m.matchedTerms.length > 0);
        const ch = chMatches[0]?.chapter || null;
        const chId = ch?.id || 'general';
        const wEntry = getPyqChapterWeightEntry(chId, headline);
        const tpl = PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[chId];
        const cleanSubQ = headline
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 180);
        return {
            index: idx + 1,
            headline,
            chapterId: chId,
            chapterTitle: ch?.title || 'General Current Affairs',
            weight: wEntry.weight,
            tier: wEntry.tier,
            ...(tpl ? { templateId: tpl.templateId } : {}),
            preferredDomains: ch ? [...ch.preferredDomains] : [],
            recommendedFeeds: ch ? [...ch.recommendedFeeds] : [],
            subQuery: cleanSubQ,
        };
    });
    // Sort headline items by exam priority (chapter weight DESC, preserving user order on ties)
    const prioritizedHeadlineItems = [...headlineItems].sort((a, b) => b.weight - a.weight || a.index - b.index);
    // Collect matched chapters across ALL provided headlines (never capped to just 1 headline's chapter)
    let matchedChapters;
    if (hasProvidedHeadlines) {
        const byChapter = new Map();
        for (const hl of providedHeadlines) {
            for (const m of matchPyqCompendiumChapters(hl, 2)) {
                if (!m.matchedTerms.length)
                    continue;
                const prev = byChapter.get(m.chapter.id);
                if (!prev) {
                    byChapter.set(m.chapter.id, { ...m, matchedTerms: [...m.matchedTerms] });
                }
                else {
                    prev.score = Number(Math.max(prev.score, m.score).toFixed(3));
                    prev.matchedTerms = Array.from(new Set([...prev.matchedTerms, ...m.matchedTerms])).slice(0, 6);
                }
            }
        }
        matchedChapters = Array.from(byChapter.values()).sort((a, b) => getPyqChapterWeightEntry(b.chapter.id).weight - getPyqChapterWeightEntry(a.chapter.id).weight ||
            b.score - a.score);
        if (!matchedChapters.length) {
            matchedChapters = matchPyqCompendiumChapters(q, 4);
        }
    }
    else {
        matchedChapters = matchPyqCompendiumChapters(q, intent.isDaily ? 4 : 3);
    }
    const hasExplicitChapterMatch = matchedChapters.some(m => m.matchedTerms.length > 0);
    const isPyqGrounded = intent.isDaily || intent.isPyqExplicit || hasExplicitChapterMatch || hasProvidedHeadlines;
    const recommendedRecencyDays = explicitRecency > 0
        ? explicitRecency
        : intent.isDaily
            ? intent.recencyHintDays || 2
            : hasProvidedHeadlines
                ? 30
                : 0;
    const recommendedScope = opts.requestedScope === 'local' || opts.requestedScope === 'web'
        ? opts.requestedScope
        : opts.enableKbHybrid !== false && isPyqGrounded
            ? 'hybrid'
            : 'web';
    const preferredDomains = Array.from(new Set([
        ...(Array.isArray(opts.domains) ? opts.domains : []),
        ...matchedChapters.flatMap(m => m.chapter.preferredDomains),
    ])).slice(0, 10);
    const recommendedFeeds = Array.from(new Set(matchedChapters.flatMap(m => m.chapter.recommendedFeeds)));
    const trapChecklist = Array.from(new Set(matchedChapters.flatMap(m => m.chapter.examinerTraps))).slice(0, 6);
    const patternFiles = matchedChapters.slice(0, 6).map(m => `distilled/kb/${m.chapter.patternFile}`);
    const expandedSubQueries = [];
    if (hasProvidedHeadlines) {
        // One clean, untruncated query per headline, ordered by PYQ chapter weight DESC
        for (const item of prioritizedHeadlineItems) {
            if (item.subQuery)
                expandedSubQueries.push(item.subQuery);
        }
    }
    else if (intent.isDaily) {
        // Strip meta-words to build crisp authoritative queries for the top matched PYQ chapters
        const focusStrip = q
            .replace(/\b(?:daily|today(?:'s)?|yesterday|weekly|monthly|pyq(?:s)?|previous\s+year\s+questions?|compendium|based\s+on|using|retrieve|search|fetch|get|latest|comprehensive|current\s+affairs|general\s+awareness|ga\s+(?:digest|updates?|news|briefing|notes)|aaj\s+(?:ka|ki|ke)|kal\s+(?:ka|ki|ke)|pichle\s+hafte\s+(?:ka|ki|ke)|is\s+hafte\s+(?:ka|ki|ke)|is\s+mahine\s+(?:ka|ki|ke)|taza\s+khabar|taaza\s+khabar|hal\s+hi\s+mein|haali\s+mein|samachar|samsamayiki|samanya\s+jagrukta)\b/gi, ' ')
            .replace(/(?:समसामयिकी|करेंट\s*अफेयर्स|सामान्य\s*जागरूकता|आज\s+क[ाीे]|कल\s+क[ाीे]|दैनिक|ताज[ा़]\s*खबर|समाचार|खबर|हाल\s+ही\s+में|पिछले\s+हफ्ते|इस\s+हफ्ते|इस\s+महीने|नवीनतम)/g, ' ')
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
        expandedSubQueries: Array.from(new Set(expandedSubQueries.filter(Boolean))).slice(0, hasProvidedHeadlines ? 12 : intent.isDaily ? 4 : 3),
        preferredDomains,
        recommendedFeeds,
        trapChecklist,
        patternFiles,
        targetDateIso: dateInfo.isoDate,
        targetDateHuman: dateInfo.humanDate,
        ...(hasProvidedHeadlines ? { providedHeadlines, headlineItems: prioritizedHeadlineItems } : {}),
        reason: hasProvidedHeadlines
            ? `pyq_headlines:${matchedChapters.map(m => m.chapter.id).join(',') || 'general'}`
            : intent.isDaily
                ? hasExplicitChapterMatch
                    ? `daily_ca_pyq_focused:${matchedChapters.map(m => m.chapter.id).join(',')}`
                    : 'daily_ca_pyq_high_yield_digest'
                : hasExplicitChapterMatch
                    ? `pyq_chapter_matched:${matchedChapters[0].chapter.id}`
                    : 'general_query',
    };
}
function detectHitPyqArchetypes(text = '') {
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
const PYQ_CH03_CORE_RULE_RE = /\b(?:Union\s+Budget|Economic\s+Survey|GST\s+Council|GDP|GVA|CPI|WPI|IIP|ICI|core\s+sector|fiscal\s+deficit|revenue\s+deficit|primary\s+deficit|MSP|FRP|RoDTEP|PLI|UIDF|Urban\s+Challenge\s+Fund|disinvestment|FDI|BEE|Navratna|Base\s+Year|supplementary\s+demands)\b/i;
const PYQ_CH05_CORE_RULE_RE = /\b(?:CJI|Chief\s+Justice|CEC|Election\s+Commissioner|Governor|CMD|MD\s*&\s*CEO|Chairperson|Secretary[- ]?General|Attorney\s+General|Solicitor\s+General|CAG|SEBI|RBI|NABARD|LIC|BSNL|UNGA|UNSC|World\s+Bank|IMF|ACC|Appointments\s+Committee|Minister\s+of\s+State|High\s+Commissioner|(?:Indian\s+)?Ambassador\s+(?:to|of))\b/i;
const PYQ_CH06_CORE_RULE_RE = /\b(?:Nobel|Abel\s+Prize|Fields\s+Medal|Turing|Ramon\s+Magsaysay|Booker|Pulitzer|Bharat\s+Ratna|Padma|Rashtriya\s+Vigyan\s+Puraskar|Vigyan\s+Ratna|Kirti\s+Chakra|Ashok\s+Chakra|Shaurya\s+Chakra|Jnanpith|Sahitya\s+Akademi|Vyas\s+Samman|Saraswati\s+Samman|Dadasaheb\s+Phalke|Swarna\s+Kamal|IFFI|Cannes|Skytrax|Swachh\s+Survekshan)\b/i;
const PYQ_CH07_CORE_RULE_RE = /\b(?:G20|G7|BRICS|SCO|COP\d+|BIMSTEC|ASEAN|QUAD|SAARC|WEF|Davos|UNGA|UNCCD|ISA|CDRI|Biofuels\s+Alliance|FinTech\s+Fest|Raisina|Aero\s+India|Ministerial|Troika|Summit|Declaration)\b/i;
const PYQ_CH08_CORE_RULE_RE = /\b(?:WIPO|UNDP|WEF|IMF|World\s+Bank|NITI\s+Aayog|NABARD|FAO|RBI\s+FSR|Financial\s+Stability\s+Report|HDI|GII|Global\s+Innovation|Gender\s+Gap|Logistics\s+Performance|B-Ready|Swachh\s+Survekshan|Swachh\s+Vayu|NIRF|SDG\s+India|LFPR|NFHS|S&P|Moody|Fitch)\b/i;
const PYQ_CH09_CORE_RULE_RE = /\b(?:World\s+Bank|ADB|AIIB|NDB|IFC|IREDA|REC|SIDBI|NaBFID|EXIM|SMILE|CEPA|ECTA|EFTA|KABIL|NIPL|NPCI|TASL|SBIFML|ISRO|GRSE|BHASHINI|VISTAAR|CCI|stake|acquisition|syndicated)\b/i;
const PYQ_CH10_CORE_RULE_RE = /\b(?:ISRO|DRDO|DLRL|BEL|GRSE|MDL|CSL|HAL|TASL|NASA|CNES|IN-SPACe|NSIL|PSLV|SSLV|LVM3|Gaganyaan|Chandrayaan|Aditya|Kuaizhou|BeiDou|INS\s+[A-Z]|Pralay|Pinaka|BrahMos|Agni|Matsya\s+6000|NavIC|BHASHINI|AADIVANI|BHISHM|Kavach|electronic\s+warfare)\b/i;
const PYQ_CH11_CORE_RULE_RE = /\b(?:Olympics|Paralympics|Asian\s+Games|Commonwealth\s+Games|LA\s+2028|Brisbane\s+2032|Ahmedabad\s+2030|FIFA|ICC|FIDE|Grand\s+Slam|Archery|Shooting|Athletics|Badminton|Hockey|Irani|Santosh|Subroto|Khel\s+Ratna|Laureus|medal\s+table)\b/i;
const PYQ_CH14_CORE_RULE_RE = /\b(?:UNSC|UNGA|UNHRC|UN-Habitat|UNEP|UNFCCC|UNESCO|UNICEF|WHO|WTO|WIPO|ILO|FAO|IMF|World\s+Bank|IBRD|IDA|MIGA|IFC|ICSID|BIS|FATF|OECD|IAEA|INTERPOL|WADA|IOC|WEF|NDB|ADB|AIIB|BRICS|SCO|ASEAN|EAEU|BIMSTEC|IORA|G7|QUAD|NATO|ISA|FSAP|SDR)\b/i;
const PYQ_CH15_CORE_RULE_RE = /\b(?:Article\s+\d+|Schedule|Constitution|Amendment|Bill|Act,\s*(?:19|20)\d{2}|Section\s+\d+|President\s+appoints|Solicitor\s+General|Attorney\s+General|Lok\s+Sabha|Rajya\s+Sabha|Supreme\s+Court|RTI|e-EPIC|EVM|Law\s+Commission|FCRA)\b/i;
const PYQ_CH16_CORE_RULE_RE = /\b(?:Ramsar|Wetland|Sundarban|Vembanad|Blue\s+Flag|National\s+Park|Tiger\s+Reserve|Wildlife\s+Sanctuary|Biosphere\s+Reserve|Marine\s+Protected|Section\s+38V|Omkareshwar|Paradip|Chabahar|NW-1|ULPIN|Bhu-Aadhaar|GLOF|UNCLOS|Hormuz|ILP|Deccan\s+Traps)\b/i;
const PYQ_CH17_CORE_RULE_RE = /\b(?:UNESCO|World\s+Heritage|Creative\s+Cit|Memory\s+of\s+the\s+World|WHIS|GI\s+tag|Geographical\s+Indication|Nagara|Dravida|Vesara|Dhamek|Shabdalok|Gyaan\s+Bharatam|Hemis|Hornbill|Dhanu\s+Jatra|Medaram|Bidesia|Fugdi|Bagurumba|Santoor|Sarod|Sitar|IFFI|postage\s+stamp)\b/i;
const PYQ_CH18_CORE_RULE_RE = /\b(?:capital|currency|headquartered|AWBI|Ballabgarh|Oslo|Stockholm|Census\s+2011|AQI|IBCA|Postal\s+Circle|2nd[- ]largest|3rd[- ]largest|country\s+of\s+origin|KWD|BHD|OMR|GBP|Dirham)\b/i;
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
    ch03: {
        chapterId: 'ch03',
        templateId: 'ch03_economy_budget_156',
        title: 'Indian Economy & Union Budget (156-Q Examiner Template)',
        corpusCount: 156,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Economy & Union Budget Exam Check (ch03)',
        checklistFields: [
            'Budget & GST Precision: Track specific Fund/Scheme outlays (Urban Challenge Fund ₹1L cr, UIDF), 55th GST Council slab changes & windfall SAED',
            'Incremental Deltas & Rankings: Separate YoY deltas (+21.38 LMT, +32.5%, MSP hikes) from totals + Top-5 FDI/Export/Core-sector weights',
            'NOT-in-Top-5 & Policy Bodies: Check exclusions, RoDTEP/PLI/disinvestment deadlines & BEE/ICM/BUR-4/Navratna CPSE mappings',
        ],
        rules: [
            {
                id: 'econ_budget_outlay_or_corridor',
                label: 'Union Budget fund/outlay, corridor, disinvestment % or PLI cap (28%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Budget Outlays, Corridors & Disinvestment',
                test: hay => /\b(?:Union\s+Budget|Economic\s+Survey|Urban\s+Challenge\s+Fund|UIDF|SGB|VGF|supplementary\s+demands|high[- ]?speed\s+rail\s+corridor|disinvestment|strategic\s+sale|asset\s+monetisation|PLI\s+outlay)\b/i.test(hay),
            },
            {
                id: 'econ_gst_tax_or_customs',
                label: 'GST Council slab changes, windfall SAED or tax/customs revision (18%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: GST Slabs, Windfall Tax & Customs',
                test: hay => /\b(?:GST\s+Council|GST\s+slab|SAED|windfall\s+tax|customs\s+duty|basic\s+customs|tax\s+slab|standard\s+deduction|cess|STT|equalisation\s+levy|direct\s+tax)\b/i.test(hay),
            },
            {
                id: 'econ_incremental_delta_or_macro',
                label: 'Macro growth/deficit/core-sector (ICI/IIP/CPI/GDP) & base-year deltas (26%)',
                delta: 0.24,
                fieldHint: 'Archetype 3: Macro Indicators, Base Years & YoY Deltas',
                test: (hay, facts) => Boolean(facts.revisionDeltas?.length) ||
                    /\b(?:core\s+sector|core\s+industries|ICI|base\s+year|fiscal\s+deficit|revenue\s+deficit|primary\s+deficit|CAD|current\s+account\s+deficit|BoP|IIP|WPI|CPI|PMI|GVA|GDP\s+(?:growth|forecast|projection)|provisional\s+estimates|weightage|cumulative\s+growth|slows\s+to)\b/i.test(hay),
            },
            {
                id: 'econ_trade_fdi_or_target',
                label: 'Trade/FDI partner share, RoDTEP/FTP deadlines or NOT-in-Top-5 exclusions (15%)',
                delta: 0.2,
                fieldHint: 'Archetype 4: FDI/Trade Rankings & Deadline Targets',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:FDI\s+(?:inflow|source|equity)|RoDTEP|Foreign\s+Trade\s+Policy|FTP|merchandise\s+exports?|trade\s+deficit|top\s+trading\s+partner|not\s+(?:in|among)\s+the\s+top|FY2[5-9]|FY30)\b/i.test(hay),
            },
            {
                id: 'econ_agri_msp_carbon_or_cpse',
                label: 'MSP/FRP hikes, BEE/ICM carbon rules, Navratna CPSEs & econ acronyms (13%)',
                delta: 0.18,
                fieldHint: 'Archetype 5: MSP/FRP, Carbon Market, CPSEs & Acronyms',
                test: hay => /\b(?:MSP|Minimum\s+Support\s+Price|FRP|Fair\s+and\s+Remunerative|Swaminathan|BEE|Bureau\s+of\s+Energy\s+Efficiency|ICM|Indian\s+Carbon\s+Market|BUR-4|Navratna|Maharatna|Miniratna|CPSE|SEZ|NCAER|HAM|OPC|commodity\s+board|Coffee\s+Board|Spices\s+Board|Rubber\s+Board)\b/i.test(hay),
            },
            {
                id: 'econ_routine_commodity_chatter',
                label: 'Daily retail petrol/gold/sensex chatter without policy or macro anchor',
                delta: -0.22,
                fieldHint: 'Demoted: Routine daily market/commodity price chatter',
                test: hay => /\b(?:petrol\s+(?:and\s+)?diesel\s+prices?\s+today|gold\s+rate\s+today|silver\s+rate\s+today|sensex\s+points?|nifty\s+closes?\s+at|intraday\s+trading)\b/i.test(hay) && !PYQ_CH03_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch05: {
        chapterId: 'ch05',
        templateId: 'ch05_appointments_139',
        title: 'Appointments & Resignations (139-Q Examiner Template)',
        corpusCount: 139,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Appointments & Resignations Exam Check (ch05)',
        checklistFields: [
            'From → To & Predecessor Check: Capture prior post (former country head/Governor/MD) & exact predecessor succeeded',
            'Ordinal Rank, Tenure & First-Ever Tag: Verify CJI/CEC/Army Chief/PM ordinal #, term years & First Woman / Private-Sector tags',
            'Exact Office Title & Portfolio: Distinguish CMD vs Chairman vs MD & CEO vs Caretaker, ACC approvals & MoS/Ambassador postings',
        ],
        rules: [
            {
                id: 'appt_prior_role_or_predecessor',
                label: 'Prior designation ("From -> To") or explicit predecessor succeeded (25%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Prior Designation & Succession Mapping',
                test: hay => /\b(?:former\s+[A-Za-z0-9\s,&.-]{3,36}|ex-[A-Za-z0-9-]+|succeeded|succeeds|succeeding|replaces|replacing|took\s+over\s+from|vice\s+[A-Z]|additional\s+charge\s+since)\b/i.test(hay),
            },
            {
                id: 'appt_banking_regulatory_or_global_org',
                label: 'Banking/regulator (RBI/SEBI/NABARD/LIC/PSB) or UN/World Bank/IMF head (30%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: Financial Regulators, ACC & Global Orgs',
                test: hay => /\b(?:Appointments\s+Committee\s+of\s+the\s+Cabinet|ACC\s+approved|NABARD|SEBI|IRDAI|PFRDA|LIC|CCI|TRAI|SIDBI|EXIM|NHB|NaBFID|BSNL|ONGC|NTPC|SAIL|UNGA|UNSC|UN(?:\s+caretaker)?\s+Secretary[- ]General|United\s+Nations|World\s+Bank|IMF|WIPO|ILO|WTO|WHO|UNESCO)\b/i.test(hay),
            },
            {
                id: 'appt_ordinal_tenure_or_resolution',
                label: 'Ordinal rank (47th CJI, 9th UNSG), tenure duration or statutory resolution (18%)',
                delta: 0.22,
                fieldHint: 'Archetype 3: Ordinal Rank, Term Length & Statutory Basis',
                test: (hay, facts) => /\b(?:\d+(?:st|nd|rd|th)\s+(?:Chief\s+Justice|CJI|CEC|Army\s+Chief|PM|Prime\s+Minister|President|UN\s+Secretary[- ]General|UNSG)|(?:two-month|\d{1,2}-year)\s+(?:term|tenure)|tenure\s+of\s+\d+\s+(?:years?|months?)|Resolution\s+\d{3,5}|Article\s+\d{1,3}[A-Z]?)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /^(?:Resolution|Article)/i.test(a))),
            },
            {
                id: 'appt_first_ever_milestone',
                label: 'First Woman / First Private-Sector Executive / Youngest / Indian-origin (15%)',
                delta: 0.22,
                fieldHint: 'Archetype 4: First-Ever & Historic Milestones',
                test: (hay, facts) => Boolean(facts.staticAnchors?.some(a => /^Milestone:/i.test(a))) ||
                    /\b(?:first\s+(?:woman|female|private[- ]sector(?:\s+executive)?|industry\s+executive|indian|youngest)|youngest\s+ever|indian[- ]origin)\b/i.test(hay),
            },
            {
                id: 'appt_exact_office_or_portfolio',
                label: 'Exact title distinction (CMD vs MD & CEO vs Caretaker, MoS, Envoy) (12%)',
                delta: 0.14,
                fieldHint: 'Archetype 5: Exact Title, MoS Portfolio & Envoy',
                test: hay => /\b(?:Caretaker\s+(?:UN\s+)?Secretary[- ]General|CMD|Chairman\s+and\s+Managing\s+Director|MD\s*&\s*CEO|Managing\s+Director|Minister\s+of\s+State|High\s+Commissioner|Ambassador\s+to|Permanent\s+Representative|Chief\s+Economic\s+Adviser)\b/i.test(hay),
            },
            {
                id: 'appt_minor_corporate_promo',
                label: 'Routine private VP/marketing hire or commercial brand endorsement fluff',
                delta: -0.22,
                fieldHint: 'Demoted: Mid-level private hire without statutory/PSU/global anchor',
                test: hay => /\b(?:vice\s+president\s+of\s+marketing|regional\s+sales\s+head|rop(?:e|ed|es)\s+in\s+as\s+brand\s+ambassador|brand\s+ambassador|joins\s+as\s+vp)\b/i.test(hay) && !PYQ_CH05_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch06: {
        chapterId: 'ch06',
        templateId: 'ch06_awards_honours_134',
        title: 'Awards & Honours (134-Q Examiner Template)',
        corpusCount: 134,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Awards & Honours Exam Check (ch06)',
        checklistFields: [
            'Citation, Work & Original Language: Lock Nobel discovery rationale, winning book/film, translator & original language (Booker/Int’l Booker)',
            'National Awards & Rules: Verify Padma posthumous/foreign counts, Rashtriya Vigyan Puraskar tiers, Kirti/Ashok Chakra & Swarna Kamal directors',
            'Non-Nobel Equivalents & Institutional Honours: Track Abel, Fields Medal, Ramon Magsaysay, foreign state orders & PSU/Bank global awards',
        ],
        rules: [
            {
                id: 'award_nobel_or_global_equivalent',
                label: 'Nobel Prize, Abel, Fields Medal, Turing, Booker, Pulitzer or Magsaysay (26%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Nobel, Booker & Global Equivalents',
                test: hay => /\b(?:Nobel\s+(?:Prize|Laureate)|Abel\s+Prize|Fields\s+Medal|Turing\s+Award|Ramon\s+Magsaysay|International\s+Booker|Booker\s+Prize|Pulitzer\s+Prize|ICC\s+Hall\s+of\s+Fame|Templeton\s+Prize|Pritzker)\b/i.test(hay),
            },
            {
                id: 'award_national_civilian_science_gallantry',
                label: 'Bharat Ratna, Padma, Rashtriya Vigyan Puraskar or Gallantry Chakras (24%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: Padma, Vigyan Puraskar & Gallantry',
                test: hay => /\b(?:Bharat\s+Ratna|Padma\s+(?:Vibhushan|Bhushan|Shri)|Rashtriya\s+Vigyan\s+Puraskar|Vigyan\s+(?:Ratna|Shri|Yuva|Team)|Kirti\s+Chakra|Ashok\s+Chakra|Shaurya\s+Chakra|Jeevan\s+Raksha|Bal\s+Puraskar|posthumous)\b/i.test(hay),
            },
            {
                id: 'award_work_language_or_citation',
                label: 'Citation rationale, original language, translator or cash prize purse (20%)',
                delta: 0.22,
                fieldHint: 'Archetype 3: Work Honoured, Language & Purse',
                test: hay => /\b(?:translated\s+(?:by|from)|original\s+language|citation|for\s+discovering|for\s+research\s+on|£50,000|₹\s?\d+\s+lakh|Rs\.?\s?\d+\s+lakh|cash\s+prize|prize\s+money)\b/i.test(hay),
            },
            {
                id: 'award_cinema_or_literary_honour',
                label: 'Jnanpith, Sahitya Akademi, Vyas/Saraswati Samman or National Film/IFFI (16%)',
                delta: 0.18,
                fieldHint: 'Archetype 4: Literary Samman & Cinema Director/Venue',
                test: hay => /\b(?:Jnanpith|Sahitya\s+Akademi|Vyas\s+Samman|Saraswati\s+Samman|Dadasaheb\s+Phalke|Swarna\s+Kamal|Golden\s+Peacock|IFFI|Cannes|National\s+Film\s+Award|directed\s+by)\b/i.test(hay),
            },
            {
                id: 'award_banking_psu_or_state_order',
                label: 'Global Finance Bank, Skytrax, Swachh, PSU or foreign State Honour (14%)',
                delta: 0.16,
                fieldHint: 'Archetype 5: Corporate/Bank Awards & State Orders',
                test: hay => /\b(?:World['’]s\s+Best\s+Bank|Global\s+Finance|Skytrax|Swachh\s+Survekshan|Order\s+of\s+[A-Z][a-z]+|Legion\s+of\s+Honour|highest\s+civilian\s+honour|conferred\s+(?:the|with))\b/i.test(hay),
            },
            {
                id: 'award_minor_entertainment_gossip',
                label: 'Reality-TV, style gala or commercial sponsor award without national/literary depth',
                delta: -0.22,
                fieldHint: 'Demoted: Reality-show or lifestyle gala fluff',
                test: hay => /\b(?:bigg\s+boss|style\s+icon\s+award|most\s+stylish|red\s+carpet\s+glam|reality\s+show\s+winner)\b/i.test(hay) && !PYQ_CH06_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch07: {
        chapterId: 'ch07',
        templateId: 'ch07_summits_conferences_88',
        title: 'Summits, Conferences & Events (88-Q Examiner Template)',
        corpusCount: 88,
        minMultiplier: 0.55,
        maxMultiplier: 1.65,
        checklistLabel: 'Summits & Conferences Exam Check (ch07)',
        checklistFields: [
            'Host City + Country & Rotation: Pinpoint non-capital cities (Davos, Rio, Kazan, Rajgir) & Previous -> Current -> Next presidency',
            'Main vs Sub-Summit & Inaugural Tag: Distinguish Ministerial/CHG/Youth tracks from main Summit & flag 1st-edition/inaugural events',
            'Theme, India Alliances & Guests: Capture exact official theme, ISA/CDRI/Biofuels Alliance pacts, Chief Guests & Declarations',
        ],
        rules: [
            {
                id: 'summit_host_city_and_rotation',
                label: 'Exact host city/country, presidency handover or rotating multilateral bloc (35%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Host City & Past/Current/Next Rotation',
                test: (hay, facts) => /\b(?:G20|G7|BRICS|SCO|COP\s?\d+|COP\d+|BIMSTEC|ASEAN|QUAD|SAARC|WEF|Davos|Rio\s+de\s+Janeiro|Kazan|Baku|Belem|presidency|troika|next\s+host|host(?:ed)?\s+(?:in|by|at))\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /^Host:/i.test(a))),
            },
            {
                id: 'summit_inaugural_or_edition_number',
                label: 'Inaugural / 1st-edition summit or exact ordinal edition number (22%)',
                delta: 0.2,
                fieldHint: 'Archetype 2: Inaugural & Edition Precision',
                test: hay => /\b(?:inaugural|first[- ]ever|1st\s+edition|\d+(?:st|nd|rd|th)\s+(?:edition|summit|conference|session))\b/i.test(hay),
            },
            {
                id: 'summit_sub_track_or_ministerial',
                label: 'Sub-summit track (Ministerial, CHG, Informal, 2+2, FinTech, Raisina) (22%)',
                delta: 0.18,
                fieldHint: 'Archetype 3: Sub-Summit vs Main Summit Split',
                test: hay => /\b(?:Ministerial|Council\s+of\s+Heads\s+of\s+Government|CHG|2\+2\s+dialogue|Global\s+Fintech\s+Fest|Raisina\s+Dialogue|Aero\s+India|World\s+Food\s+India|Semicon\s+India|Cultural\s+Capital|Sherpa)\b/i.test(hay),
            },
            {
                id: 'summit_theme_declaration_or_alliance',
                label: 'Official summit theme, declaration, Chief Guest or India-led alliance (21%)',
                delta: 0.18,
                fieldHint: 'Archetype 4: Theme, Alliances & Declarations',
                test: (hay, facts) => Boolean(facts.staticAnchors?.some(a => /^Theme:/i.test(a))) ||
                    /\b(?:Chief\s+Guest|Declaration|Global\s+Biofuels\s+Alliance|ISA|International\s+Solar\s+Alliance|CDRI|UNCCD|jury\s+(?:head|chair))\b/i.test(hay),
            },
            {
                id: 'summit_commercial_expo_promo',
                label: 'Delegate-pass advertisement or commercial trade booth promo',
                delta: -0.22,
                fieldHint: 'Demoted: Commercial conference pass/ticket advertisement',
                test: hay => /\b(?:book\s+your\s+pass|early\s+bird\s+tickets?|sponsor\s+booth|register\s+today\s+for\s+expo)\b/i.test(hay) && !PYQ_CH07_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch08: {
        chapterId: 'ch08',
        templateId: 'ch08_reports_indices_166',
        title: 'Reports, Indices & Rankings (166-Q Examiner Template)',
        corpusCount: 166,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Reports, Indices & Rankings Exam Check (ch08)',
        checklistFields: [
            'Publisher Lock: Match index to issuer (GII=WIPO not WHO; HDI=UNDP; WEO=IMF; B-Ready/GEP=WB; Gender Gap=WEF; GFRA=FAO)',
            'India Rank, Top-3 & NOT-in-Top-5: Memorize exact India rank, top-3 leaders, BRICS peers & Performer/score bands',
            'Domestic Brackets & Methodology: Track Swachh/SDG/LEADS/NIRF brackets (>10L, >100 ULBs), base years & pillar/parameter counts',
        ],
        rules: [
            {
                id: 'report_publisher_locked',
                label: 'Authoritative index/report paired with exact publisher (WIPO/IMF/WEF/WB/UNDP/RBI) (28%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Issuer-to-Index Lock',
                test: hay => /\b(?:WIPO|UNDP|WEF|World\s+Economic\s+Forum|IMF|World\s+Bank|NITI\s+Aayog|NABARD|FAO|Financial\s+Stability\s+Report|World\s+Economic\s+Outlook|GFSR|Global\s+Innovation\s+Index|HDI|Gender\s+Gap|B-Ready|LPI|Global\s+Risks|GFRA|NAFIS|Trend\s+&\s+Progress)\b/i.test(hay),
            },
            {
                id: 'report_india_rank_or_top_list',
                label: 'India exact rank, Top-3/Top-5 leaders, bottom rank or NOT-in-Top-5 (30%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: India Rank & Top/Exclusion Check',
                test: (hay, facts) => /\b(?:India\s+(?:rank(?:ed|s)?|stands\s+at|placed\s+at|slips?\s+to|jumps?\s+to)|#?\d{1,3}(?:st|nd|rd|th)\s+rank|rank(?:ed)?\s+#?\d{1,3}|topped\s+by|first\s+place|BRICS\s+rank|not\s+(?:in|among)\s+the\s+top\s+5)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /^India Rank:/i.test(a))),
            },
            {
                id: 'report_parameters_brackets_or_rating',
                label: 'Pillar/parameter counts, population brackets (>10L), score bands or sovereign rating (22%)',
                delta: 0.22,
                fieldHint: 'Archetype 3: Methodology, Brackets & Sovereign Ratings',
                test: hay => /\b(?:\d+\s+(?:pillars?|parameters?|indicators?|dimensions?)|>\s*10\s+lakh|3[-–]10\s+lakh|>\s*100\s+ULBs|Performer\s+category|Front[- ]Runner|Aspirant|S&P|Moody|Fitch|sovereign\s+rating|NFHS|LFPR|unemployment\s+rate|Daksh|Fortunes?\s+500|TIME100|Hurun)\b/i.test(hay),
            },
            {
                id: 'report_domestic_national_index',
                label: 'Domestic NITI/Ministry index (Swachh Survekshan/Vayu, SDG, MPI, LEADS, NIRF) (20%)',
                delta: 0.16,
                fieldHint: 'Archetype 4: Domestic Rankings & National Surveys',
                test: hay => /\b(?:Swachh\s+Survekshan|Swachh\s+Vayu|SDG\s+India|Multidimensional\s+Poverty|MPI|LEADS|NIRF|Export\s+Preparedness|State\s+Startup|ASER|State\s+Energy)\b/i.test(hay),
            },
            {
                id: 'report_generic_pr_survey',
                label: 'Informal brand/lifestyle consumer poll without institutional publisher',
                delta: -0.22,
                fieldHint: 'Demoted: Informal consumer/PR poll without exam index body',
                test: hay => /\b(?:most\s+attractive\s+celebs?|travel\s+magazine\s+poll|sexiest|best\s+restaurants?\s+list)\b/i.test(hay) && !PYQ_CH08_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch09: {
        chapterId: 'ch09',
        templateId: 'ch09_mous_partnerships_135',
        title: 'MoUs, Partnerships & Acquisitions (135-Q Examiner Template)',
        corpusCount: 135,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'MoUs, Partnerships & Acquisitions Exam Check (ch09)',
        checklistFields: [
            'Lender Tier Split: World Bank (sovereign/SIDBI), ADB (SMILE/infra), IFC (private banks/HFCs like Axis/HDFC) — log USD/INR & tenure',
            'Stakes, RBI Caps & Subsidiaries: Verify 9.99% RBI stake cap, CCI approvals, NIPL (global UPI) vs NPCI, TASL & SBIFML',
            'FTAs, Minerals & Tech Portals: Separate UAE CEPA vs Australia ECTA, KABIL, ISRO-ESA, GRSE & IIT/Govt portals (BHASHINI/VISTAAR)',
        ],
        rules: [
            {
                id: 'mou_multilateral_or_psb_loan',
                label: 'PSB/DFI/Multilateral loan pairing (World Bank/ADB/IFC vs IREDA/REC/SIDBI/NaBFID) (30%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Multilateral & DFI Loan Pairings',
                test: hay => /\b(?:World\s+Bank|ADB|Asian\s+Development\s+Bank|AIIB|NDB|IFC|International\s+Finance\s+Corporation|EIB|KfW|JICA|MIGA|IREDA|REC|PFC|SIDBI|NaBFID|EXIM|SMILE|co-lending|line\s+of\s+credit|credit\s+line)\b/i.test(hay),
            },
            {
                id: 'mou_equity_stake_or_cci_merger',
                label: 'Equity stake acquisition, RBI 9.99% cap, CCI M&A or subsidiary split (25%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: Stakes, Subsidiaries & CCI/RBI Approvals',
                test: hay => /\b(?:9\.99%|acquired\s+\d+(?:\.\d+)?%|equity\s+stake|merger|amalgamation|joint\s+venture|JV|Competition\s+Commission\s+of\s+India|CCI\s+approv|NIPL|NPCI\s+International|SBIFML|TASL|wholly[- ]owned\s+subsidiary|sponsor\s+commitment)\b/i.test(hay),
            },
            {
                id: 'mou_deal_value_and_tenure',
                label: 'Explicit loan/JV corpus value (USD/Rs/JPY), tenure years or sub-program name (22%)',
                delta: 0.22,
                fieldHint: 'Archetype 3: Deal Value, Tenure & Sub-Program',
                test: hay => /(?:(?:\bUSD|\$|\bRs\.?|₹|\bJPY)\s?\d[\d,]*(?:\.\d+)?\s*(?:million|billion|trillion|crore|lakh|cr)?|\b\d{1,2}[- ]year\s+(?:framework|guarantee|loan|tenure|MoU)\b)/i.test(hay),
            },
            {
                id: 'mou_fta_minerals_or_gov_academia',
                label: 'FTA (CEPA/ECTA), critical minerals (KABIL), space/defence JV or IIT portal (23%)',
                delta: 0.18,
                fieldHint: 'Archetype 4: FTAs, KABIL, Defence/Space & IIT Portals',
                test: hay => /\b(?:CEPA|ECTA|EFTA|FTA|Free\s+Trade\s+Agreement|KABIL|critical\s+minerals|ISRO[-–]ESA|GRSE|BHASHINI|VISTAAR|GearShift|IIT\s+[A-Z][a-z]+|IISc)\b/i.test(hay),
            },
            {
                id: 'mou_retail_promo_tieup',
                label: 'Commercial loyalty/discount/sports sponsorship tie-up without policy or deal depth',
                delta: -0.22,
                fieldHint: 'Demoted: Commercial marketing/sponsorship tie-up',
                test: hay => /\b(?:official\s+beverage\s+partner|jersey\s+sponsor|loyalty\s+rewards\s+tie-up|festive\s+shopping\s+partner)\b/i.test(hay) && !PYQ_CH09_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch10: {
        chapterId: 'ch10',
        templateId: 'ch10_science_tech_defence_216',
        title: 'Science, Technology & Defence (216-Q Examiner Template)',
        corpusCount: 216,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Science, Tech & Defence Exam Check (ch10)',
        checklistFields: [
            'Space Regulator vs Launchers: Separate IN-SPACe (regulator) vs NSIL (commercial), launch vehicles (PSLV/SSLV/LVM3/Kuaizhou) & private firms',
            'Defence OEM vs Operator & Drills: Pair warship/EW/missile to builder (GRSE/MDL/CSL/BEL/DRDO/DLRL/TASL) & distinguish exercise host vs participant',
            'Sovereign AI, Ocean & Rail Milestones: Track Bhashini/AADIVANI, Matsya 6000, NavIC/FLOPS/ISO-27001 & 1st vs 100% railway/infra markers',
        ],
        rules: [
            {
                id: 'std_space_mission_or_vehicle',
                label: 'ISRO/global/private space launch, rocket variant, orbit or IN-SPACe/NSIL (28%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Space Missions, Launchers & Regulators',
                test: hay => /\b(?:ISRO|IN-SPACe|NSIL|Antrix|PSLV|GSLV|SSLV|LVM3|Kuaizhou|Falcon\s+9|Gaganyaan|Chandrayaan|Aditya-L1|TRISHNA|NISAR|CNES|Skyroot|Agnibaan|Pixxel|BeiDou|Third\s+Launch\s+Pad|Low\s+Earth\s+Orbit|LEO|launch\s+vehicle|carrier\s+rocket)\b/i.test(hay),
            },
            {
                id: 'std_defence_system_and_oem',
                label: 'Warship, submarine, EW/missile platform & builder OEM/DRDO lab (26%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: Defence Systems, Builders & DRDO Labs',
                test: hay => /\b(?:DRDO|DLRL|BEL|Bharat\s+Electronics|GRSE|Mazagon\s+Dock|MDL|Cochin\s+Shipyard|CSL|HAL|TASL|INS\s+[A-Z][a-z]+|Shakti\s+Electronic\s+Warfare|Pralay|Pinaka|BrahMos|Agni|Akash|C-295|indigenous(?:ly)?\s+designed|stealth\s+frigate|destroyer)\b/i.test(hay),
            },
            {
                id: 'std_bilateral_drill_or_rescue_op',
                label: 'Joint military exercise host vs participant or named rescue Operation (20%)',
                delta: 0.22,
                fieldHint: 'Archetype 3: Defence Drills & Relief Operations',
                test: hay => /\b(?:joint\s+(?:military|naval|air)\s+exercise|bilateral\s+exercise|multilateral\s+exercise|Zapad|Bright\s+Star|La\s+Perouse|Surya\s+Kiran|Yudh\s+Abhyas|Malabar|Varuna|Garuda|Shakti|Operation\s+[A-Z][a-z]+)\b/i.test(hay),
            },
            {
                id: 'std_ai_biotech_deep_ocean_or_acronym',
                label: 'Sovereign AI, deep-ocean, biotech, NavIC/FLOPS acronyms or 1st/100% rail infra (26%)',
                delta: 0.18,
                fieldHint: 'Archetype 4: Sovereign AI, Biotech, Ocean & Infra Firsts',
                test: hay => /\b(?:AADIVANI|BHASHINI|BharatGen|Matsya\s+6000|Samudrayaan|BHISHM|NavIC|LIDAR|FLOPS|CAPTCHA|ISO\s+27001|Kavach|Pamban\s+Bridge|Mig\s+La|supercomputer|quantum\s+computing|semiconductor|genomic|CAR-T|100%\s+electrified)\b/i.test(hay),
            },
            {
                id: 'std_consumer_gadget_review',
                label: 'Consumer phone/laptop/gaming gadget launch without strategic R&D or sovereign tech',
                delta: -0.25,
                fieldHint: 'Demoted: Consumer electronics/smartphone launch',
                test: hay => /\b(?:smartphone\s+launch|camera\s+megapixel|gaming\s+phone|smartwatch\s+priced\s+at|earbuds\s+launch)\b/i.test(hay) && !PYQ_CH10_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch11: {
        chapterId: 'ch11',
        templateId: 'ch11_sports_championships_159',
        title: 'Sports & Championships (159-Q Examiner Template)',
        corpusCount: 159,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Sports & Championships Exam Check (ch11)',
        checklistFields: [
            'Both Finalists, Weight Class & India Tally: Capture winner + runner-up ("defeated"), kg division & India Gold/Silver/Bronze + table rank',
            'Current Venue vs Future Cycle Hosts: Note venue city (Sharjah/Rajgir) & multi-year hosts (LA 2028, Ahmedabad 2030 CWG, Brisbane 2032)',
            'First-Ever, Exclusions & Trophies: Flag "First Indian/Woman", Olympic sport changes & Irani/Santosh/Subroto/Dhyan Chand/Laureus trophies',
        ],
        rules: [
            {
                id: 'sport_finalists_medal_tally_or_weight',
                label: 'Winner + runner-up, India medal tally/rank or exact kg weight division (34%)',
                delta: 0.25,
                fieldHint: 'Archetype 1: Finalists, Medal Split & Weight Class',
                test: hay => /\b(?:defeated|beat|runner[- ]up|runners[- ]up|tops?\s+(?:the\s+)?(?:overall\s+)?medal|medal\s+(?:table|tally|standings)|\d+\s+medals?|\d+\s+gold|\d{2,3}\s*kg\s+(?:category|class|division|weight)|10th\s+rank)\b/i.test(hay),
            },
            {
                id: 'sport_host_edition_or_future_cycle',
                label: 'Tournament host city, edition number or future Olympic/CWG cycle host (28%)',
                delta: 0.22,
                fieldHint: 'Archetype 2: Venue City, Edition & Future Hosts',
                test: (hay, facts) => /\b(?:Milano\s+Cortina|LA\s+2028|Los\s+Angeles\s+2028|Ahmedabad\s+2030|Brisbane\s+2032|Sharjah|Rajgir|held\s+(?:at|in)|hosted\s+(?:by|at|in)|\d+(?:st|nd|rd|th)\s+edition)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /^(?:Host:|\d+(?:st|nd|rd|th)\s+edition)/i.test(a))),
            },
            {
                id: 'sport_first_ever_or_exclusion',
                label: 'First Indian/Woman/for-the-first-time milestone or Games sport exclusion (20%)',
                delta: 0.2,
                fieldHint: 'Archetype 3: First-Ever Milestones & Sport Exclusions',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:for\s+the\s+first\s+time|first\s+(?:indian|woman|female|time)|youngest|excluded\s+from|dropped\s+from|included\s+in\s+(?:LA\s+)?2028)\b/i.test(hay),
            },
            {
                id: 'sport_olympic_para_chess_or_static_trophy',
                label: 'Para-sports, Archery/Shooting/Chess, named static trophies or state sponsors (18%)',
                delta: 0.16,
                fieldHint: 'Archetype 4: Olympic/Para Disciplines & Trophies',
                test: hay => /\b(?:Paralympic|Para[- ]Athletics|Archery|Shooting|FIDE|Grandmaster|Kho\s+Kho|Irani\s+Cup|Santosh\s+Trophy|Subroto\s+Cup|Sultan\s+of\s+Johor|Dhyan\s+Chand|Khel\s+Ratna|Laureus|Odisha\s+sponsored|800\s*gm)\b/i.test(hay),
            },
            {
                id: 'sport_routine_league_gossip',
                label: 'Routine franchise IPL auction rumour or bilateral match preview',
                delta: -0.22,
                fieldHint: 'Demoted: Routine franchise transfer rumour or fantasy preview',
                test: hay => /\b(?:dream11|fantasy\s+xi|probable\s+playing\s+11|ipl\s+rumour|ipl\s+trade\s+talk|warm-up\s+match\s+preview)\b/i.test(hay) && !PYQ_CH11_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch12: {
        chapterId: 'ch12',
        templateId: 'ch12_books_authors_obituaries_74',
        title: 'Books, Authors & Obituaries (74-Q Examiner Template)',
        corpusCount: 74,
        minMultiplier: 0.45,
        maxMultiplier: 1.75,
        checklistLabel: 'Books, Authors & High-Value Obituaries Check (ch12)',
        checklistFields: [
            'Booker / Int’l Booker Precision: Track winners, 6-book shortlist, translator name & original language',
            'RBI Governors, Economists & Repeat Authors: Prioritize books by RBI Governors/economists, Ruskin Bond, Sudha Murty & Anupam Kher',
            'Authored-By vs Released-By & Obituary Filter: Separate writer from book-launcher; keep obituaries ONLY for Padma/CJI/Economist/Space pioneers',
        ],
        rules: [
            {
                id: 'lit_booker_or_shortlist',
                label: 'Booker / International Booker winner, 6-book shortlist or translated work',
                delta: 0.35,
                fieldHint: 'Archetype 1: Booker Shortlists & Translators',
                test: hay => /\b(?:Booker\s+Prize|International\s+Booker|shortlist(?:ed)?|translated\s+(?:from|by)|original\s+language)\b/i.test(hay),
            },
            {
                id: 'lit_rbi_economist_or_major_memoir',
                label: 'Book by RBI Governor, economist, banker or major memoir/prolific author',
                delta: 0.3,
                fieldHint: 'Archetype 2: RBI/Economist & Major Author Works',
                test: hay => /\b(?:Rangarajan|Urjit\s+Patel|Raghuram\s+Rajan|Amartya\s+Sen|Duvvuri\s+Subbarao|Tamal\s+Bandyopadhyay|Ruskin\s+Bond|Sudha\s+Murty|Anupam\s+Kher|autobiography|memoir|biography|economic\s+history)\b/i.test(hay),
            },
            {
                id: 'lit_authored_vs_released',
                label: 'Clear author attribution vs released-by / unveiled-by distinction',
                delta: 0.15,
                fieldHint: 'Trap Check: Authored-By vs Released-By',
                test: hay => /\b(?:authored\s+by|written\s+by|co-authored\s+by|released\s+(?:the\s+)?book|penned\s+by)\b/i.test(hay),
            },
            {
                id: 'obit_high_value_pioneer_exception',
                label: 'High-value obituary exception (Padma/Nobel, CJI, Economist, ISRO or Corporate Founder)',
                delta: 0.25,
                fieldHint: 'Exception: Eminent Pioneer Obituary (3-Part Tag)',
                test: hay => PYQ_OBITUARY_ONLY_RE.test(hay) &&
                    /\b(?:Padma|Bharat\s+Ratna|Nobel|Chief\s+Justice|CJI|RBI\s+Governor|ISRO|Chief\s+Minister|Prime\s+Minister|President|founder\s+of|architect\s+of|economist|nuclear\s+scientist)\b/i.test(hay),
            },
            {
                id: 'obit_low_value_local_demotion',
                label: 'Ordinary obituary lacking national, constitutional, economic or scientific eminence',
                delta: -0.25,
                fieldHint: 'Demoted: Low-yield obituary without top national/institutional anchor',
                test: hay => PYQ_OBITUARY_ONLY_RE.test(hay) &&
                    !PYQ_BOOK_AUTHOR_RE.test(hay) &&
                    !/\b(?:Padma|Bharat\s+Ratna|Nobel|Chief\s+Justice|CJI|RBI\s+Governor|ISRO|economist|nuclear\s+scientist)\b/i.test(hay),
            },
        ],
    },
    ch13: {
        chapterId: 'ch13',
        templateId: 'ch13_important_days_themes_77',
        title: 'Important Days & Themes (77-Q Examiner Template)',
        corpusCount: 77,
        minMultiplier: 0.55,
        maxMultiplier: 1.65,
        checklistLabel: 'Important Days & Themes Exam Check (ch13)',
        checklistFields: [
            'Official Theme Verbatim: Capture UN/Ministry theme text (demote generic greeting dates with no theme or statutory basis)',
            'Origin Year, Anniversary & Act Link: Record 1st observance year, landmark anniversary (e.g. 40 yrs of CPA 1986) & UN International Year',
            'Date & Nat-vs-Int’l Collision Check: Separate Jan 12/Aug 12 Youth, Jul 1 Doctor/GST, Mar 22 Water/Bihar, Sep 5/Oct 5 Teacher',
        ],
        rules: [
            {
                id: 'day_official_theme',
                label: 'Official UN or Ministry theme statement present (40%)',
                delta: 0.28,
                fieldHint: 'Archetype 1: Verbatim Official Theme',
                test: (hay, facts) => Boolean(facts.staticAnchors?.some(a => /^Theme:/i.test(a))) ||
                    (/\btheme\s*[:\-–]/i.test(hay) &&
                        !/\b(?:apply\s+normal|grey\s+theme|dark\s+mode)\b/i.test(hay)),
            },
            {
                id: 'day_origin_edition_or_act',
                label: 'Origin year, 1st observance, milestone anniversary or enacting Act (32%)',
                delta: 0.24,
                fieldHint: 'Archetype 2: Origin Year, Edition & Statutory Act',
                test: (hay, facts) => /\b(?:first[- ]ever|first\s+observance|started\s+in\s+(?:19|20)\d{2}|\d{2,3}\s+years?\s+of|anniversary\s+of|International\s+Year\s+of|enacted\s+(?:in|on)|Presidential\s+assent)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /\bAct,\s*(?:19|20)\d{2}\b/.test(a))),
            },
            {
                id: 'day_personality_or_date_collision',
                label: 'Personality link, host/Chief Guest or National-vs-International date pair (28%)',
                delta: 0.18,
                fieldHint: 'Archetype 3: Personality Anchor & Date Collisions',
                test: hay => /\b(?:Bharatiya\s+Grahak\s+Diwas|Good\s+Governance\s+Day|Pravasi\s+Bharatiya|Engineers\s+Day|Visvesvaraya|Swami\s+Vivekananda|Sardar\s+Patel|Vajpayee|Dr\.?\s*B\.?C\.?\s*Roy|birth\s+anniversary|commemorates)\b/i.test(hay),
            },
            {
                id: 'day_generic_wishes_fluff',
                label: 'Generic social greeting blurb without official theme, origin year or Act',
                delta: -0.25,
                fieldHint: 'Demoted: Greeting-only blurb lacking theme or origin facts',
                test: (hay, facts) => /\b(?:wishes?\s+you|happy\s+[a-z\s]+day\s+quotes|status\s+and\s+images)\b/i.test(hay) &&
                    !facts.staticAnchors?.length,
            },
        ],
    },
    ch14: {
        chapterId: 'ch14',
        templateId: 'ch14_international_orgs_146',
        title: 'International Organisations & HQ (146-Q Examiner Template)',
        corpusCount: 146,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'International Organisations & HQ Exam Check (ch14)',
        checklistFields: [
            'Non-Geneva & Non-Capital HQs: Lock Lausanne (IOC), Basel (BIS), Bonn (UNFCCC), Songdo (GCF), Nairobi (UN-Habitat/UNEP), Lyon (INTERPOL)',
            'Membership Counts & NOT-in-Bloc Lists: Track BRICS 10th+, SCO 10, ASEAN 11, EAEU 5, BIMSTEC 7 & G7/QUAD/UNSC exclusions',
            'WB 5-Arm Split & UN Tenures: Distinguish IDA (interest-free) vs MIGA (political risk) vs IBRD vs IFC + UNHRC/UNSC terms & treaties',
        ],
        rules: [
            {
                id: 'intl_non_obvious_hq',
                label: 'HQ location recall — especially non-capital/Swiss split (Lausanne/Basel/Bonn/Songdo/Nairobi) (26%)',
                delta: 0.25,
                fieldHint: 'Archetype 1 (26%): Headquarters & Swiss/Climate Clusters',
                test: (hay, facts) => Boolean(facts.staticAnchors?.some(a => /^HQ:/i.test(a))) ||
                    /\b(?:Lausanne|Basel|Bonn|Songdo|Incheon|Nairobi|Lyon|Montreal|Cologny|Davos|Madrid|Shanghai|Gurugram|Gandhinagar|Geneva|Vienna|Paris|headquartered\s+(?:in|at))\b/i.test(hay),
            },
            {
                id: 'intl_bloc_expansion_or_exclusion',
                label: 'Bloc expansion, total headcount, FATF list or NOT-a-member exclusion (25%)',
                delta: 0.24,
                fieldHint: 'Archetype 2 (25%): Blocs, Counts & Exclusion Lists',
                test: (hay, facts) => Boolean(facts.exclusions?.length) ||
                    /\b(?:BRICS|SCO|ASEAN|EAEU|BIMSTEC|IORA|G7|QUAD|NATO|UNSC|FATF|grey\s+list|black\s+list|permanent\s+members?|non-permanent|accession|withdrew\s+from|not\s+a\s+member)\b/i.test(hay),
            },
            {
                id: 'intl_multilateral_bank_arm_or_loan',
                label: 'World Bank 5-arm differentiation (IDA/IBRD/MIGA/IFC), FSAP/SDR or project loan (19%)',
                delta: 0.22,
                fieldHint: 'Archetype 3 (19%): Multilateral Banks, Arms & Loans',
                test: hay => /\b(?:IDA|IBRD|MIGA|IFC|ICSID|FSAP|SDR|Special\s+Drawing\s+Rights|NDB|New\s+Development\s+Bank|concessional|interest[- ]free\s+loan|political\s+risk\s+guarantee)\b/i.test(hay),
            },
            {
                id: 'intl_treaty_threshold_or_tenure',
                label: 'Foundational treaty target (Paris 2C, Tax 15%, UNCLOS) or UN election tenure (30%)',
                delta: 0.2,
                fieldHint: 'Archetypes 4 & 5 (30%): Treaties, Thresholds & UN Tenures',
                test: hay => /\b(?:Paris\s+Agreement|below\s+2°?C|15%\s+global\s+minimum|UNCLOS|Chicago\s+Convention|Washington\s+Treaty|UNHRC|Statistical\s+Commission|Resolution\s+\d{3,5}|4-year\s+term|2-year\s+term)\b/i.test(hay),
            },
            {
                id: 'intl_diplomatic_courtesy_fluff',
                label: 'Routine diplomatic greeting with no HQ, member count, loan or treaty fact',
                delta: -0.22,
                fieldHint: 'Demoted: Routine diplomatic courtesy statement',
                test: hay => /\b(?:warm\s+greetings|condolence\s+message|courtesy\s+call|reaffirmed\s+warm\s+ties)\b/i.test(hay) && !PYQ_CH14_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch15: {
        chapterId: 'ch15',
        templateId: 'ch15_indian_polity_75',
        title: 'Indian Polity & Constitution (75-Q Examiner Template)',
        corpusCount: 75,
        minMultiplier: 0.55,
        maxMultiplier: 1.65,
        checklistLabel: 'Indian Polity & Constitution Exam Check (ch15)',
        checklistFields: [
            'Articles, Schedules & Statutory Sections: Anchor Articles (19/21/22/45/76/112), Schedules (4th/7th/10th) & Act Sections (RTI 12(3))',
            'Presidential vs Executive & Ministry Split: Separate AGI (President) vs Solicitor General (ACC); FCRA=MHA, OTT=I&B, DPIIT/NPC=Commerce',
            'Electoral Tech, UTs & Committees: Track e-EPIC 10 digits, EVM 2,000 votes, 3 Assembly UTs, 47 ST seats & Kovind/Law panels',
        ],
        rules: [
            {
                id: 'polity_article_schedule_or_section',
                label: 'Constitutional Article, Schedule, Amendment Bill/Act, Section or Constituent origin (26%)',
                delta: 0.25,
                fieldHint: 'Archetypes 4 & 5: Articles, Schedules, Acts & Sections',
                test: (hay, facts) => Boolean(facts.staticAnchors?.some(a => /^(?:Article|.*Schedule|.*Act,)/i.test(a))) ||
                    /\b(?:Article\s+\d{1,3}[A-Z]?|\d{1,2}(?:st|nd|rd|th)\s+Schedule|Section\s+\d+(?:\(\d+\))?|Amendment\s+Bill|Labour\s+Codes|Drafting\s+Committee|Prem\s+Behari)\b/i.test(hay),
            },
            {
                id: 'polity_presidential_vs_ministry_jurisdiction',
                label: 'Presidential vs ACC appointment trap, Ministry jurisdiction (FCRA/OTT/NPC) or RTI (35%)',
                delta: 0.22,
                fieldHint: 'Archetypes 2 & 3: Oaths, Ministry Mapping & RTI',
                test: hay => /\b(?:appointed\s+by\s+(?:the\s+)?President|Solicitor\s+General|Attorney\s+General|administered\s+oath|FCRA|Ministry\s+of\s+Home|OTT|I&B|DPIIT|Transgender\s+Council|Consolidated\s+Fund|Right\s+to\s+Information|RTI\s+Act|30-day)\b/i.test(hay),
            },
            {
                id: 'polity_electoral_parliament_or_panel',
                label: 'EVM/e-EPIC specs, UTs/RS/ST seats, SC verdict or Kovind/Law Commission (39%)',
                delta: 0.2,
                fieldHint: 'Archetypes 1, 6 & 7: Electoral Tech, Seats & Verdicts',
                test: hay => /\b(?:e-EPIC|EVM|2,000\s+votes|Legislative\s+Assembly|ST\s+seats|Rajya\s+Sabha|Lok\s+Sabha|One\s+Nation\s+One\s+Election|Kovind|Law\s+Commission|Constitution\s+Bench|Supreme\s+Court\s+verdict|Rohini)\b/i.test(hay),
            },
            {
                id: 'polity_partisan_rally_noise',
                label: 'Partisan political rally or speech war without constitutional or ECI rule',
                delta: -0.25,
                fieldHint: 'Demoted: Partisan political rally rhetoric',
                test: hay => /\b(?:election\s+rally|slams\s+opposition|trading\s+charges|party\s+manifesto\s+jibe)\b/i.test(hay) && !PYQ_CH15_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch16: {
        chapterId: 'ch16',
        templateId: 'ch16_geography_parks_ramsar_148',
        title: 'Geography, National Parks & Ramsar (148-Q Examiner Template)',
        corpusCount: 148,
        minMultiplier: 0.55,
        maxMultiplier: 1.75,
        checklistLabel: 'Geography, National Parks & Ramsar Check (ch16)',
        checklistFields: [
            'Ramsar & Wetland Rankings: Capture new site State/District, Sundarban (#1) vs Vembanad Kol (#2), Gujarat wetland area & Wetland Cities',
            'Protected Areas & Name-Alike Traps: Separate Udaipur Jheel (Bihar) vs Udaipur (Raj), Salim Ali Bird (Goa) vs NP (J&K), NE/Pench states',
            'Infra, Superlatives & Production: Track ports/floating solar/tunnels/14-digit ULPIN, 2nd/3rd ranks & Deccan/ILP state exclusions',
        ],
        rules: [
            {
                id: 'geo_ramsar_wetland_or_blue_flag',
                label: 'Ramsar designation, Wetland City Accreditation, top wetland ranks or Blue Flag (10%)',
                delta: 0.25,
                fieldHint: 'Archetype 5: Ramsar Sites, Area Ranks & Blue Flag',
                test: hay => /\b(?:Ramsar\s+(?:site|wetland|convention)|Wetland\s+City|Sundarban|Vembanad|Blue\s+Flag|mangrove|wetland\s+area|Udaipur\s+Jheel)\b/i.test(hay),
            },
            {
                id: 'geo_protected_area_or_fossil',
                label: 'National Park, Tiger Reserve, Marine PA, Sanctuary, Sec 38V or endemic fossil (31%)',
                delta: 0.22,
                fieldHint: 'Archetype 1: Protected Areas, Marine PAs & Species',
                test: hay => /\b(?:National\s+Park|Tiger\s+Reserve|Wildlife\s+Sanctuary|Biosphere\s+Reserve|Marine\s+Protected|Bird\s+Sanctuary|Dark\s+Sky\s+Reserve|Section\s+38V|Project\s+Cheetah|fossil\s+species|Deccan\s+Traps|endemic)\b/i.test(hay),
            },
            {
                id: 'geo_strategic_infra_or_energy',
                label: 'Ports, NW-1, Floating Solar, dams, tunnels, nuclear plants or ULPIN (24%)',
                delta: 0.2,
                fieldHint: 'Archetype 3: Strategic Energy, Ports, Dams & ULPIN',
                test: hay => /\b(?:Floating\s+Solar|Omkareshwar|Paradip|Chabahar|NW-1|National\s+Waterway|Atal\s+Tunnel|Bhu-Aadhaar|ULPIN|Kudankulam|Kaiga|Tapovan|Bhakra|hydro(?:power)?\s+project|airport\s+inaugurat)\b/i.test(hay),
            },
            {
                id: 'geo_rank_2nd_3rd_climate_or_exclusion',
                label: '2nd/3rd superlatives, top agri/mineral leaders, GLOF, UNCLOS 200 Nm or ILP (35%)',
                delta: 0.18,
                fieldHint: 'Archetypes 2 & 4: Superlatives, Production & Borders',
                test: hay => /\b(?:(?:2nd|second|3rd|third|5th)[- ](?:largest|highest|tallest)|top\s+producing|palm\s+oil|GLOF|UNCLOS|200\s+Nm|Strait\s+of\s+Hormuz|Inner\s+Line\s+Permit|ILP|El\s+Ni(?:ñ|n)o|La\s+Ni(?:ñ|n)a|Cyclone\s+[A-Z]|volcano)\b/i.test(hay),
            },
            {
                id: 'geo_routine_weather_bulletin',
                label: 'Routine local rainfall/temperature bulletin without cyclone or protected area',
                delta: -0.22,
                fieldHint: 'Demoted: Routine daily weather bulletin',
                test: hay => /\b(?:pleasant\s+weather|cloudy\s+skies\s+expected|minimum\s+temperature\s+settled\s+at|light\s+drizzle\s+in\s+city)\b/i.test(hay) && !PYQ_CH16_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch17: {
        chapterId: 'ch17',
        templateId: 'ch17_art_culture_heritage_88',
        title: 'Art, Culture & Heritage (88-Q Examiner Template)',
        corpusCount: 88,
        minMultiplier: 0.55,
        maxMultiplier: 1.65,
        checklistLabel: 'Art, Culture & Heritage Exam Check (ch17)',
        checklistFields: [
            'UNESCO Count + Interior Static Fact: Track ordinal/count (45th Sarnath, 42nd Hoysalas), Creative Cities, Registers & Nagara/Dravida/monuments',
            'GI Tag & State Separation: Match craft to exact State & separate Hemis (Ladakh) vs Kishtwar (J&K) + North-East festival pairs',
            'New Museums, Manuscripts & Stamps: Track Shabdalok, Gyaan Bharatam, classical language cutoff & commemorative stamp specs',
        ],
        rules: [
            {
                id: 'culture_unesco_register_or_monument',
                label: 'UNESCO site count/register, Creative City, WHIS or inner architectural style (30%)',
                delta: 0.25,
                fieldHint: 'Archetype 2: UNESCO Lists, WHIS & Temple Styles',
                test: (hay, facts) => /\b(?:UNESCO|World\s+Heritage|Creative\s+Cit(?:y|ies)|Memory\s+of\s+the\s+World|WHIS|Sarnath|Hoysalas|Dhamek\s+Stupa|Nagara|Dravida|Vesara|45th\s+site|42nd\s+site)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /UNESCO/i.test(a))),
            },
            {
                id: 'culture_gi_tag_or_tribal_craft',
                label: 'GI-tagged product, state craft or traditional handloom/pottery (14%)',
                delta: 0.24,
                fieldHint: 'Archetype 3: GI Tags & Tribal Handicrafts',
                test: hay => /\b(?:GI[- ]?tag(?:ged)?|Geographical\s+Indication|Bidriware|Pochampalli|Kasuti|Patola|Arani\s+Silk|Longpi|Kishtwar\s+Saffron|Bhojpatra|handloom|handicraft)\b/i.test(hay),
            },
            {
                id: 'culture_festival_dance_or_music',
                label: 'State festival, folk dance (Hemis/Hornbill/Bidesia/Fugdi) or classical music (37%)',
                delta: 0.18,
                fieldHint: 'Archetype 1: Festivals, Dances & Classical Arts',
                test: hay => /\b(?:Hemis|Hornbill|Dhanu\s+Jatra|Medaram\s+Jathara|Mahamaham|Bidesia|Fugdi|Bagurumba|Kuchipudi|Santoor|Sarod|Sitar|classical\s+(?:dance|music)|folk\s+dance)\b/i.test(hay),
            },
            {
                id: 'culture_museum_manuscript_or_stamp',
                label: 'New museum, manuscript mission (Gyaan Bharatam), language or commemorative stamp (19%)',
                delta: 0.18,
                fieldHint: 'Archetype 4: Museums, Manuscripts, Languages & Stamps',
                test: hay => /\b(?:Shabdalok|Gyaan\s+Bharatam|National\s+Museum|Khuda\s+Bakhsh|classical\s+language|commemorative\s+postage\s+stamp|India\s+Post|Jataka\s+Tales|combined\s+denomination|manuscript\s+heritage)\b/i.test(hay),
            },
            {
                id: 'culture_lifestyle_entertainment_fluff',
                label: 'Commercial box-office collection or celebrity red-carpet fashion promo',
                delta: -0.22,
                fieldHint: 'Demoted: Commercial cinema/fashion lifestyle gossip',
                test: hay => /\b(?:box\s+office\s+collection|fashion\s+week\s+runway|viral\s+airport\s+look|trailer\s+crosses\s+\d+\s+million)\b/i.test(hay) && !PYQ_CH17_CORE_RULE_RE.test(hay),
            },
        ],
    },
    ch18: {
        chapterId: 'ch18',
        templateId: 'ch18_countries_capitals_static_66',
        title: 'Countries, Capitals & General Static GK (66-Q Examiner Template)',
        corpusCount: 66,
        minMultiplier: 0.5,
        maxMultiplier: 1.55,
        checklistLabel: 'Countries, Capitals & Static GK Check (ch18)',
        checklistFields: [
            'News-Linked Country/Brand Anchor: Lock Country + Capital + Currency for newly elected global leaders, MNC deals or landmarks',
            'Relocated HQ & Oslo vs Stockholm Traps: Remember AWBI Ballabgarh (ex-Chennai), Peace Prize Oslo (not Stockholm) & Indian State Capitals',
            'Top-2/3 Production, Census 2011 & Currency Value: Track #2/#3 global commodity ranks, Census minority/urban stats & GBP/KWD/BHD/OMR',
        ],
        rules: [
            {
                id: 'static_relocated_or_statutory_hq',
                label: 'Relocated/statutory HQ (Ballabgarh/Dehradun/Pune) or Oslo vs Stockholm trap (25%)',
                delta: 0.25,
                fieldHint: 'Archetype 4 & Trap #1/#2: Relocated HQs & Prize Cities',
                test: hay => /\b(?:Ballabgarh|Animal\s+Welfare\s+Board|AWBI|Oslo|Dehradun|Wildlife\s+Institute|Serum\s+Institute|Prasar\s+Bharati|established\s+in\s+(?:19|20)\d{2}|shifted\s+(?:its\s+)?headquarters?)\b/i.test(hay),
            },
            {
                id: 'static_country_origin_or_capital',
                label: 'News-linked country-of-origin, State capital or contextual currency/flag (46%)',
                delta: 0.22,
                fieldHint: 'Archetypes 1 & 2: Country-of-Origin, Capitals & Currencies',
                test: (hay, facts) => /\b(?:capital\s+(?:city|is)|state\s+capital|Gangtok|Kohima|Amaravati|country\s+of\s+origin|highest[- ]valued\s+currency|Kuwaiti\s+Dinar|Bahraini\s+Dinar|Omani\s+Rial|Pound\s+Sterling|Dirham|non-quadrilateral\s+flag)\b/i.test(hay) ||
                    Boolean(facts.staticAnchors?.some(a => /^(?:Capital|Currency):/i.test(a))),
            },
            {
                id: 'static_census_top3_or_env_spec',
                label: 'Census 2011, 2nd/3rd production leader, CPCB AQI band or IBCA/Postal Circle (29%)',
                delta: 0.2,
                fieldHint: 'Archetypes 3 & 6: Census 2011, Top-3 Crops & Policy Specs',
                test: hay => /\b(?:Census\s+2011|smallest\s+minority|23\s+Postal\s+Circles|IBCA|Big\s+Cat\s+Alliance|CPCB\s+AQI|Pluto\s+(?:dwarf|reclassified)|(?:2nd|second|3rd|third)[- ]largest\s+(?:tea|wheat|tobacco|cement|country)|Diamond\s+City)\b/i.test(hay),
            },
            {
                id: 'static_generic_travel_trivia',
                label: 'Generic travelogue or bucket-list tourism blurb without capital/currency/Census fact',
                delta: -0.22,
                fieldHint: 'Demoted: Tourism/bucket-list trivia without GK anchor',
                test: hay => /\b(?:must[- ]visit\s+destinations|hidden\s+gems\s+to\s+travel|best\s+hotels?\s+for\s+vacation|weekend\s+getaway\s+spots)\b/i.test(hay) && !PYQ_CH18_CORE_RULE_RE.test(hay),
            },
        ],
    },
};
const PYQ_ROUTINE_NOTICE_RE = /\b(?:underwriting\s+auction|(?:vrrr?|variable\s+rate\s+(?:reverse\s+)?repo)(?:\s*\(vrrr?\))?\s+auction|t[- ]?bills?\s+auction|treasury\s+bills?:\s*full\s+auction\s+result|scheduled\s+banks['’]?\s+statement\s+of\s+position|reserve\s+money\s+and\s+money\s+supply|weekly\s+statistical\s+supplement|rbi\s+bulletin\s*[–-]|money\s+market\s+operations\s+as\s+on|(?:completion|release)\s+order\s+for\s+recovery\s+certificate|notice\s+of\s+attachment\s+of\s+(?:demat|bank)\s+accounts|settlement\s+order\s+in\s+respect\s+of|employees['’]?\s+service\)\s*(?:\([^)]+\)\s*)?regulations?)\b/i;
export function computePyqFactSubWeight(text = '', examFacts = {}, chapterId = '') {
    const hay = String(text || '');
    const signals = [];
    let delta = 0;
    const chKey = String(chapterId || '').toLowerCase();
    const template = chKey ? PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES[chKey] : undefined;
    const saturateSubWeight = (rawDelta, minMult, maxMult, textLen) => {
        // BM25-style length norm (DL-MMR, arXiv:2503.09249) prevents padded snippets from inflating positive signal hits
        const lenNorm = textLen > 420 ? 1 / (1 + 0.25 * (textLen / 420 - 1)) : 1;
        const adj = rawDelta > 0 ? rawDelta * lenNorm : rawDelta;
        if (adj === 0)
            return 1;
        return adj > 0
            ? Number((1 + (maxMult - 1) * Math.tanh(adj / 0.52)).toFixed(2))
            : Number((1 - (1 - minMult) * Math.tanh(-adj / 0.30)).toFixed(2));
    };
    if (template) {
        for (const rule of template.rules) {
            if (rule.test(hay, examFacts)) {
                delta += rule.delta;
                signals.push(rule.id);
            }
        }
        if (PYQ_ROUTINE_NOTICE_RE.test(hay)) {
            delta = Math.min(delta, -0.35);
            signals.push('routine_bulletin_or_auction');
        }
        if (PYQ_OBITUARY_ONLY_RE.test(hay) && !PYQ_BOOK_AUTHOR_RE.test(hay)) {
            delta -= 0.35;
            signals.push('obituary_only');
        }
        const multiplier = saturateSubWeight(delta, template.minMultiplier, template.maxMultiplier, hay.length);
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
    if (PYQ_ROUTINE_NOTICE_RE.test(hay)) {
        delta = Math.min(delta, -0.35);
        signals.push('routine_bulletin_or_auction');
    }
    if (PYQ_OBITUARY_ONLY_RE.test(hay) && !PYQ_BOOK_AUTHOR_RE.test(hay)) {
        delta -= 0.35;
        signals.push('obituary_only');
    }
    const multiplier = saturateSubWeight(delta, 0.55, 1.65, hay.length);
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
const PYQ_WRAPPER_URL_RE = /\/(?:daily-current-affairs|current-affairs[-\/]\d|current-affairs-and-gk|master-upsc-current-affairs|news-in-short|daily-newsletter|monthly-current-affairs|weekly-current-affairs|gk-updates|next-exam|exams\/[a-z]+\/compilation|newsletter-archives)(?:[-_/]|$)/i;
const PYQ_WRAPPER_TITLE_RE = /\b(?:daily\s+current\s+affairs|weekly\s+current\s+affairs|mega\s+compilation|daily\s+news\s+wrap|one[- ]liner\s+quiz|mcq\s+pdf|capsule\s+pdf|current\s+affairs\s+and\s+gk|news\s+in\s+short|daily\s+newsletter|monthly\s+current\s+affairs\s+compilation|gk\s+updates\s*\(|top\s+news\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|upsc,\s*ssc\s*&\s*banking\s+notes|upsc\s+current\s+affairs\s+20\d{2}|daily,\s*weekly\s+and\s+monthly\s+current\s+affairs|school\s+assembly\s+news\s+headlines)\b/i;
export function classifyPyqDailyCaSourceKind(hit) {
    const host = extractHitHost(hit);
    const url = String(hit?.url || '').toLowerCase();
    const title = String(hit?.title || '').toLowerCase();
    const provider = String(hit?.provider || '').toLowerCase();
    if (/^(?:rbi_rss|sebi_rss|pib_rss|un_news_rss|wto_news_rss|budget_releases)$/i.test(provider) ||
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
    const rankMatch = s.match(/\bIndia(?:'s)?\s+(?:ranks?|ranked|stands\s+at|placed\s+at)\s+#?\d{1,3}(?:st|nd|rd|th)?\b/i);
    if (rankMatch)
        staticAnchors.push(`India Rank: ${rankMatch[0].trim()}`);
    const schedMatch = s.match(/\b\d{1,2}(?:st|nd|rd|th)\s+Schedule\b/i);
    if (schedMatch)
        staticAnchors.push(schedMatch[0].trim());
    const unescoMatch = s.match(/\b(?:\d{1,3}(?:st|nd|rd|th)\s+)?UNESCO\s+(?:World\s+Heritage(?:\s+Site)?|Creative\s+Cit(?:y|ies)|Memory\s+of\s+the\s+World)\b/i);
    if (unescoMatch)
        staticAnchors.push(unescoMatch[0].trim());
    const langMatch = s.match(/\b(?:translated\s+from|original(?:ly)?\s+(?:written\s+)?in)\s+[A-Z][a-z]{2,20}\b/i);
    if (langMatch)
        staticAnchors.push(langMatch[0].trim());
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
    const entityMatches = s.match(/\b(?:RBI|SEBI|IRDAI|PFRDA|NABARD|SIDBI|NaBFID|NHB|EXIM|NPCI|NIPL|CCIL|DICGC|ECGC|NARCL|FSDC|SFIO|CERSAI|CKYCR|ReBIT|MIGA|EPFO|LIC|GIC\s+Re|PIB|MoCI|DPIIT|DFS|MNRE|MoHFW|MoD|MoHUA|MoMSME|MoRD|MoSJE|MoPNG|MoWCD|MoFPI|MHA|MEA|DRDO|BEL|DLRL|ISRO|IN-SPACe|NSIL|GRSE|MDL|CSL|HAL|TASL|NBCC|BSNL|UNGA|UNSC|UNHRC|UNDP|UNEP|UN-Habitat|UNFCCC|IMF|World\s+Bank|IBRD|IDA|IFC|WTO|WHO|UNESCO|UNICEF|WIPO|ILO|FAO|FATF|BIS|OECD|IAEA|INTERPOL|WADA|IOC|WEF|ADB|AIIB|NDB|BRICS|SCO|ASEAN|BIMSTEC|EAEU|IORA|QUAD|NATO|ISA|KABIL|BEE|CCI|CPCB|IBCA|AWBI|NITI Aayog|NeGD|IEPFA|REC|SFAC|NSIC|DGHS|CTCRD|UGC|FIDE|FIFA|ICC|BCCI|Citi|HSBC|JPMorgan|MUFG|GIFT City|SCB|UCB|SFB|LAB|NBFC|D-SIB|D-SII|AIFI|PRAVAAH|ULI|NDS-OM|e-Kuber|UDGAM|DEAF|Daksh|PIDF|FREE-AI|SORR|MuleHunter\.AI|TReDS|SCORES|Dharohar|Project\s+Nexus|NPS\s+Vatsalya|PM-SGMBY|PMKSY|PMVVY|PMMVY|DAY-NRLM|DAY-NULM|VVP-II|NPRD|Jan\s?Samarth|ABHA|UDID|DigiLocker|Zoowin|BHASKAR|BHASHINI|BeiDou|CPA|DvP|DVp)\b/g) || [];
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
        // Unified single-pass priority: effectiveWeight combines chapter prior & concave sub-weight once (no double counting)
        const priorityScore = Number(((hitChapters.length > 0 ? hitChapters[0].score : 0.2) +
            archetypes.length * 0.4 +
            (onPreferredDomain ? 0.8 : 0) +
            sourceBonus +
            (effectiveWeight - 1.0) * 1.15).toFixed(2));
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
    // Broad daily current affairs digests accept official items across any PYQ chapter (skip when query is a specific pasted headline)
    const hasExplicitHeadlines = extractProvidedHeadlines(query, 2).length > 0;
    if (intent.isDaily && !hasExplicitHeadlines) {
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
function extractHitHost(hit) {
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
        // Filter routine individual SEBI enforcement recovery/appeal/adjudication notices
        const isBroadRegulatoryReform = /\b(?:regulations?|amendment\s+directions?|master\s+direction|circular|disclosure\s+framework|consultation\s+paper|board\s+meeting)\b/i.test(titleAndUrl);
        if (!isBroadRegulatoryReform &&
            (/\/enforcement\/(?:recovery-proceedings|orders|adjudication-orders|settlement-orders)\//i.test(urlNoQuery) ||
                /\b(?:appeal\s+no\.?\s*\d+\s+of\s+20\d{2}|adjudication\s+order\s+in\s+respect\s+of|show\s+cause\s+notice\s+in\s+respect\s+of|hearing\s+notice\s+in\s+respect\s+of|settlement\s+order\s+in\s+respect\s+of)\b/i.test(titleAndUrl) ||
                (/\b(?:notice\s+of\s+attachment|release\s+order|recovery\s+proceedings)\b/i.test(titleAndUrl) && /\bpan\s*:/i.test(titleAndUrl)))) {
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
            const pubMs = parsePublishedTimestampMs(String(hit.publishedAt || hit.publishedDate || ''));
            if (pubMs !== null) {
                const tgtMs = Date.parse(`${targetIso}T00:00:00Z`);
                if (Number.isFinite(tgtMs)) {
                    const ageDays = (tgtMs - pubMs) / 86_400_000;
                    if (ageDays > 30 || ageDays < -7) {
                        return true;
                    }
                }
            }
        }
        if (!isOfficial &&
            /\b(?:horoscope|zodiac|astrology|bollywood|box\s+office|movie\s+release|ipl\s+\d{4}\s+(?:cricket|auction)|cricket\s+jersey)\b/i.test(`${hit.title || ''} ${hit.snippet || ''}`)) {
            return true;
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
        .replace(/\b(?:un\s+security\s+council|security\s+council|unsc)\b/g, ' unsc ')
        .replace(/\bunited\s+nations\b|\bun\b/g, ' unitednations ')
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
function buildPyqEventClusterKey(hit) {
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
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const isoMs = Date.parse(`${s}T00:00:00Z`);
        if (Number.isFinite(isoMs))
            return isoMs;
    }
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed))
        return parsed;
    const cleaned = s.replace(/,/g, '');
    const dMonY = cleaned.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{4})\b/i);
    if (dMonY) {
        const shortMon = dMonY[2].slice(0, 3).toLowerCase();
        const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        const mIdx = monthNames.indexOf(shortMon);
        if (mIdx >= 0) {
            const utcMs = Date.UTC(Number(dMonY[3]), mIdx, Number(dMonY[1]));
            if (Number.isFinite(utcMs))
                return utcMs;
        }
    }
    return null;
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
    const contentText = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.url || ''}`.toLowerCase();
    let score = 0;
    const tgtMs = Date.parse(`${targetIso}T00:00:00Z`);
    const pubMs = parsePublishedTimestampMs(pubRaw);
    if (pubRaw.startsWith(targetIso)) {
        score += 3.5;
    }
    else if (pubMs !== null && Number.isFinite(tgtMs)) {
        const pubIso = new Date(pubMs).toISOString().slice(0, 10);
        const diffDays = pubIso === targetIso ? 0 : Math.abs(tgtMs - pubMs) / 86_400_000;
        // Single smooth continuous decay (Re3-style): +3.5 at 0d -> -2.2 floor, half-life 3.2d (no day-3 step cliff)
        score += -2.2 + 5.7 * Math.pow(2, -diffDays / 3.2);
    }
    // Only fall back to text-level date cues when structured publishedAt is absent/unparseable
    // (prevents routine notices echoing "on December 31" in titles from double-counting +2.80 on top of +3.50)
    if (pubMs === null) {
        const textForDateCue = `${contentText} ${pubRaw}`.toLowerCase();
        const exactDateRe = new RegExp(`(?:\\b${targetDay}(?:st|nd|rd|th)?\\s+(?:${monthName}|${monthShort})\\b|\\b(?:${monthName}|${monthShort})\\s+${targetDay}(?:st|nd|rd|th)?\\b|${targetIso})`, 'i');
        const hasExactDayMatch = exactDateRe.test(textForDateCue) || Boolean(targetHumanDate && textForDateCue.includes(targetHumanDate.toLowerCase()));
        if (hasExactDayMatch) {
            score += 2.8;
        }
        else if (textForDateCue.includes(`${monthName} ${targetYear}`) || textForDateCue.includes(`${monthShort} ${targetYear}`) || textForDateCue.includes(targetYm)) {
            const urlLow = String(hit?.url || '').toLowerCase();
            const isMonthlyHubUrl = /\/month\/[a-z]+-\d{4}\/?$/i.test(urlLow) ||
                new RegExp(`/${monthName}-${targetYear}/?$`, 'i').test(urlLow);
            score += isMonthlyHubUrl ? 0.25 : 0.8;
        }
    }
    // Penalize clearly stale years unless the target year is also present
    const staleText = `${contentText} ${pubRaw}`.toLowerCase();
    const staleYearMatch = staleText.match(/\b(201\d|202[0-5])\b/);
    if (staleYearMatch && !staleText.includes(targetYear)) {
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
    const hasProvidedHeadlines = Array.isArray(plan?.providedHeadlines) && plan.providedHeadlines.length > 0;
    const cleanHits = input.filter(h => !isPyqDailyCaNoisyHit(h, { domains: opts.domains, targetIsoDate: targetIso, isDailyCurrentAffairs: !hasProvidedHeadlines }));
    const nonNoisePool = cleanHits.length > 0 ? cleanHits : input;
    // Prefer atomic single-story primary & press sources; drop SEO digest wrappers whenever at least 1 atomic story exists
    const atomicPool = nonNoisePool.filter(h => classifyPyqDailyCaSourceKind(h) !== 'aggregator_wrapper');
    const pool = atomicPool.length > 0 ? atomicPool : nonNoisePool;
    const maxPerCluster = Math.max(1, Number(opts.maxPerEventCluster) || 1);
    const maxPerDomain = Math.max(1, Number(opts.maxPerDomain) || 3);
    const tgtMs = /^\d{4}-\d{2}-\d{2}$/.test(String(targetIso || '').slice(0, 10))
        ? Date.parse(`${String(targetIso).slice(0, 10)}T00:00:00Z`)
        : NaN;
    // Calibrated query-wise z-score channel helper with weakest-link spread gating (arXiv:2508.01405)
    const buildZChannel = (values) => {
        const valid = values.filter((v) => v !== null && Number.isFinite(v));
        if (valid.length < 2)
            return values.map(() => 0);
        const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
        const variance = valid.reduce((a, b) => a + (b - mean) * (b - mean), 0) / valid.length;
        const std = Math.sqrt(variance);
        if (std < 1e-6)
            return values.map(() => 0);
        const sorted = [...valid].sort((a, b) => b - a);
        const median = sorted[Math.floor(sorted.length / 2)];
        const marginGate = Math.min(1, (sorted[0] - median) / Math.max(std, 1e-6));
        return values.map(v => (v !== null && Number.isFinite(v) ? ((v - mean) / std) * marginGate : 0));
    };
    const rrfZ = buildZChannel(pool.map(h => (Number.isFinite(Number(h?.rrfScore)) ? Number(h.rrfScore) : null)));
    const scoreZ = buildZChannel(pool.map((h, idx) => (Number.isFinite(Number(h?.score)) ? Number(h.score) : Math.max(0, 0.75 - idx * 0.02))));
    const divLambda = maxHits >= 12 ? 1.2 : 0.75;
    const prefMap = opts.prefetchedPassagesByUrl || null;
    const enriched = pool.map((hit, origIdx) => {
        const pref = prefMap?.get(String(hit?.url || '')) || prefMap?.get(String(hit?.canonicalUrl || '')) || null;
        const prefExcerpt = pref?.passageText ? String(pref.passageText).slice(0, 2200) : '';
        const hay = `${hit?.title || ''} ${hit?.snippet || ''} ${hit?.quoteSpan || ''} ${prefExcerpt}`.trim();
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
        const isLiveAuthorityFeed = /^(?:rbi_rss|sebi_rss|pib_rss|un_news_rss|wto_news_rss|budget_releases)$/i.test(String(hit?.provider || ''));
        const pubMs = parsePublishedTimestampMs(String(hit?.publishedAt || hit?.publishedDate || ''));
        // Single freshness channel (scorePyqTargetDateFreshness): keep sourceQualityWeight strictly about authority
        // (dated official releases receive a flat authority bonus; undated docs receive 0 so they never beat fresh dated news)
        const hasValidDate = pubMs !== null && Number.isFinite(tgtMs);
        const sourceQualityWeight = sourceKind === 'official_primary'
            ? hasValidDate
                ? 0.5 + 1.2 + (isLiveAuthorityFeed ? 0.45 : 0)
                : 0.5
            : sourceKind === 'reputed_press'
                ? 1.25
                : sourceKind === 'aggregator_wrapper'
                    ? -3.5
                    : 0;
        const examFacts = extractPyqExamFacts(hay);
        const factSub = computePyqFactSubWeight(hay, examFacts, chapterId);
        const effChapterWeight = Math.max(0.25, weightEntry.weight * factSub.multiplier);
        const relScore = 0.65 * rrfZ[origIdx] + 0.55 * scoreZ[origIdx];
        const consensusBonus = Math.log1p(Math.max(0, Number(hit?.consensusProviders || 1) - 1)) * 0.85;
        const baseScore = relScore +
            consensusBonus +
            (chMatch[0] ? Math.min(2.4, chMatch[0].score * 0.35) : 0) +
            (onPreferred ? 0.8 : 0) +
            sourceQualityWeight +
            (effChapterWeight - 1.0) * 1.15 +
            freshnessScore;
        return {
            hit,
            origIdx,
            chapterId,
            weightEntry,
            factSub,
            effChapterWeight,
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
    const recordPick = (chosen) => {
        const urlKey = String(chosen.hit?.canonicalUrl || chosen.hit?.url || chosen.origIdx);
        selected.push(chosen);
        selectedUrls.add(urlKey);
        clusterCounts.set(chosen.clusterKey, (clusterCounts.get(chosen.clusterKey) || 0) + 1);
        domainCounts.set(chosen.host, (domainCounts.get(chosen.host) || 0) + 1);
        chapterCounts.set(chosen.chapterId, (chapterCounts.get(chosen.chapterId) || 0) + 1);
    };
    // Pass 0 (headline mode): reserve the best matching hit for EACH user-provided headline
    // (ordered by exam chapter weight DESC) so chapter/domain caps can never drop a requested headline.
    if (hasProvidedHeadlines) {
        const orderedHeadlines = (plan.headlineItems?.length
            ? plan.headlineItems
            : (plan.providedHeadlines || []).map((headline, idx) => ({
                index: idx + 1,
                headline,
                weight: getPyqChapterWeightEntry(matchPyqCompendiumChapters(headline, 1).filter(m => m.matchedTerms.length > 0)[0]?.chapter.id || 'general', headline).weight,
            })));
        for (const hItem of orderedHeadlines) {
            if (selected.length >= maxHits)
                break;
            let bestIdx = -1;
            let bestScore = -Infinity;
            for (let i = 0; i < enriched.length; i += 1) {
                const item = enriched[i];
                const urlKey = String(item.hit?.canonicalUrl || item.hit?.url || item.origIdx);
                if (selectedUrls.has(urlKey))
                    continue;
                const ov = computeHeadlineHitOverlap(hItem.headline, item.hit);
                if (ov < 0.34)
                    continue;
                const score = ov * 6 + item.baseScore * 0.35 + item.effChapterWeight * 0.9;
                if (score > bestScore) {
                    bestScore = score;
                    bestIdx = i;
                }
            }
            if (bestIdx !== -1) {
                recordPick(enriched[bestIdx]);
            }
        }
    }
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
            // Monotone diminishing-returns diversity (Dartboard/DF-RAG, arXiv:2407.12101 & 2601.17212): never inverts tier1 below tier3
            const diversityScore = item.effChapterWeight / (1 + divLambda * chSeen);
            const effective = item.baseScore + diversityScore;
            if (effective > bestScore) {
                bestScore = effective;
                bestIdx = i;
            }
        }
        if (bestIdx === -1)
            return false;
        recordPick(enriched[bestIdx]);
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
            ? 'PYQ Exam-Priority Study Digest:'
            : 'PYQ Exam-Priority Alignment:',
    ];
    const chList = plan.matchedChapters
        .map(m => `${m.chapter.id.toUpperCase()} ${m.chapter.title}`)
        .join(' | ');
    lines.push(`- Focus Areas: ${chList}`);
    if (plan.targetDateHuman) {
        lines.push(`- Target Date: ${plan.targetDateHuman}${plan.targetDateIso ? ` (${plan.targetDateIso})` : ''}`);
    }
    if (coverage && coverage.totalHits > 0 && coverage.missingHighYieldChapterIds.length > 0) {
        lines.push(`- Coverage Gaps: ${coverage.missingHighYieldChapterIds.join(', ')}`);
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
                const tierBadge = h?.pyqWeightTier ? `[${formatPyqTierTag(h.pyqWeightTier)}] ` : '';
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
                const pub = h?.publishedAt ? ` (${String(h.publishedAt).slice(0, 10)})` : '';
                const urlSuffix = h?.url ? ` — ${h.url}` : '';
                lines.push(`- ${cite}${tierBadge}${h?.title || h?.url}${pub}${urlSuffix}`);
                const cleanSnippet = h?.snippet
                    ? String(h.snippet).replace(/\s+/g, ' ').trim().slice(0, 180)
                    : '';
                if (cleanSnippet) {
                    lines.push(`  ${cleanSnippet}`);
                }
                if (factBits.length) {
                    lines.push(`  ${factBits.join(' | ')}`);
                }
                if (Array.isArray(h?.pyqTrapCues) && h.pyqTrapCues.length > 0) {
                    lines.push(`  Trap: ${h.pyqTrapCues[0]}`);
                }
            }
        }
    }
    if (plan?.providedHeadlines?.length && Array.isArray(annotatedHits)) {
        const hMatches = matchHitsToProvidedHeadlines(plan.providedHeadlines, annotatedHits);
        if (hMatches.length > 0) {
            const matchedCount = hMatches.filter(m => m.matched).length;
            lines.push(`\nHeadline Coverage (${matchedCount}/${hMatches.length} matched, ordered by effective exam weight):`);
            for (const hm of hMatches) {
                const eff = Number(hm.pyqEffectiveWeight ?? hm.weight).toFixed(2);
                const sub = hm.pyqFactSubWeight && hm.pyqFactSubWeight !== 1 ? ` ×${hm.pyqFactSubWeight.toFixed(2)}` : '';
                const status = hm.matched ? `MATCH [${hm.citeKey || 'W?'}]` : 'GAP';
                const fig = hm.examFigures?.length ? ` | Figures: ${hm.examFigures.slice(0, 3).join(', ')}` : '';
                lines.push(`- ${status} [${formatPyqTierTag(hm.tier)} w=${eff}${sub}] (${hm.chapterId.toUpperCase()}) ${hm.headline}${fig}`);
            }
        }
    }
    return lines.join('\n');
}
export function shouldAutoDeliverDailyCaDocument(userText = '') {
    const text = String(userText || '').trim();
    if (!text)
        return false;
    if (/\b(?:quiz|mcq|mcqs|test\s+me|flashcards?|compare|explain\s+question|audio|podcast|write\s+code|debug|refactor|sql)\b/i.test(text)) {
        return false;
    }
    const intent = detectDailyCurrentAffairsIntent(text);
    const headlines = extractProvidedHeadlines(text, 12);
    if (headlines.length >= 2 && text.length <= 4000) {
        return intent.isDaily || intent.isPyqExplicit || /\b(?:headlines?|weight(?:age|s)?|sub[- ]?weights?|exam[- ]relevant|briefing|digest)\b/i.test(text);
    }
    if (text.length > 220)
        return false;
    return intent.isDaily;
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
    if (plan?.providedHeadlines?.length) {
        const hMatches = matchHitsToProvidedHeadlines(plan.providedHeadlines, items);
        if (hMatches.length > 0) {
            const matchedCount = hMatches.filter(m => m.matched).length;
            lines.push(`## Headline Coverage & Exam Weight (${matchedCount}/${hMatches.length} Matched)`);
            lines.push('');
            lines.push('| Status | Ch. | Weight × Sub = Eff. | Provided Headline | Key Figures / Source |');
            lines.push('| --- | --- | ---: | --- | --- |');
            for (const hm of hMatches) {
                const safeHeadline = String(hm.headline || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
                const wBase = Number(hm.weight || 1).toFixed(2);
                const wSub = Number(hm.pyqFactSubWeight || 1).toFixed(2);
                const wEff = Number(hm.pyqEffectiveWeight ?? hm.weight ?? 1).toFixed(2);
                const status = hm.matched ? `MATCH [${hm.citeKey || 'W?'}]` : 'GAP';
                const srcLink = hm.matched && hm.url ? `[Source](${hm.url})` : '—';
                const figs = hm.examFigures?.length ? `${hm.examFigures.slice(0, 3).join(', ')} · ` : '';
                lines.push(`| ${status} | ${hm.chapterId.toUpperCase()} (${formatPyqTierTag(hm.tier)}) | ${wBase} × ${wSub} = **${wEff}** | ${safeHeadline} | ${figs}${srcLink} |`);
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
                const cleanSnippet = String(h.snippet)
                    .replace(/(?:^|\n)\s*#{1,6}\s+/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 360);
                if (cleanSnippet)
                    lines.push(cleanSnippet);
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
    for (const entry of buildPyqWeightedSearchIndex()) {
        const chId = entry.chapterId;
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
        for (const tpl of activeTemplates.slice(0, 8)) {
            const fieldLimit = tpl.chapterId === 'ch02' || tpl.chapterId === 'ch01' || tpl.chapterId === 'ch04' ? 6 : 3;
            lines.push('');
            lines.push(`### ${tpl.checklistLabel}`);
            lines.push('');
            for (const field of tpl.checklistFields.slice(0, fieldLimit)) {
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