export function minifyStudyInlineCss(rawCss) {
    const src = String(rawCss || '');
    const chunks = [];
    let lastCh = '';
    let quote = '';
    let inComment = false;
    let pendingSpace = false;
    let parenDepth = 0;
    let curRuleHeader = '';
    const blockStack = [];
    const push = (s) => {
        if (!s)
            return;
        chunks.push(s);
        lastCh = s[s.length - 1];
    };
    for (let i = 0; i < src.length; i += 1) {
        const ch = src[i];
        const next = src[i + 1] || '';
        if (inComment) {
            if (ch === '*' && next === '/') {
                inComment = false;
                i += 1;
            }
            continue;
        }
        if (quote) {
            push(ch);
            if (ch === '\\' && next) {
                push(next);
                i += 1;
            }
            else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            inComment = true;
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            if (pendingSpace && lastCh && !/[{}:;,>]/.test(lastCh))
                push(' ');
            pendingSpace = false;
            quote = ch;
            push(ch);
            continue;
        }
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
            pendingSpace = true;
            continue;
        }
        if (ch === '(') {
            if (pendingSpace && lastCh && !/[{}:;,>(]/.test(lastCh))
                push(' ');
            pendingSpace = false;
            parenDepth += 1;
            curRuleHeader += ch;
            push(ch);
            continue;
        }
        if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1);
            pendingSpace = false;
            curRuleHeader += ch;
            push(ch);
            continue;
        }
        if (ch === '{') {
            const hdr = curRuleHeader.trim().toLowerCase();
            const isAtGroup = /^@(?:media|supports|container|layer|document|scope|starting-style|-webkit-keyframes|-moz-keyframes|keyframes)\b/.test(hdr);
            blockStack.push(isAtGroup ? 'at_group' : 'decl');
            curRuleHeader = '';
            pendingSpace = false;
            push(ch);
            continue;
        }
        if (ch === '}') {
            blockStack.pop();
            curRuleHeader = '';
            pendingSpace = false;
            push(ch);
            continue;
        }
        if (ch === ':') {
            const currentBlock = blockStack[blockStack.length - 1];
            const inSelectorCtx = parenDepth === 0 && currentBlock !== 'decl';
            if (inSelectorCtx && pendingSpace && lastCh && !/[{}:;,>~\s+]/.test(lastCh)) {
                push(' ');
            }
            pendingSpace = false;
            curRuleHeader += ch;
            push(ch);
            continue;
        }
        if (ch === ';' || ch === ',' || ch === '>') {
            if (ch === ';')
                curRuleHeader = '';
            else
                curRuleHeader += ch;
            pendingSpace = false;
            push(ch);
            continue;
        }
        if (pendingSpace && lastCh && !/[{}:;,>]/.test(lastCh)) {
            push(' ');
            curRuleHeader += ' ';
        }
        pendingSpace = false;
        curRuleHeader += ch;
        push(ch);
    }
    return chunks.join('').replace(/;}/g, '}').trim();
}
export function minifyStudyInlineJs(rawJs) {
    const src = String(rawJs || '');
    const n = src.length;
    const chunks = [];
    let lastCh = '';
    let i = 0;
    let lastNonWs = '';
    let lastWord = '';
    let curWord = '';
    let pendingSpace = false;
    let pendingNewline = false;
    const emit = (s) => {
        if (!s)
            return;
        chunks.push(s);
        lastCh = s[s.length - 1];
    };
    const isIdentChar = (c) => {
        if (!c)
            return false;
        const code = c.charCodeAt(0);
        return ((code >= 97 && code <= 122) ||
            (code >= 65 && code <= 90) ||
            (code >= 48 && code <= 57) ||
            code === 95 ||
            code === 36);
    };
    const regexPrevTokens = new Set(['', '=', '(', '[', ',', ';', ':', '!', '&', '|', '?', '{', '}', '~', '^', '+', '-', '*', '%', '<', '>']);
    const regexPrevWords = new Set(['return', 'typeof', 'case', 'in', 'of', 'throw', 'else', 'do', 'void', 'delete']);
    const parenRegexWords = new Set(['if', 'while', 'for', 'with']);
    const noSpaceAround = new Set(['{', '}', ')', '[', ']', ';', ':', '?', '&', '|', '<', '>', '!', '*', '%']);
    const parenStack = [];
    let lastCloseParenOpensRegex = false;
    while (i < n) {
        const ch = src[i];
        const next = src[i + 1] || '';
        if (ch === '/' && next === '/') {
            i += 2;
            while (i < n && src[i] !== '\n')
                i += 1;
            curWord = '';
            pendingNewline = true;
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < n && !(src[i] === '*' && src[i + 1] === '/'))
                i += 1;
            i += 2;
            curWord = '';
            pendingSpace = true;
            continue;
        }
        if (ch === '`') {
            if (pendingNewline && lastCh && lastCh !== '\n')
                emit('\n');
            else if (pendingSpace && lastCh && !noSpaceAround.has(lastCh) && lastCh !== '\n')
                emit(' ');
            pendingSpace = false;
            pendingNewline = false;
            const start = i;
            i += 1;
            let exprDepth = 0;
            while (i < n) {
                const tc = src[i];
                const tn = src[i + 1] || '';
                i += 1;
                if (tc === '\\' && i < n) {
                    i += 1;
                }
                else if (exprDepth === 0 && tc === '$' && tn === '{') {
                    exprDepth = 1;
                    i += 1;
                }
                else if (exprDepth > 0) {
                    if (tc === '{')
                        exprDepth += 1;
                    else if (tc === '}')
                        exprDepth -= 1;
                }
                else if (tc === '`') {
                    break;
                }
            }
            emit(src.slice(start, i));
            lastNonWs = '`';
            lastWord = '';
            curWord = '';
            lastCloseParenOpensRegex = false;
            continue;
        }
        if (ch === '"' || ch === "'") {
            if (pendingNewline && lastCh && lastCh !== '\n')
                emit('\n');
            else if (pendingSpace && lastCh && !noSpaceAround.has(lastCh) && lastCh !== '\n')
                emit(' ');
            pendingSpace = false;
            pendingNewline = false;
            const q = ch;
            const start = i;
            i += 1;
            while (i < n) {
                const sc = src[i];
                i += 1;
                if (sc === '\\' && i < n) {
                    i += 1;
                }
                else if (sc === q) {
                    break;
                }
            }
            emit(src.slice(start, i));
            lastNonWs = q;
            lastWord = '';
            curWord = '';
            lastCloseParenOpensRegex = false;
            continue;
        }
        if (ch === '/' && (regexPrevTokens.has(lastNonWs) || regexPrevWords.has(lastWord) || (lastNonWs === ')' && lastCloseParenOpensRegex))) {
            if (pendingNewline && lastCh && lastCh !== '\n')
                emit('\n');
            else if (pendingSpace && lastCh && !noSpaceAround.has(lastCh) && lastCh !== '\n')
                emit(' ');
            pendingSpace = false;
            pendingNewline = false;
            const start = i;
            i += 1;
            let inClass = false;
            while (i < n) {
                const rc = src[i];
                i += 1;
                if (rc === '\\' && i < n) {
                    i += 1;
                }
                else if (rc === '[') {
                    inClass = true;
                }
                else if (rc === ']' && inClass) {
                    inClass = false;
                }
                else if (rc === '/' && !inClass) {
                    break;
                }
                else if (rc === '\n') {
                    break;
                }
            }
            while (i < n && ((src.charCodeAt(i) >= 97 && src.charCodeAt(i) <= 122) || (src.charCodeAt(i) >= 65 && src.charCodeAt(i) <= 90))) {
                i += 1;
            }
            emit(src.slice(start, i));
            lastNonWs = '/';
            lastWord = '';
            curWord = '';
            continue;
        }
        if (ch === '\r' || ch === '\n') {
            if (curWord) {
                lastWord = curWord;
                curWord = '';
            }
            if (lastCh && lastCh !== '{' && lastCh !== ';' && lastCh !== ',' && lastCh !== '(' && lastCh !== '[') {
                pendingNewline = true;
            }
            pendingSpace = false;
            i += 1;
            continue;
        }
        if (ch === ' ' || ch === '\t') {
            if (curWord) {
                lastWord = curWord;
                curWord = '';
            }
            pendingSpace = true;
            i += 1;
            continue;
        }
        if (noSpaceAround.has(ch)) {
            if (pendingNewline && lastCh && !noSpaceAround.has(lastCh) && ch !== '{' && ch !== '}' && ch !== ')' && ch !== ']' && ch !== ';' && ch !== ',') {
                emit('\n');
            }
            pendingSpace = false;
            pendingNewline = false;
            emit(ch);
            if (ch === ')') {
                const openerWord = parenStack.pop() || '';
                lastCloseParenOpensRegex = parenRegexWords.has(openerWord);
            }
            else {
                lastCloseParenOpensRegex = false;
            }
            if (curWord) {
                lastWord = curWord;
                curWord = '';
            }
            else if (!isIdentChar(ch)) {
                lastWord = '';
            }
            lastNonWs = ch;
            i += 1;
            continue;
        }
        if (pendingNewline && lastCh && lastCh !== '\n') {
            emit('\n');
        }
        else if (pendingSpace && lastCh && lastCh !== '\n' && lastCh !== '(') {
            const needSpace = (isIdentChar(lastCh) && isIdentChar(ch)) ||
                (lastCh === '+' && ch === '+') ||
                (lastCh === '-' && ch === '-') ||
                (lastCh === '/' && ch === '/') ||
                lastCh === ',' ||
                lastCh === '=' ||
                ch === '=' ||
                (isIdentChar(lastCh) && ch === '(') ||
                (lastCh === ')' && isIdentChar(ch));
            if (needSpace || (!noSpaceAround.has(lastCh) && (ch === '+' || ch === '-' || ch === '/'))) {
                emit(' ');
            }
        }
        pendingSpace = false;
        pendingNewline = false;
        if (ch === '(') {
            parenStack.push(curWord || lastWord);
        }
        lastCloseParenOpensRegex = false;
        emit(ch);
        if (isIdentChar(ch)) {
            curWord += ch;
            lastWord = curWord;
        }
        else {
            if (curWord)
                lastWord = curWord;
            else
                lastWord = '';
            curWord = '';
        }
        lastNonWs = ch;
        i += 1;
    }
    return chunks.join('').trim();
}
//# sourceMappingURL=mcp-study-ui-minify.js.map