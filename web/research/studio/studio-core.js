// Pure study studio, markdown brief/mastery parsers, SM-2 spaced repetition, and quiz evaluation.
// Designed for zero-dependency usage in both browser ES modules and Node.js unit tests.
import { logSwallowed } from '../error-log.js';
export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function replaceLatexTokens(expr) {
    return expr
        .replace(/\\text\{([^}]*)\}/g, '$1')
        .replace(/\\implies/g, '⇒')
        .replace(/\\Rightarrow/g, '⇒')
        .replace(/\\leftrightarrow/g, '↔')
        .replace(/\\rightarrow/g, '→')
        .replace(/\\to\b/g, '→')
        .replace(/\\leftarrow/g, '←')
        .replace(/\\cap/g, '∩')
        .replace(/\\cup/g, '∪')
        .replace(/\\emptyset/g, '∅')
        .replace(/\\Delta/g, 'Δ')
        .replace(/\\times/g, '×')
        .replace(/\\div/g, '÷')
        .replace(/\\cdot/g, '·')
        .replace(/\\approx/g, '≈')
        .replace(/\\neq/g, '≠')
        .replace(/\\ge\b/g, '≥')
        .replace(/\\le\b/g, '≤')
        .replace(/\\%/g, '%')
        .replace(/\\mathbf\{([^}]*)\}/g, '$1')
        .replace(/\\_/g, '_');
}
export function formatStudyRichText(raw) {
    const escaped = escapeHtml(raw);
    let sentinel = '__AICODE_SLOT_';
    while (escaped.includes(sentinel))
        sentinel += 'X';
    const codeSlots = [];
    let text = escaped.replace(/`([^`]+)`/g, (_m, inner) => {
        const idx = codeSlots.length;
        codeSlots.push(`<code class="inline-code">${inner}</code>`);
        return `${sentinel}${idx}__`;
    });
    text = text.replace(/\$([^$\n]{1,120})\$/g, (_m, inner) => {
        const cleanMath = replaceLatexTokens(inner).trim();
        return `<span class="math-inline">${cleanMath}</span>`;
    });
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    const slotRe = new RegExp(`${sentinel}(\\d+)__`, 'g');
    text = text.replace(slotRe, (_m, i) => codeSlots[Number(i)] || '');
    return text;
}
export function stripHtmlComments(text) {
    return String(text || '').replace(/<!--[\s\S]*?-->/g, '').trim();
}
export function inferSubjectFromText(text) {
    const low = String(text || '').toLowerCase();
    if (/(rbi|crar|capital adequacy|slr|crr|repo rate|monetary policy|inflation|gdp|fiscal|sebi|nabard|basel|banking|current affairs|ministry|budget|scheme)/.test(low)) {
        return 'general-awareness';
    }
    if (/(quant|profit|loss|ratio|weighted|alligation|percentage|data sufficiency|compound|time and work|speed)/.test(low)) {
        return 'maths';
    }
    if (/(reasoning|syllogism|puzzle|seating|inequality|coding|blood relation|direction)/.test(low)) {
        return 'reasoning';
    }
    if (/(english|adjective|verb|grammar|error spotting|cloze|parajumble|reading comprehension)/.test(low)) {
        return 'english';
    }
    return 'general-awareness';
}
export function subjectLabel(slug) {
    const map = {
        maths: 'Maths',
        reasoning: 'Reasoning',
        english: 'English',
        'general-awareness': 'General Awareness',
        distilled: 'Distilled',
        miscellaneous: 'Miscellaneous',
    };
    return (map[String(slug || '')] ||
        String(slug || 'General')
            .replace(/-/g, ' ')
            .replace(/\b\w/g, c => c.toUpperCase()));
}
export function parseDailyBriefMarkdown(mdText) {
    const raw = String(mdText || '').replace(/\r\n/g, '\n');
    if (!raw.trim())
        return { date: '', items: [] };
    const titleDateM = raw.match(/^#\s+Daily[^\n]*\((\d{4}-\d{2}-\d{2})\)/m);
    const date = titleDateM ? titleDateM[1] : '';
    const sec3Split = raw.split(/^##\s+3\.\s+[^\n]*$/m);
    const questionsPart = sec3Split[0] || raw;
    const solutionsPart = sec3Split.slice(1).join('\n');
    const items = [];
    const blockRegex = /(?:^|\n)###\s+(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)\s*(?:[:.\u2014\u2013-]\s*([^\n]+)|\(([^)\n]+)\)|([^\n]*))\n([\s\S]*?)(?=\n###\s+(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d|\n##\s+\d+\.|\s*$)/g;
    let m;
    while ((m = blockRegex.exec(questionsPart)) !== null) {
        const rawKind = m[1].toLowerCase();
        const num = Number(m[2]);
        const rawSubtitle = (m[3] || m[4] || m[5] || '')
            .trim()
            .replace(/^[:.\u2014\u2013-]\s*/, '')
            .replace(/^\((.+)\)$/, '$1')
            .trim();
        const body = m[6] || '';
        const kind = rawKind === 'drill' ? 'drill' : 'ga';
        const id = `${kind}-${num}`;
        const lines = body.split('\n');
        const promptLines = [];
        const options = [];
        for (const ln of lines) {
            const trimmed = ln.trim();
            if (trimmed === '---')
                continue;
            if (/^\*Your Thought Process:\*/i.test(trimmed))
                continue;
            const optM = trimmed.match(/^(?:[-*]\s*)?\*{0,2}\(([A-E])\)\*{0,2}\s+(.+)$/);
            if (optM) {
                options.push({ key: optM[1].toUpperCase(), text: optM[2].trim() });
            }
            else {
                promptLines.push(ln.replace(/\s+$/, ''));
            }
        }
        const promptMarkdown = promptLines.join('\n').replace(/^\n+|\n+$/g, '').trim();
        if (!options.length) {
            const segLine = promptLines.find(ln => /\*{0,2}\(A\)\*{0,2}\s*\//.test(ln) && /\*{0,2}\(B\)\*{0,2}/.test(ln));
            if (segLine) {
                const cleanedLine = segLine.replace(/^>\s*/, '').replace(/\*\*/g, '').trim();
                for (const chunk of cleanedLine.split(/\s*\/\s*/)) {
                    const sm = chunk.trim().match(/^(.*?)\s*\*{0,2}\(([A-E])\)\*{0,2}\s*$/);
                    if (sm && sm[1].trim()) {
                        options.push({ key: sm[2].toUpperCase(), text: sm[1].trim() });
                    }
                }
            }
        }
        const topicHint = rawSubtitle || `${kind === 'drill' ? 'Trap Drill' : 'GA Question'} ${num}`;
        const subject = kind === 'ga' ? 'general-awareness' : inferSubjectFromText(`${topicHint} ${promptMarkdown}`);
        items.push({
            id,
            kind,
            num,
            label: `${rawKind === 'drill' ? 'Drill ' : 'GA Q'}${num}`,
            title: topicHint,
            subject,
            subjectLabel: subjectLabel(subject),
            promptMarkdown,
            options,
            correctKey: '',
            headingAnswer: '',
            thoughtProcess: '',
            trigger: '',
        });
    }
    // Fallback for Daily Practice Briefs that format Section 2 GA items as a numbered list (1. **Title:** ...)
    if (!items.some(it => it.kind === 'ga')) {
        const sec2Match = questionsPart.match(/(?:^|\n)##\s+2\.\s+[^\n]*\n([\s\S]*?)$/);
        const sec2Body = sec2Match ? sec2Match[1] : '';
        const numGaRegex = /(?:^|\n)(\d+)\.\s+\*\*([^*]+?)(?::\*\*|\*\*:?)\s*([\s\S]*?)(?=\n\d+\.\s+\*\*|\n##\s+\d+\.|\n---+\s*$|\s*$)/g;
        let gm;
        while ((gm = numGaRegex.exec(sec2Body)) !== null) {
            const num = Number(gm[1]);
            const subtitle = gm[2].replace(/:\s*$/, '').trim();
            const body = gm[3] || '';
            const lines = body.split('\n');
            const promptLines = [];
            const options = [];
            for (const ln of lines) {
                const trimmed = ln.trim();
                if (trimmed === '---')
                    continue;
                const optM = trimmed.match(/^(?:[-*]\s*)?\*{0,2}\(([A-E])\)\*{0,2}\s+(.+)$/);
                if (optM) {
                    options.push({ key: optM[1].toUpperCase(), text: optM[2].trim() });
                }
                else {
                    promptLines.push(ln.replace(/\s+$/, ''));
                }
            }
            items.push({
                id: `ga-${num}`,
                kind: 'ga',
                num,
                label: `GA Q${num}`,
                title: subtitle || `GA Question ${num}`,
                subject: 'general-awareness',
                subjectLabel: subjectLabel('general-awareness'),
                promptMarkdown: promptLines.join('\n').replace(/^\n+|\n+$/g, '').trim(),
                options,
                correctKey: '',
                headingAnswer: '',
                thoughtProcess: '',
                trigger: '',
            });
        }
    }
    const applySolution = (id, solHeader, solBody) => {
        const item = items.find(x => x.id === id);
        if (!item)
            return;
        const cleanHeader = String(solHeader || '').replace(/\*\*/g, '').trim();
        const hdrKeyM = cleanHeader.match(/\(([A-E])\)/);
        const bodyAnsM = solBody.match(/(?:^|\n)\s*[-*]\s*\*\*Answer:(?:\*\*)?\s*\*{0,2}\(([A-E])\)/i);
        const headingKey = (hdrKeyM ? hdrKeyM[1] : bodyAnsM ? bodyAnsM[1] : '').toUpperCase();
        item.headingAnswer = cleanHeader || (bodyAnsM ? `(${bodyAnsM[1].toUpperCase()})` : '');
        const overrideM = solBody.match(/(?:^|\n)\s*(?:[-*]\s*)?\*{0,2}Correct\s+(?:Answer|Verdict):\*{0,2}\s*\*{0,2}\(([A-E])\)/i) ||
            solBody.match(/(?:^|\n)\s*(?:[-*]\s*)?(?:Option\s+)?\*{0,2}\(([A-E])\)\*{0,2}\s+is the (?:true|correct) answer\b/i);
        const overrideKey = overrideM ? (overrideM[1] || '').toUpperCase() : '';
        item.correctKey = overrideKey || headingKey;
        const trigM = solBody.match(/(?:^|\n)\s*(?:[-*]|>)\s+\*{1,2}(?:(?:5-Second\s+)?Trigger|Fact Check):\*{1,2}\s*([\s\S]*?)(?=\n(?:\s*(?:[-*]|>)\s+\*{1,2}|####|###|---)|\s*$)/i);
        if (trigM) {
            item.trigger = trigM[1].trim().replace(/^\*|\*$/g, '').trim();
        }
        const distractorBugs = {};
        const trapRe = /^(?:[-*]|>)?\s*\*{0,2}(?:Trap|Distractor|Bug|Option)\s*\(([A-E])\)(?:\s*Trap)?\s*:\*{0,2}\s*(.+)$/i;
        const tpLines = [];
        const answerProseLines = [];
        for (const ln of solBody.split('\n')) {
            const t = ln.trim();
            if (!t || t === '---')
                continue;
            if (/^[-*]\s*\*\*Answer:/i.test(t)) {
                answerProseLines.push(ln.replace(/^\s*[-*]\s+/, '• '));
                continue;
            }
            if (/^(?:[-*]|>)\s*\*{1,2}(?:5-Second\s+)?Trigger:\*{1,2}/i.test(t))
                continue;
            if (/^[-*]\s*\*\*Thought Process:\*\*\s*$/i.test(t))
                continue;
            const trapM = t.match(trapRe);
            if (trapM) {
                const key = trapM[1].toUpperCase();
                const bug = trapM[2].replace(/[|\r\n]+/g, ' ').replace(/^\*+|\*+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
                if (bug && key !== item.correctKey)
                    distractorBugs[key] = bug;
                continue;
            }
            tpLines.push(ln.replace(/^\s*[-*]\s+/, '• '));
        }
        if (Object.keys(distractorBugs).length)
            item.distractorBugs = distractorBugs;
        item.thoughtProcess = (tpLines.length ? tpLines : answerProseLines).join('\n').trim();
    };
    if (solutionsPart.trim()) {
        const legacySolRegex = /(?:^|\n)###(#?)\s+(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)(?:\s*[:-–—]\s*([^\n]+))?\s*\n([\s\S]*?)(?=\n###(#?)\s+(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d+|\n###\s+|\n---+\s*\n>\s*Generated|\s*$)/g;
        let sm;
        while ((sm = legacySolRegex.exec(solutionsPart)) !== null) {
            const kind = sm[2].toLowerCase() === 'drill' ? 'drill' : 'ga';
            applySolution(`${kind}-${Number(sm[3])}`, (sm[4] || '').trim(), (sm[5] || '').trim());
        }
        const numberedSolRegex = /(?:^|\n)\d+\.\s+\*\*(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)\s*(?:[\u2014\u2013:-]\s*)?(?:Answer:\s*)?([^\n]+?)(?:\*\*)?\s*\n([\s\S]*?)(?=\n\d+\.\s+\*\*(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d+|\n###\s+|\n---+\s*(?:\n|$)|\s*$)/g;
        let nm;
        while ((nm = numberedSolRegex.exec(solutionsPart)) !== null) {
            const kind = nm[1].toLowerCase() === 'drill' ? 'drill' : 'ga';
            applySolution(`${kind}-${Number(nm[2])}`, nm[3].trim(), (nm[4] || '').trim());
        }
        const bulletSolRegex = /(?:^|\n)\s*[-*]\s+\*\*(Drill|Question|Q|GA)\s*[-–—]?\s*(\d+)\s*(?:[\u2014\u2013:-]\s*)?(?:Answer:\s*)?([^\n*]+?)(?::\*\*|\*\*:?)\s*([\s\S]*?)(?=\n\s*[-*]\s+\*\*(?:Drill|Question|Q|GA)\s*[-–—]?\s*\d+|\n####\s+|\n###\s+|\n---+\s*(?:\n|$)|\s*$)/g;
        let bm;
        while ((bm = bulletSolRegex.exec(solutionsPart)) !== null) {
            const kind = bm[1].toLowerCase() === 'drill' ? 'drill' : 'ga';
            applySolution(`${kind}-${Number(bm[2])}`, bm[3].trim(), (bm[4] || '').trim());
        }
        const gaSolSecMatch = solutionsPart.match(/(?:^|\n)###\s+[^\n]*(?:GA|Banking|General Awareness)[^\n]*\n([\s\S]*?)(?=\n###\s+|\n---+\s*\n>\s*Generated|\s*$)/i);
        if (gaSolSecMatch) {
            const gaSolNumRegex = /(?:^|\n)(\d+)\.\s+\*\*([^*]+?)(?::\*\*|\*\*:?)\s*\n?([\s\S]*?)(?=\n\d+\.\s+\*\*|\n###\s+|\n---+\s*(?:\n|$)|\s*$)/g;
            let gsm;
            while ((gsm = gaSolNumRegex.exec(gaSolSecMatch[1])) !== null) {
                const gaId = `ga-${Number(gsm[1])}`;
                const existing = items.find(x => x.id === gaId);
                if (existing && !existing.thoughtProcess && !existing.trigger) {
                    applySolution(gaId, gsm[2].replace(/:\s*$/, '').trim(), (gsm[3] || '').trim());
                }
            }
        }
    }
    return { date, items };
}
export function extractMasteryCardsFromMarkdown(mdText, meta = {}) {
    const clean = stripHtmlComments(mdText).replace(/\r\n/g, '\n');
    if (!clean)
        return [];
    const metaCommentM = String(mdText || '').match(/<!--\s*mastery-meta:\s*(\{[\s\S]*?\})\s*-->/);
    let parsedMeta = {};
    if (metaCommentM) {
        try {
            parsedMeta = JSON.parse(metaCommentM[1]);
        }
        catch (err) {
            logSwallowed('studio-core:mastery-meta', err);
        }
    }
    const subject = meta.subject || parsedMeta.subject || 'general';
    const topic = meta.topic_label || parsedMeta.topic_label || 'Topic Mastery';
    const topicKey = meta.topic_key ||
        (parsedMeta.exam && parsedMeta.subject && parsedMeta.topic_slug
            ? `${parsedMeta.exam}/${parsedMeta.subject}/${parsedMeta.topic_slug}`
            : '');
    const cards = [];
    const sec2M = clean.match(/##\s*2\.\s*[^\n]*\n([\s\S]*?)(?=\n##\s*3\.|\s*$)/);
    if (sec2M) {
        const lines = sec2M[1].split('\n');
        let idx = 0;
        for (let li = 0; li < lines.length; li++) {
            const t = lines[li].trim();
            if (!t.startsWith('|') || !t.endsWith('|'))
                continue;
            const nextTrimmed = li + 1 < lines.length ? lines[li + 1].trim() : '';
            if (/^\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(nextTrimmed))
                continue;
            const cells = t
                .slice(1, -1)
                .split('|')
                .map(c => c.trim());
            if (cells.length < 2)
                continue;
            if (/^[:\-\s]+$/.test(cells[0]) || /slow\s*\/\s*intuitive habit/i.test(cells[0]))
                continue;
            const habit = cells[0];
            const trigger = cells[1];
            const source = (cells[2] || '[S1]').replace(/`/g, '');
            if (!habit || !trigger)
                continue;
            idx++;
            cards.push({
                id: `tm-habit::${topicKey || topic}::${idx}`,
                type: 'habit',
                typeLabel: '5-Second Trigger',
                subject,
                subjectLabel: subjectLabel(subject),
                topic,
                topicKey,
                front: `Slow Habit: ${habit}`,
                hint: 'What is the 5-second exam scan trigger to override this habit?',
                back: trigger,
                trigger,
                provenance: source,
                url: meta.url || '',
            });
        }
    }
    const sec4M = clean.match(/##\s*4\.\s*[^\n]*\n([\s\S]*?)(?=\n##\s*5\.|\s*$)/);
    if (sec4M) {
        const lines = sec4M[1].split('\n');
        let idx = 0;
        for (const ln of lines) {
            const m = ln.trim().match(/^\d+\.\s+\*\*([^*]+)\*\*:?\s*(.+)$/);
            if (!m)
                continue;
            idx++;
            const trapTitle = m[1].replace(/:$/, '').trim();
            let detail = m[2].trim();
            const provM = detail.match(/(\[S\d+[^\]]*\])/);
            const prov = provM ? provM[1] : '[S1]';
            detail = detail.replace(/`?\[S\d+[^\]]*\]`?\s*$/, '').trim();
            cards.push({
                id: `tm-trap::${topicKey || topic}::${idx}`,
                type: 'trap',
                typeLabel: 'Active Trap',
                subject,
                subjectLabel: subjectLabel(subject),
                topic,
                topicKey,
                front: `Trap Alert: ${trapTitle}`,
                hint: `Topic: ${topic} — Spot the rule boundary & common substitution trap.`,
                back: detail,
                trigger: trapTitle,
                provenance: prov,
                url: meta.url || '',
            });
        }
    }
    return cards;
}
export function buildFlashcardDeck({ journalRecords = [], masteryDocs = [] } = {}) {
    const cards = [];
    const seenIds = new Set();
    const seenFronts = new Set();
    const pushCard = (c) => {
        if (!c || !c.front || !c.back)
            return;
        const frontKey = `${c.subject}::${c.front.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140)}`;
        if (seenIds.has(c.id) || seenFronts.has(frontKey))
            return;
        seenIds.add(c.id);
        seenFronts.add(frontKey);
        cards.push(c);
    };
    for (const rec of journalRecords) {
        const subj = rec.subject || 'general';
        const topic = rec.topic_label || rec.title || 'Study Unit';
        const date = rec.date || '';
        (rec.mistakes || []).forEach((m, i) => {
            pushCard({
                id: `j-mistake::${rec.doc_id || topic}::${i + 1}`,
                type: 'mistake',
                typeLabel: 'Mistake Fix',
                subject: m.subject || subj,
                subjectLabel: subjectLabel(m.subject || subj),
                topic: m.topic || topic,
                topicKey: rec.topic_key || '',
                front: `Recurring Mistake (${m.error || 'Trap'}) in ${m.topic || topic}: What went wrong & what is your action drill?`,
                hint: m.platform ? `Logged on ${m.platform}${date ? ` (${date})` : ''}` : 'Recall error pattern + fix',
                back: m.action || m.error || 'Review solved turn carefully.',
                trigger: m.action || m.error || '',
                provenance: date ? `[${date}]` : '[Journal]',
                url: rec.url || '',
            });
        });
        (rec.thought_shifts || []).forEach((ts, i) => {
            if (!ts?.habit || !ts?.trigger)
                return;
            pushCard({
                id: `j-shift::${rec.doc_id || topic}::${i + 1}`,
                type: 'habit',
                typeLabel: '5-Second Trigger',
                subject: subj,
                subjectLabel: subjectLabel(subj),
                topic: ts.subtype || topic,
                topicKey: rec.topic_key || '',
                front: `Slow Habit: ${ts.habit}`,
                hint: `Subtype: ${ts.subtype || topic}`,
                back: ts.trigger,
                trigger: ts.trigger,
                provenance: date ? `[${date}]` : '[Journal]',
                url: rec.url || '',
            });
        });
        (rec.active_recall || []).forEach((ar, i) => {
            if (!ar?.q || !ar?.a)
                return;
            pushCard({
                id: `j-recall::${rec.doc_id || topic}::${i + 1}`,
                type: 'recall',
                typeLabel: 'Active Recall',
                subject: subj,
                subjectLabel: subjectLabel(subj),
                topic,
                topicKey: rec.topic_key || '',
                front: ar.q,
                hint: ar.why || `Topic: ${topic}`,
                back: ar.a + (ar.why ? `\n\nWhy/Trap: ${ar.why}` : ''),
                trigger: ar.why || '',
                provenance: date ? `[${date}]` : '[Journal]',
                url: rec.url || '',
            });
        });
    }
    for (const mdDoc of masteryDocs) {
        const extracted = extractMasteryCardsFromMarkdown(mdDoc.markdown || '', mdDoc);
        extracted.forEach(pushCard);
    }
    return cards;
}
const MAX_SM2_INTERVAL_DAYS = 36500;
function parseIsoCalendarDate(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
    if (!m)
        return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (dt.getUTCFullYear() !== year ||
        dt.getUTCMonth() !== month - 1 ||
        dt.getUTCDate() !== day) {
        return null;
    }
    return dt;
}
export function addDaysIso(dateStr, days = 0) {
    const parsed = parseIsoCalendarDate(dateStr);
    const now = new Date();
    const base = parsed || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const rawDays = Number(days);
    const clampedDays = Number.isFinite(rawDays)
        ? Math.min(MAX_SM2_INTERVAL_DAYS, Math.max(-MAX_SM2_INTERVAL_DAYS, Math.trunc(rawDays)))
        : 0;
    const next = new Date(base.getTime() + clampedDays * 86_400_000);
    if (!Number.isFinite(next.getTime())) {
        return base.toISOString().slice(0, 10);
    }
    return next.toISOString().slice(0, 10);
}
export function scheduleCardSM2(prevState, rating, todayStr) {
    const parsedToday = parseIsoCalendarDate(todayStr);
    const today = parsedToday ? parsedToday.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
    const numOrNaN = (v) => (v === null || v === undefined || v === '' ? Number.NaN : Number(v));
    const rawReps = numOrNaN(prevState?.reps);
    const rawInterval = numOrNaN(prevState?.intervalDays);
    const rawEase = numOrNaN(prevState?.easeFactor);
    const rawLapses = numOrNaN(prevState?.lapses);
    const prev = {
        reps: Number.isFinite(rawReps) ? Math.max(0, Math.floor(rawReps)) : 0,
        intervalDays: Number.isFinite(rawInterval) ? Math.min(MAX_SM2_INTERVAL_DAYS, Math.max(0, rawInterval)) : 0,
        easeFactor: Number.isFinite(rawEase) ? Math.min(3.0, Math.max(1.3, rawEase)) : 2.5,
        lapses: Number.isFinite(rawLapses) ? Math.max(0, Math.floor(rawLapses)) : 0,
        dueDate: prevState?.dueDate || today,
        lastReviewed: prevState?.lastReviewed || '',
        lastRating: prevState?.lastRating || '',
        requeue: Boolean(prevState?.requeue),
    };
    if (rating === 'again') {
        return {
            reps: 0,
            intervalDays: 0,
            easeFactor: Number(Math.max(1.3, prev.easeFactor - 0.2).toFixed(2)),
            lapses: prev.lapses + 1,
            dueDate: today,
            lastReviewed: today,
            lastRating: 'again',
            requeue: true,
        };
    }
    let intervalDays = 1;
    let easeFactor = prev.easeFactor;
    if (rating === 'hard') {
        if (prev.reps === 0)
            intervalDays = 1;
        else if (prev.reps === 1)
            intervalDays = 2;
        else
            intervalDays = Math.max(2, Math.round(prev.intervalDays * 1.2));
        easeFactor = Math.max(1.3, prev.easeFactor - 0.15);
    }
    else if (rating === 'good') {
        if (prev.reps === 0)
            intervalDays = 1;
        else if (prev.reps === 1)
            intervalDays = 6;
        else
            intervalDays = Math.max(2, Math.round(prev.intervalDays * prev.easeFactor));
    }
    else if (rating === 'easy') {
        if (prev.reps === 0)
            intervalDays = 4;
        else if (prev.reps === 1)
            intervalDays = 10;
        else
            intervalDays = Math.max(4, Math.round(prev.intervalDays * prev.easeFactor * 1.3));
        easeFactor = Math.min(3.0, prev.easeFactor + 0.15);
    }
    else {
        return { ...prev };
    }
    intervalDays = Number.isFinite(intervalDays)
        ? Math.min(MAX_SM2_INTERVAL_DAYS, Math.max(1, intervalDays))
        : MAX_SM2_INTERVAL_DAYS;
    return {
        reps: prev.reps + 1,
        intervalDays,
        easeFactor: Number(easeFactor.toFixed(2)),
        lapses: prev.lapses,
        dueDate: addDaysIso(today, intervalDays),
        lastReviewed: today,
        lastRating: rating,
        requeue: false,
    };
}
export function previewSM2Intervals(prevState, todayStr) {
    const fmt = (d) => (d <= 0 ? 'Re-queue' : `${d}d`);
    return {
        again: 'Re-queue',
        hard: fmt(scheduleCardSM2(prevState, 'hard', todayStr).intervalDays),
        good: fmt(scheduleCardSM2(prevState, 'good', todayStr).intervalDays),
        easy: fmt(scheduleCardSM2(prevState, 'easy', todayStr).intervalDays),
    };
}
export function isCardDue(state, todayStr) {
    if (!state)
        return true;
    if (state.requeue)
        return true;
    if (!state.dueDate)
        return true;
    return state.dueDate <= todayStr;
}
export function sortStudyQueue(cards, progressMap = {}, todayStr) {
    const today = todayStr || new Date().toISOString().slice(0, 10);
    const typeWeight = { mistake: 0, trap: 1, habit: 2, recall: 3 };
    return [...cards].sort((a, b) => {
        const sa = progressMap[a.id];
        const sb = progressMap[b.id];
        const da = isCardDue(sa, today);
        const db = isCardDue(sb, today);
        if (da !== db)
            return da ? -1 : 1;
        const ra = sa?.requeue ? 1 : 0;
        const rb = sb?.requeue ? 1 : 0;
        if (ra !== rb)
            return rb - ra;
        if (!da && !db) {
            const cmp = (sa?.dueDate || '').localeCompare(sb?.dueDate || '');
            if (cmp !== 0)
                return cmp;
        }
        const ta = typeWeight[a.type] ?? 9;
        const tb = typeWeight[b.type] ?? 9;
        if (ta !== tb)
            return ta - tb;
        return a.id.localeCompare(b.id);
    });
}
export function computeDeckStats(cards, progressMap = {}, todayStr) {
    const today = todayStr || new Date().toISOString().slice(0, 10);
    let due = 0;
    let mastered = 0;
    let reviewedToday = 0;
    for (const c of cards) {
        const st = progressMap[c.id];
        if (isCardDue(st, today))
            due++;
        if (st && !st.requeue && Number(st.intervalDays || 0) >= 6)
            mastered++;
        if (st && st.lastReviewed === today)
            reviewedToday++;
    }
    return { total: cards.length, due, mastered, reviewedToday };
}
export function normalizeConfidence(raw = '') {
    const low = String(raw || '').trim().toLowerCase();
    if (!low || /^<.*>$/.test(low))
        return '';
    if (low.startsWith('hi'))
        return 'High';
    if (low.startsWith('med') || low.startsWith('mid'))
        return 'Med';
    if (low.startsWith('lo'))
        return 'Low';
    return '';
}
export function confidenceRank(raw = '') {
    const norm = normalizeConfidence(raw);
    return norm === 'High' ? 2 : norm === 'Med' ? 1 : 0;
}
export function formatTrackLog({ subject, topic, platform = 'Daily Brief', error, action, conf, }) {
    const clean = (v, fb) => String(v || fb).replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    const normConf = normalizeConfidence(conf);
    const confSuffix = normConf ? ` | Conf: ${normConf}` : '';
    return `[TRACK | Subject: ${clean(subject, 'General')} | Topic: ${clean(topic, 'Practice')} | Platform: ${clean(platform, 'Daily Brief')} | Error: ${clean(error, 'Needs review')} | Action: ${clean(action, 'Drill 5s trigger')}${confSuffix}]`;
}
export function stableShortHash(str = '') {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36).slice(0, 8);
}
export function buildQuizMistakeFlashcards(items = [], answersMap = {}, timingsMap = {}, slowThresholdSec = 45, confidenceMap = {}) {
    const cards = [];
    for (const item of items || []) {
        const picked = answersMap[item.id] || '';
        const elapsedSec = Number(timingsMap[item.id] || 0);
        if (!picked)
            continue;
        const isCorrect = item.correctKey ? picked === item.correctKey : picked === 'SELF_OK';
        const isSlow = elapsedSec > slowThresholdSec;
        if (isCorrect && !isSlow)
            continue;
        const conf = normalizeConfidence(confidenceMap?.[item.id] || '');
        const misconception = !isCorrect && item.distractorBugs && typeof item.distractorBugs === 'object'
            ? String(item.distractorBugs[String(picked).toUpperCase()] || '').trim()
            : '';
        const subj = item.subject || 'general';
        const subjLbl = item.subjectLabel || subjectLabel(subj);
        const dateStr = item.date || '';
        const label = item.label || item.id;
        const title = item.title || 'Daily Drill';
        const cardId = `kbfc-quiz-${stableShortHash(`${item.id}::${item.question || item.prompt || title}`)}`;
        const promptText = (item.question || item.prompt || title).trim();
        const explanationText = (item.explanation || item.trigger || '').trim();
        const triggerText = (item.trigger || explanationText || '').trim();
        const expected = item.correctKey ? `(${item.correctKey})` : item.headingAnswer || 'Think-First';
        cards.push({
            id: cardId,
            type: isCorrect ? 'habit' : 'mistake',
            typeLabel: !isCorrect && conf === 'High' ? 'High-Conf Fix' : isCorrect ? '5-Second Trigger' : 'Mistake Fix',
            subject: subj,
            subjectLabel: subjLbl,
            topic: title,
            topicKey: item.topicKey || '',
            ...(conf ? { conf } : {}),
            ...(misconception ? { misconception } : {}),
            front: `Daily Brief ${label} · ${title}: ${promptText}`,
            hint: `Expected: ${expected} · Solved in ${elapsedSec.toFixed(1)}s${conf ? ` · Conf: ${conf}` : ''}`,
            back: `Answer: ${expected}${misconception ? `\n\nTrap (${String(picked).toUpperCase()}): ${misconception}` : ''}${explanationText ? `\n\nExplanation:\n${explanationText}` : ''}${triggerText ? `\n\nOptimal Trigger:\n${triggerText}` : ''}`,
            trigger: triggerText,
            provenance: dateStr ? `[Daily Brief ${dateStr}]` : '[Daily Brief Quiz]',
            url: item.url || '',
        });
    }
    return cards;
}
export function evaluateQuizAttempt(items, answersMap = {}, timingsMap = {}, slowThresholdSec = 45, confidenceMap = {}) {
    let attempted = 0;
    let correct = 0;
    let totalSec = 0;
    const details = [];
    const trackLogs = [];
    for (const item of items) {
        const picked = answersMap[item.id] || '';
        const rawSec = Number(timingsMap[item.id]);
        const elapsedSec = Number.isFinite(rawSec) ? Math.max(0, rawSec) : 0;
        if (picked) {
            attempted++;
            totalSec += elapsedSec;
            const isCorrect = item.correctKey ? picked === item.correctKey : picked === 'SELF_OK';
            if (isCorrect)
                correct++;
            const isSlow = elapsedSec > slowThresholdSec;
            const conf = normalizeConfidence(confidenceMap?.[item.id] || '');
            const misconception = !isCorrect && item.distractorBugs && typeof item.distractorBugs === 'object'
                ? String(item.distractorBugs[String(picked).toUpperCase()] || '').trim()
                : '';
            if (!isCorrect || isSlow) {
                const pickedLbl = picked === 'SELF_OK' ? 'Got It' : picked === 'SELF_MISS' ? 'Missed' : `(${picked})`;
                const expLbl = item.correctKey ? `(${item.correctKey})` : item.headingAnswer || 'Self-Check';
                const errTxt = !isCorrect
                    ? `Picked ${pickedLbl}, expected ${expLbl} in ${elapsedSec.toFixed(1)}s`
                    : `Solved slowly (${elapsedSec.toFixed(1)}s > ${slowThresholdSec}s)`;
                const actionTxt = misconception
                    ? `Picked (${String(picked).toUpperCase()}) bug: ${misconception}`.slice(0, 120)
                    : item.trigger || `Review ${item.label} thought process`;
                trackLogs.push(formatTrackLog({
                    subject: item.subjectLabel || subjectLabel(item.subject),
                    topic: item.title,
                    platform: 'Daily Practice Brief',
                    error: errTxt,
                    action: actionTxt,
                    ...(conf ? { conf } : {}),
                }));
            }
            details.push({
                id: item.id,
                picked,
                expected: item.correctKey || item.headingAnswer || '',
                isCorrect,
                elapsedSec,
                isSlow,
                ...(conf ? { conf } : {}),
                ...(misconception ? { misconception } : {}),
            });
        }
    }
    const flashcards = buildQuizMistakeFlashcards(items, answersMap, timingsMap, slowThresholdSec, confidenceMap);
    return {
        total: items.length,
        attempted,
        correct,
        accuracyPct: attempted > 0 ? Math.round((correct / attempted) * 100) : 0,
        totalSec: Number(totalSec.toFixed(1)),
        avgSec: attempted > 0 ? Number((totalSec / attempted).toFixed(1)) : 0,
        details,
        trackLogs,
        flashcards,
    };
}
const STUDIO_STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'when',
    'what', 'which', 'where', 'how', 'why', 'who', 'are', 'was', 'were', 'have',
    'has', 'had', 'not', 'but', 'about', 'part', 'chapter', 'distilled', 'daily',
    'practice', 'brief', 'drill', 'question', 'pattern', 'analysis', 'study',
]);
function cleanStudioSearchTokens(raw = '', maxWords = 8) {
    const tokens = String(raw || '')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[^a-zA-Z0-9.%/-]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    const picked = [];
    const seen = new Set();
    for (const tok of tokens) {
        const clean = tok.replace(/^[./-]+|[./-]+$/g, '');
        if (!clean)
            continue;
        const low = clean.toLowerCase();
        if (clean.length < 2 || STUDIO_STOPWORDS.has(low) || seen.has(low))
            continue;
        seen.add(low);
        picked.push(clean);
        if (picked.length >= Math.max(1, Number(maxWords) || 8))
            break;
    }
    return picked.join(' ');
}
export function normalizeStudioSearchSubject(raw = '') {
    const low = String(raw || '').trim().toLowerCase();
    if (!low)
        return 'all-study';
    if (low === 'general awareness' || low === 'general-awareness' || low === 'ga')
        return 'general-awareness';
    if (low === 'maths' || low === 'quant' || low === 'quantitative aptitude')
        return 'maths';
    if (low === 'reasoning')
        return 'reasoning';
    if (low === 'english')
        return 'english';
    if (['all', 'all-study', 'miscellaneous'].includes(low))
        return low;
    return inferSubjectFromText(low);
}
export function resolveStudioRetrievalConfig(input = {}) {
    const kind = String(input?.kind || 'quiz_item').trim();
    const isSpeedDrill = kind === 'calc_summary' || kind === 'speed_drill';
    const explicitSubject = input?.subject ? normalizeStudioSearchSubject(input.subject) : '';
    const fallbackSubj = isSpeedDrill
        ? 'maths'
        : inferSubjectFromText(`${input?.title || ''} ${input?.topic || ''} ${input?.front || ''} ${input?.promptMarkdown || ''}`);
    const subject = explicitSubject && explicitSubject !== 'all-study' ? explicitSubject : fallbackSubj || 'all-study';
    let intent = 'studio_remediate';
    let intentLabel = 'Trap Remediation';
    if (isSpeedDrill) {
        intent = 'studio_problems';
        intentLabel = 'Speed & Shortcut Drills';
    }
    else if (subject === 'general-awareness' || kind === 'quiz_ga') {
        intent = 'studio_verify_ga';
        intentLabel = 'GA Fact Verify';
    }
    const explicitOutcome = String(input?.outcomeFilter || '').trim().toUpperCase();
    const inferredWeak = kind === 'quiz_batch_summary' ||
        Boolean(input?.isWeak) ||
        String(input?.type || '').toLowerCase() === 'mistake' ||
        Boolean(input?.missed);
    const outcomeFilter = explicitOutcome || (inferredWeak ? 'WEAK' : '');
    const calcPresetRaw = String(input?.presetLabel || '').trim();
    const calcPresetQuery = !calcPresetRaw || /^custom$/i.test(calcPresetRaw) ? 'simplification mental math' : calcPresetRaw;
    const calcOpMap = {
        '+': 'addition',
        '−': 'subtraction',
        '-': 'subtraction',
        '×': 'multiplication',
        '*': 'multiplication',
        '÷': 'division',
        '/': 'division',
    };
    const calcOpWord = calcOpMap[String(input?.weakestOp || '').trim()] || String(input?.weakestOp || '').trim();
    const rawQueryParts = kind === 'calc_summary'
        ? [calcPresetQuery, calcOpWord ? `${calcOpWord} shortcut percentage` : 'speed shortcut']
        : kind === 'quiz_batch_summary'
            ? Array.isArray(input?.items)
                ? input.items.slice(0, 4).map((it) => it.title || it.label || '')
                : []
            : [
                input?.topic || input?.title || '',
                input?.hint || input?.trigger || '',
                input?.front || input?.promptMarkdown || '',
            ];
    const query = cleanStudioSearchTokens(rawQueryParts.filter(Boolean).join(' '), 8) ||
        String(input?.topic || input?.title || 'SBI PO traps').trim().slice(0, 80);
    return {
        kind,
        subject,
        intent,
        intentLabel,
        outcomeFilter,
        query,
    };
}
export function buildStudioSectionReadArgs(hit = {}, cfg = {}) {
    const r = hit && typeof hit === 'object' ? hit : {};
    const urlOrDocId = String(r.url || r.doc_id || r.relPath || r.rel_path || r.topicKey || r.topic_key || '').trim();
    const query = String(cfg?.query || r.title || '').trim().slice(0, 240);
    return {
        urlOrDocId,
        query,
        includeSiblings: true,
        maxChars: 2400,
    };
}
export function formatStudioSectionPreview(sectionData = {}, maxChars = 1400) {
    if (!sectionData || typeof sectionData !== 'object') {
        return { ok: false, headerMeta: '', bodyText: '', truncated: false, error: 'No section data loaded.' };
    }
    if (sectionData.error) {
        return { ok: false, headerMeta: '', bodyText: '', truncated: false, error: String(sectionData.error) };
    }
    const cleanText = stripHtmlComments(String(sectionData.excerpt ?? sectionData.text ?? ''))
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (!cleanText) {
        return { ok: false, headerMeta: '', bodyText: '', truncated: false, error: 'Section returned empty text.' };
    }
    const limit = Math.max(200, Number(maxChars) || 1400);
    let bodyText = cleanText;
    let truncated = false;
    if (cleanText.length > limit) {
        const sliced = cleanText.slice(0, limit);
        const lastBreak = Math.max(sliced.lastIndexOf('\n'), sliced.lastIndexOf('. '));
        bodyText = (lastBreak > Math.floor(limit * 0.6) ? sliced.slice(0, lastBreak + 1) : sliced).trim();
        truncated = true;
    }
    const metaParts = [];
    const isCdu = Boolean(sectionData.isCoherentUnit || sectionData.cduStitched);
    const partCount = Number(sectionData.partCount || sectionData.partsLoaded || 0);
    if (isCdu && Array.isArray(sectionData.partRange) && sectionData.partRange.length >= 2) {
        metaParts.push(`CDU p${sectionData.partRange[0]}–${sectionData.partRange[1]}`);
    }
    else if (partCount > 1) {
        metaParts.push(`${partCount} parts`);
    }
    if (sectionData.category)
        metaParts.push(String(sectionData.category));
    return {
        ok: true,
        headerMeta: metaParts.join(' · '),
        bodyText,
        truncated,
        error: '',
    };
}
export function buildMistakeRadarFlashcard(mistake = {}) {
    const m = mistake && typeof mistake === 'object' ? mistake : {};
    const rawSubj = String(m.subject || '').trim();
    const topic = String(m.topic || 'Weak Topic').trim();
    const error = String(m.error || 'Recurring exam trap').trim();
    const action = String(m.action || 'Apply 5-second verification rule before marking.').trim();
    const date = String(m.date || '').trim();
    const platform = String(m.platform || 'Weak Radar').trim();
    const subjSlug = normalizeStudioSearchSubject(rawSubj || inferSubjectFromText(`${topic} ${error}`));
    const front = `Weak Radar Fix (${topic}): Why did "${error.slice(0, 110)}" happen & what is the action drill?`;
    const id = `kbfc-radar-${stableShortHash(`${subjSlug}|${topic}|${error}|${action}`)}`;
    const resolvedSubj = subjSlug === 'all-study' ? inferSubjectFromText(`${topic} ${error}`) : subjSlug;
    return {
        id,
        type: 'mistake',
        typeLabel: 'Weak Radar Fix',
        subject: resolvedSubj,
        subjectLabel: subjectLabel(resolvedSubj),
        topic,
        topicKey: String(m.topicKey || m.topic_key || '').trim(),
        front,
        hint: `Logged via ${platform}${date ? ` (${date})` : ''}`,
        back: `${action}${error ? `\n\nError Logged: ${error}` : ''}`,
        trigger: action,
        provenance: date ? `Weak Radar · ${date}` : 'Weak Radar',
        url: String(m.url || '').trim(),
    };
}
function splitHookCueAndAnswer(rawHook = '') {
    const clean = stripHtmlComments(String(rawHook || '')).replace(/\s+/g, ' ').trim();
    if (!clean)
        return null;
    const arrowM = clean.match(/^(.{6,140}?)\s*(?:->|=>|→)\s*(.{6,})$/);
    if (arrowM) {
        return { cue: arrowM[1].trim(), answer: arrowM[2].trim() };
    }
    const colonM = clean.match(/^([A-Za-z0-9 &/()'-]{4,60}):\s+(.{10,})$/);
    if (colonM) {
        return { cue: colonM[1].trim(), answer: colonM[2].trim() };
    }
    return { cue: '', answer: clean };
}
export function splitMatchedQuestionForCard(rawQ = '') {
    const clean = stripHtmlComments(String(rawQ || '')).replace(/\s+/g, ' ').trim();
    if (!clean)
        return { stem: '', inlineAnswer: '', front: '', back: '' };
    const arrowM = clean.match(/^(.{12,}?)\s*(?:→|->|=>)\s*([^(\n]+?)(\s*\(Options[^)]*\))?$/i);
    if (arrowM) {
        const stem = `${arrowM[1].trim()}${arrowM[3] ? ` ${arrowM[3].trim()}` : ''}`.trim();
        const inlineAnswer = arrowM[2].trim();
        if (stem.length >= 12 && inlineAnswer) {
            return { stem, inlineAnswer, front: stem, back: `Answer: ${inlineAnswer}` };
        }
    }
    const ansM = clean.match(/^(.{12,}?[?.)])\s*(?:\*{0,2})Answer\s*:\s*(.+)$/i);
    if (ansM) {
        const stem = ansM[1].trim();
        const inlineAnswer = ansM[2].trim();
        if (stem.length >= 12 && inlineAnswer) {
            return { stem, inlineAnswer, front: stem, back: `Answer: ${inlineAnswer}` };
        }
    }
    return { stem: clean, inlineAnswer: '', front: clean, back: '' };
}
export function buildKbRemediationFlashcards({ results = [], sectionExcerpts = {}, masteryDocs = [], radarTopic = '', subject = 'all-study', maxCards = 6, } = {}) {
    const cap = Math.max(1, Math.min(20, Number(maxCards) || 6));
    const hitList = Array.isArray(results) ? results : [];
    const docList = Array.isArray(masteryDocs) ? masteryDocs : [];
    const excerptsMap = sectionExcerpts && typeof sectionExcerpts === 'object' ? sectionExcerpts : {};
    const cards = [];
    const seenIds = new Set();
    const seenFronts = new Set();
    const resolveCardSubject = (candSubj, seedText = '') => {
        const raw = normalizeStudioSearchSubject(candSubj || subject || '');
        if (raw && raw !== 'all-study' && raw !== 'all')
            return raw;
        return inferSubjectFromText(seedText || radarTopic || '');
    };
    const pushCard = (card) => {
        if (cards.length >= cap)
            return;
        if (!card || !card.front || !card.back)
            return;
        const frontNorm = `${card.subject}::${card.front.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140)}`;
        if (seenIds.has(card.id) || seenFronts.has(frontNorm))
            return;
        seenIds.add(card.id);
        seenFronts.add(frontNorm);
        cards.push(card);
    };
    for (const mdDoc of docList) {
        if (cards.length >= cap)
            break;
        const extracted = extractMasteryCardsFromMarkdown(mdDoc?.markdown || '', mdDoc || {});
        for (const c of extracted) {
            const subj = resolveCardSubject(c.subject, `${c.topic} ${c.front}`);
            pushCard({
                ...c,
                id: `kbfc-${c.type || 'trap'}-${stableShortHash(`${c.topic}|${c.front}`)}`,
                subject: subj,
                subjectLabel: subjectLabel(subj),
                provenance: 'KB Mastery',
            });
            if (cards.length >= cap)
                break;
        }
    }
    for (let idx = 0; idx < hitList.length && cards.length < cap; idx++) {
        const r = hitList[idx];
        if (!r || typeof r !== 'object')
            continue;
        const hitKey = String(r.url || r.doc_id || r.relPath || r.topicKey || r.topic_key || `hit-${idx}`);
        const secRaw = excerptsMap[hitKey] ?? excerptsMap[r.url] ?? '';
        const secText = stripHtmlComments(typeof secRaw === 'string' ? secRaw : secRaw?.excerpt || secRaw?.text || '')
            .replace(/\r\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        const title = String(r.title || radarTopic || 'Study Concept').trim();
        const topicKey = String(r.topicKey || r.topic_key || '').trim();
        const subj = resolveCardSubject(r.subject, `${title} ${r.summary || ''} ${secText.slice(0, 200)}`);
        const subjLbl = subjectLabel(subj);
        const url = String(r.url || '').trim();
        const cleanSummary = stripHtmlComments(String(r.summary || '')).replace(/\s+/g, ' ').trim();
        const cleanHooks = (Array.isArray(r.hooks) ? r.hooks : [])
            .map((h) => stripHtmlComments(String(h || '')).replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        if (secText && (/##\s*2\./.test(secText) || /##\s*4\./.test(secText))) {
            const secMasteryCards = extractMasteryCardsFromMarkdown(secText, {
                subject: subj,
                topic_label: title,
                topic_key: topicKey,
                url,
            });
            for (const mc of secMasteryCards) {
                pushCard({
                    ...mc,
                    id: `kbfc-sec-${stableShortHash(`${title}|${mc.front}`)}`,
                    subject: subj,
                    subjectLabel: subjLbl,
                    provenance: 'KB Section',
                });
                if (cards.length >= cap)
                    break;
            }
        }
        const matchedQs = Array.isArray(r.matchedQuestions) ? r.matchedQuestions : [];
        for (const mq of matchedQs.slice(0, 2)) {
            if (cards.length >= cap)
                break;
            const rawQ = String(typeof mq === 'string' ? mq : mq?.q || '').trim();
            const { stem, inlineAnswer } = splitMatchedQuestionForCard(rawQ);
            if (stem.length < 12)
                continue;
            const backParts = [
                inlineAnswer ? `Answer: ${inlineAnswer}` : '',
                cleanHooks.length ? `Trigger / Hook: ${cleanHooks[0]}` : '',
                secText ? secText.slice(0, 400) : cleanSummary.slice(0, 340),
            ].filter(Boolean);
            const back = backParts.join('\n\n').trim() || `Review "${title}" in Project KB.`;
            pushCard({
                id: `kbfc-q-${stableShortHash(`${title}|${stem}`)}`,
                type: r.outcome === 'WEAK' ? 'mistake' : 'trap',
                typeLabel: 'KB Practice Q',
                subject: subj,
                subjectLabel: subjLbl,
                topic: radarTopic || title,
                topicKey,
                front: `Exam Drill (${title}): ${stem.slice(0, 240)}`,
                hint: cleanHooks[0] ? `Hook cue: ${cleanHooks[0].slice(0, 90)}` : `Source: ${r.category || 'KB'}`,
                back,
                trigger: inlineAnswer || cleanHooks[0] || '',
                provenance: r.category ? `KB · ${r.category}` : 'KB Retrieval',
                url,
            });
        }
        for (const h of cleanHooks.slice(0, 2)) {
            if (cards.length >= cap)
                break;
            const split = splitHookCueAndAnswer(h);
            if (!split)
                continue;
            const front = split.cue ? `5s Trigger (${title}): ${split.cue} → ?` : `KB Recall (${title}): What rule/trap applies here?`;
            const back = split.cue
                ? `${split.answer}${secText ? `\n\nContext: ${secText.slice(0, 320)}` : ''}`
                : `${split.answer}${secText ? `\n\nSection note: ${secText.slice(0, 320)}` : ''}`;
            const isTrap = /trap|fail|never|avoid|error|wrong/i.test(h);
            pushCard({
                id: `kbfc-hook-${stableShortHash(`${title}|${h}`)}`,
                type: isTrap ? 'trap' : 'habit',
                typeLabel: isTrap ? 'Active Trap' : '5-Second Trigger',
                subject: subj,
                subjectLabel: subjLbl,
                topic: radarTopic || title,
                topicKey,
                front,
                hint: split.cue ? `Category: ${r.category || title}` : `${title} (${r.category || 'KB'})`,
                back,
                trigger: split.answer.slice(0, 140),
                provenance: r.category ? `KB · ${r.category}` : 'KB Retrieval',
                url,
            });
        }
        const alreadyFromHit = cards.some(c => url && c.url === url);
        if (!alreadyFromHit && cards.length < cap && (secText || cleanSummary)) {
            const body = (secText || cleanSummary).slice(0, 480);
            const firstLine = body.split('\n').find(l => l.trim().length > 10)?.replace(/^#+\s*/, '').trim() || title;
            pushCard({
                id: `kbfc-sum-${stableShortHash(`${title}|${firstLine}`)}`,
                type: r.outcome === 'WEAK' ? 'mistake' : 'recall',
                typeLabel: r.outcome === 'WEAK' ? 'Weak Remediation' : 'KB Recall',
                subject: subj,
                subjectLabel: subjLbl,
                topic: radarTopic || title,
                topicKey,
                front: `Recall (${title}): State the core rule, boundary & exam shortcut for "${firstLine.slice(0, 110)}".`,
                hint: `Topic: ${radarTopic || title}${r.outcome ? ` · Outcome: ${r.outcome}` : ''}`,
                back: body,
                trigger: cleanHooks[0] || firstLine.slice(0, 110),
                provenance: r.category ? `KB · ${r.category}` : 'KB Retrieval',
                url,
            });
        }
    }
    return cards;
}
export function isTwinDrillSubject(rawSubject) {
    const s = String(rawSubject || '').trim().toLowerCase();
    if (!s)
        return false;
    if (/\b(english|verbal|reading|rc|grammar|vocabulary|cloze|parajumble|general\s*awareness|banking\s*awareness|current\s*affairs|descriptive|essay|letter|static\s*gk|\bga\b)\b/.test(s)) {
        return false;
    }
    return /\b(quant|quantitative|math|maths|di|data\s*interpretation|arithmetic|algebra|number\s*series|quadratic|simplification|approximation|percentage|ratio|mixture|alligation|profit|loss|interest|si|ci|tsd|time|speed|distance|work|pipe|boat|stream|probability|permutation|combination|mensuration|reasoning|puzzle|syllogism|inequality|seating|coding|blood\s*relation|direction|order|ranking|data\s*sufficiency)\b/.test(s);
}
function normalizeTwinSubject(rawSubject) {
    const s = String(rawSubject || '').trim().toLowerCase();
    if (/\b(reasoning|puzzle|syllogism|inequality|seating|blood\s*relation|direction|order|ranking)\b/.test(s))
        return 'reasoning';
    if (/\b(quant|quantitative|math|maths|di|data\s*interpretation|arithmetic|algebra|simplification|approximation|percentage|ratio|interest|mensuration|probability)\b/.test(s))
        return 'maths';
    return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';
}
export function buildTwinDrillKey({ subject, topic, }) {
    const normSubj = normalizeTwinSubject(subject);
    const normTopic = String(topic || 'practice')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 64) || 'practice';
    return `twin::${normSubj}::${normTopic}`;
}
export function safeEvalArithmeticExpression(rawExpr) {
    const normalized = String(rawExpr ?? '')
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/[−–—]/g, '-')
        .replace(/\*\*/g, '^')
        .replace(/(\d),(\d)/g, '$1$2')
        .trim();
    if (!normalized)
        return { ok: false, error: 'Expression is empty.' };
    if (normalized.length > 200)
        return { ok: false, error: 'Expression is too long (max 200 chars).' };
    if (/[^0-9.+\-*/%^()\s]/.test(normalized)) {
        return { ok: false, error: 'Expression contains unsupported characters or identifiers.' };
    }
    const tokens = [];
    let i = 0;
    while (i < normalized.length) {
        const ch = normalized[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        if (ch === '(') {
            tokens.push({ type: 'lp' });
            i += 1;
            continue;
        }
        if (ch === ')') {
            tokens.push({ type: 'rp' });
            i += 1;
            continue;
        }
        if ('+-*/%^'.includes(ch)) {
            tokens.push({ type: 'op', value: ch });
            i += 1;
            continue;
        }
        if ((ch >= '0' && ch <= '9') || ch === '.') {
            let j = i;
            let dots = 0;
            while (j < normalized.length && ((normalized[j] >= '0' && normalized[j] <= '9') || normalized[j] === '.')) {
                if (normalized[j] === '.')
                    dots += 1;
                j += 1;
            }
            const numStr = normalized.slice(i, j);
            if (dots > 1 || numStr === '.') {
                return { ok: false, error: `Invalid number "${numStr}".` };
            }
            const val = Number(numStr);
            if (!Number.isFinite(val))
                return { ok: false, error: `Non-finite number "${numStr}".` };
            tokens.push({ type: 'num', value: val });
            i = j;
            continue;
        }
        return { ok: false, error: `Unexpected character "${ch}".` };
    }
    if (!tokens.length)
        return { ok: false, error: 'Expression is empty.' };
    let pos = 0;
    let depth = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];
    const parseExpr = () => {
        depth += 1;
        if (depth > 24)
            throw new Error('Expression nesting too deep.');
        try {
            let left = parseTerm();
            while (peek()?.type === 'op' && peek().value === '+' || (peek()?.type === 'op' && peek().value === '-')) {
                const op = consume().value;
                const right = parseTerm();
                left = op === '+' ? left + right : left - right;
                if (!Number.isFinite(left))
                    throw new Error('Arithmetic overflow.');
            }
            return left;
        }
        finally {
            depth -= 1;
        }
    };
    const parseTerm = () => {
        let left = parseUnary();
        while (peek()?.type === 'op' && '*/%'.includes(peek().value)) {
            const op = consume().value;
            const right = parseUnary();
            if ((op === '/' || op === '%') && Math.abs(right) < 1e-12) {
                throw new Error('Division by zero.');
            }
            left = op === '*' ? left * right : op === '/' ? left / right : left % right;
            if (!Number.isFinite(left))
                throw new Error('Arithmetic overflow.');
        }
        return left;
    };
    const parseUnary = () => {
        if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
            const op = consume().value;
            const val = parseUnary();
            return op === '-' ? -val : val;
        }
        return parsePower();
    };
    const parsePower = () => {
        const base = parsePrimary();
        if (peek()?.type === 'op' && peek().value === '^') {
            consume();
            const exp = parseUnary();
            if (Math.abs(exp) > 1000)
                throw new Error('Exponent out of safe bounds.');
            const res = Math.pow(base, exp);
            if (!Number.isFinite(res))
                throw new Error('Result is not a finite number.');
            return res;
        }
        return base;
    };
    const parsePrimary = () => {
        const tok = peek();
        if (!tok)
            throw new Error('Unexpected end of expression.');
        if (tok.type === 'num') {
            consume();
            return tok.value;
        }
        if (tok.type === 'lp') {
            consume();
            const val = parseExpr();
            if (peek()?.type !== 'rp')
                throw new Error('Unbalanced parentheses.');
            consume();
            return val;
        }
        throw new Error('Unexpected token in expression.');
    };
    try {
        const value = parseExpr();
        if (pos < tokens.length)
            return { ok: false, error: 'Unexpected trailing tokens.' };
        if (!Number.isFinite(value))
            return { ok: false, error: 'Result is not finite.' };
        return { ok: true, value: Number(value.toFixed(10)) };
    }
    catch (err) {
        return { ok: false, error: String(err?.message || 'Failed to evaluate expression.') };
    }
}
export function verifyTwinDrillAnswer({ expression, claimedAnswer, tolerance = 1e-3, }) {
    const evalRes = safeEvalArithmeticExpression(expression);
    if (!evalRes.ok || evalRes.value === undefined) {
        return { verified: false, reason: evalRes.error || 'Could not evaluate expression.' };
    }
    const claimedStr = String(claimedAnswer ?? '')
        .trim()
        .replace(/[−–]/g, '-')
        .replace(/([+-]?)\s*[₹€£$]\s*/g, '$1')
        .replace(/,/g, '')
        .replace(/%$/, '')
        .trim();
    if (!claimedStr || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(claimedStr)) {
        return { verified: false, computed: evalRes.value, reason: 'Claimed answer must be a finite number.' };
    }
    const claimed = Number(claimedStr);
    if (!Number.isFinite(claimed)) {
        return { verified: false, computed: evalRes.value, reason: 'Claimed answer must be a finite number.' };
    }
    const delta = Math.abs(evalRes.value - claimed);
    const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 1e-3;
    return {
        verified: delta <= tol,
        computed: evalRes.value,
        claimed,
        delta: Number(delta.toFixed(8)),
        ...(delta > tol ? { reason: `Computed ${evalRes.value} != claimed ${claimed}` } : {}),
    };
}
export function buildTwinDrillPrompt(input = {}) {
    const subject = String(input?.subject || 'Quant').trim();
    const topic = String(input?.topic || input?.title || 'Problem Solving').trim();
    const promptText = String(input?.promptMarkdown || input?.prompt || '').trim().slice(0, 700);
    const picked = String(input?.picked || '').trim();
    const expected = String(input?.expected || '').trim();
    const misconception = String(input?.misconception || '').trim();
    const trigger = String(input?.trigger || '').trim();
    const error = String(input?.error || '').trim();
    const action = String(input?.action || '').trim();
    const trackTag = String(input?.trackTag || '').trim();
    return [
        `Generate 1 verified unspoiled isomorphic **Twin Drill** for my ${subject} — ${topic} mistake.`,
        promptText ? `\nOriginal Question:\n${promptText}` : '',
        picked && expected && picked !== expected ? `My miss: picked (${picked}), expected (${expected}).` : '',
        misconception ? `Specific distractor bug: ${misconception}` : '',
        error && !misconception ? `Error note: ${error}` : '',
        trigger ? `Target 5-second trigger: ${trigger}` : '',
        action && !trigger ? `Action focus: ${action}` : '',
        trackTag ? `Source tag: ${trackTag}` : '',
        '\nStrict Twin Drill protocol:',
        '1. Keep the exact mathematical/logical structure and trap, but change ALL numbers, names, and entities (no reused values).',
        '2. Verify the exact numeric/logical answer first using your calc/JS/Python tool (or explicit 1-line arithmetic expression) BEFORE asking — do NOT hallucinate answers.',
        '3. Present ONLY the unspoiled Twin Drill (no answer, no option letter, no derivation yet). Ask me to solve it cold.',
        '4. Only confirm "Twin Solved — Error Cleared" once I solve this twin correctly without hints.',
        '5. Keep the response concise (question + 1-line setup only) for fast grading and zero timeout.',
    ]
        .filter(Boolean)
        .join('\n');
}
export function applyTwinDrillEvent(store = {}, { subject, topic, status, trackTag = '', verifiedExpr = '', verifiedValue, nowIso, }) {
    const key = buildTwinDrillKey({ subject, topic });
    const ts = nowIso || new Date().toISOString();
    const prev = store?.[key];
    const next = { ...(store || {}) };
    const entry = {
        key,
        status,
        subject: String(subject || prev?.subject || 'Quant').trim(),
        topic: String(topic || prev?.topic || 'Practice').trim(),
        updatedAt: ts,
        attempts: (prev?.attempts || 0) + (status === 'pending' ? 1 : 0),
        ...(trackTag || prev?.trackTag ? { trackTag: trackTag || prev?.trackTag } : {}),
        ...(status === 'cleared'
            ? {
                clearedAt: ts,
                ...(verifiedExpr ? { verifiedExpr } : {}),
                ...(typeof verifiedValue === 'number' && Number.isFinite(verifiedValue) ? { verifiedValue } : {}),
            }
            : {}),
    };
    next[key] = entry;
    return { store: next, key, entry };
}
//# sourceMappingURL=studio-core.js.map