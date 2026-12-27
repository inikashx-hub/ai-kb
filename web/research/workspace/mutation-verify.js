/**
 * Pure runtime-agnostic Red->Green Reproduction & Coverage-Sliced Mutation Verification.
 *
 * Implements ideas from:
 *   - SWEPatchTest (arXiv:2610.18004): Joint Validation Rate (JVR) — a test must
 *     fail on the buggy base commit (baseRed), pass on the patched tree (patchGreen),
 *     and kill plausible wrong variants (mutantsKilled).
 *   - SWE-ABS (arXiv:2603.00520) & Probe to Generate (arXiv:2604.01518):
 *     Targeted mutation testing scoped strictly to changed hunks to expose weak/vacuous tests.
 *   - ReVeal (arXiv:2506.11442): Feeding surviving mutants back as structured guidance
 *     to co-evolve stronger tests and fixes over iterative turns.
 *
 * Zero Node.js or DOM dependencies — safe in browser, worker, and Node.
 */
export const DEFAULT_MAX_MUTANTS = 6;
export const DEFAULT_MIN_MUTATION_KILL_SCORE = 0.7;
const MUTABLE_CODE_EXT_RE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx|py|go|rs|java)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?\/spec|spec)\/|(?:\.|_)(?:test|spec)\.[^./]+$/i;
const NON_MUTABLE_LINE_RE = /^\s*(?:$|\/\/|\/\*|\*|\*\/|#|import\b|export\s+(?:type|interface|\*|\{)|from\s+['"]|package\s+|using\s+|console\.)/;
function isTestOrNonCodePath(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').trim();
    if (!clean)
        return true;
    if (!MUTABLE_CODE_EXT_RE.test(clean))
        return true;
    if (TEST_FILE_RE.test(clean))
        return true;
    return false;
}
/**
 * Parses a unified diff and returns a map of relative file path -> 1-indexed
 * added/modified line numbers (excluding test files and non-code assets).
 */
export function parseChangedAddedLinesFromDiff(diffText = '', opts = {}) {
    const raw = String(diffText || '');
    if (!raw.trim())
        return {};
    const includeTests = Boolean(opts.includeTests);
    const result = {};
    const lines = raw.split(/\r?\n/);
    let currentFile = '';
    let newLineNo = 0;
    let inHunk = false;
    for (const line of lines) {
        if (line.startsWith('+++ ')) {
            const target = line.slice(4).trim();
            if (target === '/dev/null') {
                currentFile = '';
            }
            else {
                const cleaned = target.replace(/^b\//, '').replace(/\\/g, '/');
                currentFile = !includeTests && isTestOrNonCodePath(cleaned) ? '' : cleaned;
            }
            inHunk = false;
            continue;
        }
        const hunkMatch = line.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
        if (hunkMatch) {
            newLineNo = Number(hunkMatch[1]) || 1;
            inHunk = true;
            continue;
        }
        if (!inHunk || !currentFile)
            continue;
        if (line.startsWith('+') && !line.startsWith('+++')) {
            const bucket = result[currentFile] || [];
            if (!bucket.includes(newLineNo))
                bucket.push(newLineNo);
            result[currentFile] = bucket;
            newLineNo += 1;
        }
        else if (line.startsWith('-') && !line.startsWith('---')) {
            // Deletion does not advance new-file line counter
        }
        else if (line.startsWith('\\')) {
            // "\ No newline at end of file"
        }
        else {
            newLineNo += 1;
        }
    }
    return result;
}
/**
 * Masks string literal contents with spaces (preserving string length) so regex
 * mutation operators never accidentally rewrite text inside quotes.
 */
function maskStringLiterals(line) {
    let out = '';
    let i = 0;
    while (i < line.length) {
        const ch = line[i];
        if (ch === '"' || ch === "'" || ch === '`') {
            const quote = ch;
            out += ch;
            i += 1;
            while (i < line.length && line[i] !== quote) {
                if (line[i] === '\\' && i + 1 < line.length) {
                    out += '  ';
                    i += 2;
                    continue;
                }
                out += ' ';
                i += 1;
            }
            if (i < line.length) {
                out += line[i];
                i += 1;
            }
            continue;
        }
        // Stop masking at trailing line comment
        if (ch === '/' && line[i + 1] === '/') {
            out += ' '.repeat(line.length - i);
            break;
        }
        out += ch;
        i += 1;
    }
    return out;
}
function replaceAt(src, index, len, replacement) {
    return src.slice(0, index) + replacement + src.slice(index + len);
}
function proposeMutationsForLine(line) {
    if (NON_MUTABLE_LINE_RE.test(line))
        return [];
    const trimmed = line.trim();
    // Avoid mutating type-only annotations or closing braces
    if (trimmed.length < 4 || /^(?:type|interface|readonly)\s+/.test(trimmed))
        return [];
    const masked = maskStringLiterals(line);
    const candidates = [];
    // 1. Comparison negation (highest signal operator)
    const cmpPairs = [
        [/!==/, '===', 'flip !== to ==='],
        [/===/, '!==', 'flip === to !=='],
        [/!=/, '==', 'flip != to =='],
        [/(?<![=!<>])==(?!=)/, '!=', 'flip == to !='],
        [/>=/, '<', 'flip >= to <'],
        [/<=/, '>', 'flip <= to >'],
        [/(?<![=<>\-])>(?![=>])/, '<=', 'flip > to <='],
        [/(?<!<)<(?![<=])/, '>=', 'flip < to >='],
    ];
    for (const [re, repl, desc] of cmpPairs) {
        const m = masked.match(re);
        if (m && m.index !== undefined) {
            candidates.push({
                operator: 'cond_negate',
                mutatedLine: replaceAt(line, m.index, m[0].length, repl),
                description: desc,
            });
            break;
        }
    }
    // 2. Logical connector flip (&& <-> ||)
    const logMatch = masked.match(/&&|\|\|/);
    if (logMatch && logMatch.index !== undefined) {
        const repl = logMatch[0] === '&&' ? '||' : '&&';
        candidates.push({
            operator: 'logical_flip',
            mutatedLine: replaceAt(line, logMatch.index, 2, repl),
            description: `flip ${logMatch[0]} to ${repl}`,
        });
    }
    // 3. Guard inversion on simple `if (cond)` statements
    const guardMatch = masked.match(/\bif\s*\(\s*(!?)(?!\s*$)([A-Za-z_$][A-Za-z0-9_$.]*)\s*\)/);
    if (guardMatch && guardMatch.index !== undefined) {
        const full = guardMatch[0];
        const hasBang = guardMatch[1] === '!';
        const expr = guardMatch[2];
        const replacement = hasBang ? `if (${expr})` : `if (!${expr})`;
        candidates.push({
            operator: 'guard_invert',
            mutatedLine: replaceAt(line, guardMatch.index, full.length, replacement),
            description: `invert guard condition for ${expr}`,
        });
    }
    // 4. Boundary shift on integer comparisons or return constants
    const cmpNumMatch = masked.match(/(?:>=|<=|>|<|===|!==)\s*(\d+)(?![.\d])/);
    if (cmpNumMatch && cmpNumMatch.index !== undefined) {
        const numStr = cmpNumMatch[1];
        const numVal = Number(numStr);
        const numIdx = cmpNumMatch.index + cmpNumMatch[0].lastIndexOf(numStr);
        if (Number.isFinite(numVal) && numVal >= 0 && numVal <= 10000) {
            const shifted = String(numVal + 1);
            candidates.push({
                operator: 'boundary_shift',
                mutatedLine: replaceAt(line, numIdx, numStr.length, shifted),
                description: `shift boundary ${numVal} -> ${shifted}`,
            });
        }
    }
    else {
        const retNumMatch = masked.match(/\breturn\s+(-?\d+)(?![.\d])/);
        if (retNumMatch && retNumMatch.index !== undefined) {
            const numStr = retNumMatch[1];
            const numVal = Number(numStr);
            const numIdx = retNumMatch.index + retNumMatch[0].lastIndexOf(numStr);
            if (Number.isFinite(numVal) && Math.abs(numVal) <= 10000) {
                const shifted = String(numVal + 1);
                candidates.push({
                    operator: 'boundary_shift',
                    mutatedLine: replaceAt(line, numIdx, numStr.length, shifted),
                    description: `shift return literal ${numVal} -> ${shifted}`,
                });
            }
        }
    }
    // 5. Boolean literal flip in return / assignment / comparison contexts
    const boolMatch = masked.match(/\b(return\s+|[:=]\s*)(true|false)\b/);
    if (boolMatch && boolMatch.index !== undefined) {
        const lit = boolMatch[2];
        const repl = lit === 'true' ? 'false' : 'true';
        const litIdx = boolMatch.index + boolMatch[1].length;
        candidates.push({
            operator: 'bool_flip',
            mutatedLine: replaceAt(line, litIdx, lit.length, repl),
            description: `flip boolean ${lit} -> ${repl}`,
        });
    }
    // 6. Simple arithmetic swap (+ <-> -, avoiding ++/-- and unary signs)
    const arithMatch = masked.match(/([A-Za-z0-9_)\]]\s+)([+\-])(\s+[A-Za-z0-9_(\[])/);
    if (arithMatch && arithMatch.index !== undefined) {
        const op = arithMatch[2];
        const repl = op === '+' ? '-' : '+';
        const opIdx = arithMatch.index + arithMatch[1].length;
        candidates.push({
            operator: 'arith_swap',
            mutatedLine: replaceAt(line, opIdx, 1, repl),
            description: `swap arithmetic ${op} -> ${repl}`,
        });
    }
    return candidates;
}
/**
 * Generates bounded, syntax-safe hunk mutants restricted strictly to changed lines
 * in non-test source files (coverage-sliced mutation testing).
 */
export function generateHunkMutants(fileContents, changedLinesByFile, opts = {}) {
    const maxMutants = Math.max(1, Math.min(20, Math.floor(Number(opts.maxMutants) || DEFAULT_MAX_MUTANTS)));
    const maxPerFile = Math.max(1, Math.min(10, Math.floor(Number(opts.maxPerFile) || Math.ceil(maxMutants / 1))));
    const isReadonlyMap = (v) => typeof v.get === 'function' && v instanceof Map;
    const readContent = (relPath) => {
        if (isReadonlyMap(fileContents))
            return fileContents.get(relPath);
        return Object.prototype.hasOwnProperty.call(fileContents, relPath) ? fileContents[relPath] : undefined;
    };
    // Collect per-file candidate pools first so we round-robin across files for diverse coverage
    const pools = [];
    const seenKeys = new Set();
    for (const [rawPath, lineList] of Object.entries(changedLinesByFile || {})) {
        const relPath = String(rawPath || '').replace(/\\/g, '/').trim();
        if (isTestOrNonCodePath(relPath))
            continue;
        const content = readContent(relPath);
        if (typeof content !== 'string' || !content)
            continue;
        const lines = content.split(/\r?\n/);
        const pool = [];
        for (const rawLineNo of Array.isArray(lineList) ? lineList : []) {
            const lineNo = Math.floor(Number(rawLineNo));
            if (!Number.isFinite(lineNo) || lineNo < 1 || lineNo > lines.length)
                continue;
            const origLine = lines[lineNo - 1];
            const candidates = proposeMutationsForLine(origLine);
            for (const cand of candidates) {
                if (cand.mutatedLine === origLine)
                    continue;
                const key = `${relPath}|${lineNo}|${cand.operator}|${cand.mutatedLine}`;
                if (seenKeys.has(key))
                    continue;
                seenKeys.add(key);
                pool.push({
                    id: `mut_${pools.length + 1}_${pool.length + 1}_L${lineNo}`,
                    path: relPath,
                    line: lineNo,
                    operator: cand.operator,
                    originalLine: origLine,
                    mutatedLine: cand.mutatedLine,
                    description: cand.description,
                });
                if (pool.length >= maxPerFile)
                    break;
            }
            if (pool.length >= maxPerFile)
                break;
        }
        if (pool.length > 0)
            pools.push(pool);
    }
    // Round-robin pick across files to maximize coverage across touched modules
    const selected = [];
    let round = 0;
    let progressed = true;
    while (selected.length < maxMutants && progressed) {
        progressed = false;
        for (const pool of pools) {
            if (round < pool.length) {
                selected.push(pool[round]);
                progressed = true;
                if (selected.length >= maxMutants)
                    break;
            }
        }
        round += 1;
    }
    return selected;
}
/**
 * Applies a single HunkMutant to its source file text.
 * Returns null if the target line no longer matches (fail-safe).
 */
export function applyHunkMutantToText(sourceText, mutant) {
    const lines = String(sourceText ?? '').split(/\r?\n/);
    const idx = mutant.line - 1;
    if (idx < 0 || idx >= lines.length)
        return null;
    if (lines[idx] !== mutant.originalLine)
        return null;
    lines[idx] = mutant.mutatedLine;
    return lines.join('\n');
}
/**
 * Aggregates mutant execution results into a MutationKillReport with vacuous-test detection.
 */
export function computeMutationKillReport(results, opts = {}) {
    const minKillScore = Math.max(0, Math.min(1, opts.minKillScore ?? DEFAULT_MIN_MUTATION_KILL_SCORE));
    if (opts.skipped) {
        return {
            ok: true,
            skipped: true,
            skippedReason: opts.skippedReason || 'Mutation verification skipped.',
            totalGenerated: Number(opts.totalGenerated || 0),
            totalExecuted: 0,
            killedCount: 0,
            survivedCount: 0,
            timeoutCount: 0,
            errorCount: 0,
            killScore: 1,
            minKillScore,
            passed: true,
            vacuousTestWarning: false,
            survivingMutants: [],
            results: [],
            summary: `Mutation check skipped: ${opts.skippedReason || 'no executable mutants'}`,
        };
    }
    const list = Array.isArray(results) ? results.slice() : [];
    let killedCount = 0;
    let survivedCount = 0;
    let timeoutCount = 0;
    let errorCount = 0;
    const survivingMutants = [];
    for (const r of list) {
        if (r.status === 'killed')
            killedCount += 1;
        else if (r.status === 'survived') {
            survivedCount += 1;
            survivingMutants.push(r);
        }
        else if (r.status === 'timeout') {
            // Timeouts indicate the mutant hung/diverged under tests (counted as killed-equivalent guard)
            timeoutCount += 1;
        }
        else {
            errorCount += 1;
        }
    }
    const denominator = killedCount + survivedCount + timeoutCount;
    const killScore = denominator > 0
        ? Math.round(((killedCount + timeoutCount) / denominator) * 1000) / 1000
        : 1;
    const passed = denominator === 0 ? true : killScore >= minKillScore;
    const vacuousTestWarning = Boolean(opts.testsPassed !== false && denominator > 0 && killedCount + timeoutCount === 0 && survivedCount > 0);
    const summary = denominator === 0
        ? `No valid mutants executed (${errorCount} skipped/error).`
        : vacuousTestWarning
            ? `Vacuous test warning: 0/${denominator} hunk mutants killed (all ${survivedCount} survived).`
            : `Mutation kill score: ${killedCount + timeoutCount}/${denominator} (${Math.round(killScore * 100)}%, threshold ${Math.round(minKillScore * 100)}%).`;
    return {
        ok: true,
        skipped: false,
        totalGenerated: Math.max(list.length, Number(opts.totalGenerated || 0)),
        totalExecuted: list.length,
        killedCount,
        survivedCount,
        timeoutCount,
        errorCount,
        killScore,
        minKillScore,
        passed,
        vacuousTestWarning,
        survivingMutants,
        results: list,
        summary,
    };
}
/**
 * Evaluates Joint Validation Rate (JVR, SWEPatchTest arXiv:2610.18004):
 *   1. baseRed: reproduction test must fail on the buggy pre-patch commit.
 *   2. patchGreen: reproduction test must pass on the patched worktree.
 *   3. mutantsKilled: mutation suite meets kill threshold on changed hunks.
 */
export function evaluateJointValidation(input = {}) {
    const cmd = String(input.reproTestCommand || '').trim();
    const baseRed = input.baseRedRan ? Number(input.baseExitCode ?? 1) !== 0 : null;
    const patchGreen = input.patchGreenRan ? Number(input.patchExitCode ?? 1) === 0 : null;
    const mut = input.mutationReport && !input.mutationReport.skipped ? input.mutationReport : null;
    const mutantsKilled = mut ? mut.passed : null;
    const mutationKillScore = mut ? mut.killScore : null;
    const vacuousTestWarning = Boolean(mut?.vacuousTestWarning);
    const checks = [];
    if (baseRed !== null)
        checks.push(baseRed);
    if (patchGreen !== null)
        checks.push(patchGreen);
    if (mutantsKilled !== null)
        checks.push(mutantsKilled);
    if (checks.length === 0) {
        return {
            status: 'skipped',
            passed: true,
            jointValidationRate: 1,
            baseRed: null,
            patchGreen: null,
            mutantsKilled: null,
            mutationKillScore: null,
            vacuousTestWarning: false,
            reproTestCommand: cmd,
            feedback: [],
            summary: 'Joint validation skipped (no reproTestCommand or mutation check requested).',
        };
    }
    const passedChecks = checks.filter(Boolean).length;
    const jointValidationRate = Math.round((passedChecks / checks.length) * 1000) / 1000;
    const feedback = [];
    if (baseRed === false) {
        feedback.push('Reproduction test already PASSED on the pre-patch base commit — strengthen it to fail on the original bug.');
    }
    if (patchGreen === false) {
        feedback.push(`Reproduction test FAILED on the patched worktree (exit ${input.patchExitCode ?? 1}) — patch does not resolve the bug.`);
    }
    if (mut && mut.survivedCount > 0) {
        for (const s of mut.survivingMutants.slice(0, 5)) {
            feedback.push(`Surviving mutant ${s.path}:${s.line} (${s.operator}: ${s.description}) — add an assertion that fails if this line changes.`);
        }
    }
    let status = 'pass';
    if (patchGreen === false)
        status = 'patch_failed';
    else if (baseRed === false)
        status = 'not_reproduced';
    else if (mutantsKilled === false || vacuousTestWarning)
        status = 'weak_tests';
    const passed = status === 'pass';
    const summary = [
        `JVR ${Math.round(jointValidationRate * 100)}% (${status})`,
        baseRed !== null ? `baseRed=${baseRed ? 'ok' : 'FAIL'}` : '',
        patchGreen !== null ? `patchGreen=${patchGreen ? 'ok' : 'FAIL'}` : '',
        mut !== null ? `mutants=${mut.killedCount + mut.timeoutCount}/${mut.killedCount + mut.survivedCount + mut.timeoutCount}` : '',
    ]
        .filter(Boolean)
        .join(' · ');
    return {
        status,
        passed,
        jointValidationRate,
        baseRed,
        patchGreen,
        mutantsKilled,
        mutationKillScore,
        vacuousTestWarning,
        reproTestCommand: cmd,
        feedback,
        summary,
    };
}
/**
 * Formats a concise ReVeal-style (arXiv:2506.11442) refinement prompt block
 * guiding the coding agent to harden its tests against surviving hunk mutants.
 */
export function buildRevealTestRefinementPrompt(jvr, mutationReport) {
    const lines = [];
    if (jvr.status === 'skipped' || jvr.passed)
        return '';
    lines.push(`### Verification Hardening Required (${jvr.summary})`);
    if (jvr.baseRed === false) {
        lines.push('- Your reproduction test passed on the unpatched base commit. Update it so it deterministically fails before the fix (red) and passes after the fix (green).');
    }
    if (jvr.patchGreen === false) {
        lines.push('- Your reproduction test still fails on the patched worktree. Fix the root cause before finishing.');
    }
    const survivors = mutationReport?.survivingMutants || [];
    if (survivors.length > 0) {
        lines.push('- Surviving hunk mutants (tests passed even after breaking these lines):');
        for (const m of survivors.slice(0, 6)) {
            lines.push(`  - \`${m.path}:${m.line}\` [${m.operator}] ${m.description}: \`${m.originalLine.trim()}\` -> \`${m.mutatedLine.trim()}\``);
        }
        lines.push('- Add targeted assertions exercising those branches and boundary values so every mutant is killed.');
    }
    return lines.join('\n');
}
//# sourceMappingURL=mutation-verify.js.map