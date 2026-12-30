/**
 * Delta Residue Attribution (DRA) & Safe Hunk Pruning (pure logic, zero Node/DOM globals).
 *
 * Groups unified git diff hunks by file and function scope, flags:
 *   - debug_code: leftover console.log/debug/trace, debugger, print/pdb/TODO(debug)
 *   - speculative_fallback: silent empty catch, broad fallback chains, "just in case" guards
 *   - unrelated_refactor: out-of-scope edits, formatting-only or comment-only churn
 *
 * Also supports exact fail-closed hunk reversion inside file contents so unneeded
 * residue hunks can be cleanly reverted (in descending line order) before re-testing.
 */

export type DraCategory =
  | 'core'
  | 'debug_code'
  | 'speculative_fallback'
  | 'unrelated_refactor';

export type DraSeverity = 'none' | 'low' | 'medium' | 'high';

export interface ParsedDiffHunk {
  hunkId: string;
  filePath: string;
  fileHeader: string;
  functionScope: string;
  headerLine: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  rawLines: string[];
  addedLines: string[];
  removedLines: string[];
  contextLines: string[];
  rawHunk: string;
  isNewFile: boolean;
  isDeletedFile: boolean;
}

export interface ClassifiedDiffHunk extends ParsedDiffHunk {
  category: DraCategory;
  flagged: boolean;
  severity: DraSeverity;
  confidence: number;
  reasons: string[];
  autoRevertRecommended: boolean;
}

export interface DraFunctionGroup {
  functionScope: string;
  hunkCount: number;
  flaggedCount: number;
  autoRevertCount: number;
  additions: number;
  deletions: number;
  categories: Record<DraCategory, number>;
  hunkIds: string[];
}

export interface DraFileGroup {
  filePath: string;
  hunkCount: number;
  flaggedCount: number;
  autoRevertCount: number;
  additions: number;
  deletions: number;
  functions: DraFunctionGroup[];
}

export interface DraReport {
  ok: boolean;
  totalHunks: number;
  coreHunks: number;
  flaggedHunks: number;
  autoRevertCandidateIds: string[];
  byCategory: Record<DraCategory, number>;
  totalAdditions: number;
  totalDeletions: number;
  flaggedAdditions: number;
  flaggedDeletions: number;
  churnRatio: number;
  groups: DraFileGroup[];
  hunks: ClassifiedDiffHunk[];
  summary: string;
}

export interface AnalyzeDraOptions {
  originalRequest?: string;
  targetFiles?: readonly string[];
  allowedSymbols?: readonly string[];
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(?:\s*(.*))?$/;

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|\.(?:test|spec)\.py$/i;

const DEBUG_CODE_PATTERNS: Array<{ re: RegExp; label: string; severity: DraSeverity }> = [
  { re: /\bconsole\.(?:log|debug|trace|dir|time|timeEnd)\s*\(/, label: 'leftover console debug statement', severity: 'high' },
  { re: /(?:^|[;\s])debugger\s*;?/, label: 'leftover debugger statement', severity: 'high' },
  { re: /\bpdb\.set_trace\s*\(|\bbreakpoint\s*\(/, label: 'leftover Python debugger breakpoint', severity: 'high' },
  { re: /\bbinding\.pry\b/, label: 'leftover Ruby pry breakpoint', severity: 'high' },
  { re: /\bprint\s*\(\s*['"](?:DEBUG|TRACE|TMP|TEMP|HERE)\b/i, label: 'leftover debug print statement', severity: 'high' },
  { re: /\bfmt\.Print(?:ln|f)?\s*\(\s*['"](?:DEBUG|TRACE|TMP|HERE)\b/i, label: 'leftover Go debug print', severity: 'high' },
  { re: /\/\/\s*(?:TEMP|TMP|DEBUG|HACK)\b|#\s*(?:TEMP|TMP|DEBUG|HACK)\b|TODO\s*\(\s*(?:debug|tmp|temp|remove)\s*\)/i, label: 'temporary debug marker comment', severity: 'medium' },
];

const SPECULATIVE_FALLBACK_PATTERNS: Array<{ re: RegExp; label: string; severity: DraSeverity }> = [
  { re: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/, label: 'silent empty catch block', severity: 'high' },
  { re: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*return\s+(?:null|undefined|\{\}|\[\]|''|""|false)\s*;?\s*\}/, label: 'silent catch returning speculative default', severity: 'medium' },
  { re: /\/\/\s*(?:just in case|speculative|defensive fallback|temporary fallback|fallback hack)\b/i, label: 'commented speculative fallback', severity: 'medium' },
  { re: /\bexcept\s*(?:Exception|BaseException)?\s*:\s*pass\b/, label: 'silent Python except: pass fallback', severity: 'high' },
  { re: /\|\|\s*\{\s*\}\s*\|\|\s*\{\s*\}|\?\?\s*\{\s*\}\s*\?\?\s*\{\s*\}/, label: 'chained speculative object fallback', severity: 'low' },
];

const COMMENT_ONLY_LINE_RE = /^\s*(?:\/\/.*|\/\*.*\*\/|\*.*|#.*|<!--.*-->)\s*$/;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
  'what', 'which', 'will', 'should', 'must', 'make', 'sure', 'have', 'been',
  'only', 'also', 'more', 'than', 'then', 'code', 'file', 'files', 'fix', 'bug',
  'add', 'update', 'change', 'changes', 'use', 'using', 'not', 'all', 'any',
]);

const PATH_STOPWORD_RE = /^(?:src|lib|app|pkg|web|server|dist|internal|index|main)$/;

function normalizePath(p: unknown): string {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '').trim();
}

function stableShortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

function tokenizeKeywords(text: unknown): Set<string> {
  const out = new Set<string>();
  const matches = String(text || '').toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) || [];
  for (const tok of matches) {
    if (!STOPWORDS.has(tok)) out.add(tok);
    if (out.size >= 80) break;
  }
  return out;
}

function extractFunctionScope(headerContext: string, contextLines: readonly string[], addedLines: readonly string[]): string {
  const ctx = String(headerContext || '').trim();
  if (ctx) {
    const fnMatch = ctx.match(/(?:function|class|def|fn|func|interface|type)\s+([A-Za-z0-9_$]+)/);
    if (fnMatch) return fnMatch[1];
    const arrowMatch = ctx.match(/(?:const|let|var|export\s+const)\s+([A-Za-z0-9_$]+)\s*=/);
    if (arrowMatch) return arrowMatch[1];
    const methodMatch = ctx.match(/^([A-Za-z0-9_$]+)\s*\(/);
    if (methodMatch) return methodMatch[1];
    return ctx.slice(0, 64);
  }
  for (const line of [...contextLines, ...addedLines]) {
    const trimmed = String(line || '').trim();
    const m = trimmed.match(/^(?:export\s+)?(?:async\s+)?(?:function|class|def|fn|func)\s+([A-Za-z0-9_$]+)/);
    if (m) return m[1];
    const m2 = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/);
    if (m2) return m2[1];
  }
  return '(module-level)';
}

function normalizeWhitespace(line: string): string {
  return String(line || '').replace(/\s+/g, ' ').trim();
}

function isFormattingOnlyChange(added: readonly string[], removed: readonly string[]): boolean {
  if (!added.length && !removed.length) return true;
  const nonEmptyAdded = added.filter(l => l.trim().length > 0);
  const nonEmptyRemoved = removed.filter(l => l.trim().length > 0);
  if (!nonEmptyAdded.length && !nonEmptyRemoved.length) return true;
  if (nonEmptyAdded.length !== nonEmptyRemoved.length) return false;
  for (let i = 0; i < nonEmptyAdded.length; i += 1) {
    const a = normalizeWhitespace(nonEmptyAdded[i]).replace(/;$/, '');
    const r = normalizeWhitespace(nonEmptyRemoved[i]).replace(/;$/, '');
    if (a !== r) return false;
  }
  return true;
}

function isCommentOnlyChange(added: readonly string[], removed: readonly string[]): boolean {
  const nonEmptyAdded = added.filter(l => l.trim().length > 0);
  const nonEmptyRemoved = removed.filter(l => l.trim().length > 0);
  if (!nonEmptyAdded.length && !nonEmptyRemoved.length) return false;
  return (
    nonEmptyAdded.every(l => COMMENT_ONLY_LINE_RE.test(l)) &&
    nonEmptyRemoved.every(l => COMMENT_ONLY_LINE_RE.test(l))
  );
}

/**
 * Parse a unified git diff string into structured hunks with stable hunkIds.
 */
export function parseDiffHunksForDra(diffText: string): ParsedDiffHunk[] {
  const lines = String(diffText || '').replace(/\r\n/g, '\n').split('\n');
  const hunks: ParsedDiffHunk[] = [];

  let currentFile = '';
  let currentHeaderLines: string[] = [];
  let isNewFile = false;
  let isDeletedFile = false;
  let currentHunk: {
    headerLine: string;
    headerCtx: string;
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    rawLines: string[];
    addedLines: string[];
    removedLines: string[];
    contextLines: string[];
  } | null = null;
  let fileHunkIndex = 0;

  const flushHunk = () => {
    if (!currentHunk || !currentFile) return;
    fileHunkIndex += 1;
    const functionScope = extractFunctionScope(
      currentHunk.headerCtx,
      currentHunk.contextLines,
      currentHunk.addedLines
    );
    const rawHunk = [currentHunk.headerLine, ...currentHunk.rawLines].join('\n');
    const hash = stableShortHash(`${currentFile}:${currentHunk.oldStart}:${currentHunk.newStart}:${rawHunk}`);
    const hunkId = `h_${fileHunkIndex}_${hash}`;
    hunks.push({
      hunkId,
      filePath: currentFile,
      fileHeader: currentHeaderLines.join('\n'),
      functionScope,
      headerLine: currentHunk.headerLine,
      oldStart: currentHunk.oldStart,
      oldCount: currentHunk.oldCount,
      newStart: currentHunk.newStart,
      newCount: currentHunk.newCount,
      rawLines: currentHunk.rawLines,
      addedLines: currentHunk.addedLines,
      removedLines: currentHunk.removedLines,
      contextLines: currentHunk.contextLines,
      rawHunk,
      isNewFile,
      isDeletedFile,
    });
    currentHunk = null;
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flushHunk();
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      currentFile = normalizePath(match ? match[2] : '');
      currentHeaderLines = [line];
      isNewFile = false;
      isDeletedFile = false;
      fileHunkIndex = 0;
      continue;
    }

    if (line.startsWith('new file')) {
      isNewFile = true;
      currentHeaderLines.push(line);
      continue;
    }
    if (line.startsWith('deleted file')) {
      isDeletedFile = true;
      currentHeaderLines.push(line);
      continue;
    }
    if (line.startsWith('index ') || line.startsWith('old mode ') || line.startsWith('new mode ')) {
      currentHeaderLines.push(line);
      continue;
    }
    if (line.startsWith('--- ')) {
      if (!currentHunk) currentHeaderLines.push(line);
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (!currentHunk) {
        currentHeaderLines.push(line);
        const pathPart = line.slice(4).trim();
        if (pathPart !== '/dev/null') {
          currentFile = normalizePath(pathPart.replace(/^b\//, ''));
        }
      }
      continue;
    }

    const hm = line.match(HUNK_HEADER_RE);
    if (hm) {
      flushHunk();
      currentHunk = {
        headerLine: line,
        headerCtx: String(hm[5] || '').trim(),
        oldStart: Number(hm[1] || 0),
        oldCount: hm[2] !== undefined ? Number(hm[2]) : 1,
        newStart: Number(hm[3] || 0),
        newCount: hm[4] !== undefined ? Number(hm[4]) : 1,
        rawLines: [],
        addedLines: [],
        removedLines: [],
        contextLines: [],
      };
      continue;
    }

    if (!currentHunk) continue;
    if (line.startsWith('\\ No newline at end of file')) {
      currentHunk.rawLines.push(line);
      continue;
    }
    if (line.startsWith('+')) {
      currentHunk.rawLines.push(line);
      currentHunk.addedLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      currentHunk.rawLines.push(line);
      currentHunk.removedLines.push(line.slice(1));
    } else if (line.startsWith(' ')) {
      currentHunk.rawLines.push(line);
      currentHunk.contextLines.push(line.slice(1));
    } else if (line === '') {
      // Ignore trailing empty line outside hunk body when hunk counts are already satisfied
      const seenOld = currentHunk.removedLines.length + currentHunk.contextLines.length;
      const seenNew = currentHunk.addedLines.length + currentHunk.contextLines.length;
      if (seenOld < currentHunk.oldCount || seenNew < currentHunk.newCount) {
        currentHunk.rawLines.push(' ');
        currentHunk.contextLines.push('');
      }
    }
  }
  flushHunk();
  return hunks;
}

/**
 * Classify a single diff hunk for Delta Residue Attribution.
 */
export function classifyHunkResidue(
  hunk: ParsedDiffHunk,
  opts: AnalyzeDraOptions = {}
): ClassifiedDiffHunk {
  const isTestFile = TEST_FILE_RE.test(hunk.filePath);
  const targetFiles = new Set(
    (opts.targetFiles || []).map(f => normalizePath(f)).filter(Boolean)
  );
  const allowedSymbols = new Set(
    (opts.allowedSymbols || []).map(s => String(s || '').trim().toLowerCase()).filter(Boolean)
  );
  const requestText = String(opts.originalRequest || '').trim();
  const requestWantsFallback = /\b(?:fallback|catch|swallow|suppress|error\s*handl|default\s+value|retry)\b/i.test(requestText);
  const requestWantsDebug = /\b(?:log|logging|debug|trace|telemetry|print|console)\b/i.test(requestText);
  const requestWantsRefactor = /\b(?:refactor|format|prettier|lint|cleanup|clean up|comment|docs?|jsdoc)\b/i.test(requestText);
  const requestKeywords = tokenizeKeywords(requestText);

  const addedJoined = hunk.addedLines.join('\n');
  const removedJoined = hunk.removedLines.join('\n');
  const removedLineSet = new Set(hunk.removedLines.map(l => l.trim()).filter(Boolean));
  const hasNewPatternMatch = (re: RegExp): boolean => {
    const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
    const scanRe = new RegExp(re.source, flags);
    const addedMatches = addedJoined.match(scanRe);
    if (!addedMatches) return false;
    const addedMatchLines = hunk.addedLines.filter(l => re.test(l));
    if (addedMatchLines.length > 0 && addedMatchLines.some(l => !removedLineSet.has(l.trim()))) {
      return true;
    }
    const removedMatches = removedJoined.match(scanRe) || [];
    const removedCounts = new Map<string, number>();
    for (const m of removedMatches) {
      const key = m.replace(/\s+/g, ' ').trim();
      removedCounts.set(key, (removedCounts.get(key) || 0) + 1);
    }
    for (const m of addedMatches) {
      const key = m.replace(/\s+/g, ' ').trim();
      const prev = removedCounts.get(key) || 0;
      if (prev === 0) return true;
      removedCounts.set(key, prev - 1);
    }
    return false;
  };
  const reasons: string[] = [];

  // 1. Leftover debug code detection (highest precision, auto-revert recommended on non-test files)
  if (!isTestFile && !requestWantsDebug) {
    let debugSeverity: DraSeverity = 'none';
    for (const pat of DEBUG_CODE_PATTERNS) {
      if (hasNewPatternMatch(pat.re)) {
        reasons.push(pat.label);
        if (pat.severity === 'high') debugSeverity = 'high';
        else if (debugSeverity !== 'high') debugSeverity = pat.severity;
      }
    }
    if (reasons.length > 0) {
      // Only recommend auto-revert if every non-empty added line is debug/comment residue
      const nonEmptyAdded = hunk.addedLines.filter(l => l.trim().length > 0);
      const onlyDebugLines =
        hunk.removedLines.length === 0 &&
        nonEmptyAdded.length > 0 &&
        nonEmptyAdded.every(l =>
          DEBUG_CODE_PATTERNS.some(p => p.re.test(l)) || COMMENT_ONLY_LINE_RE.test(l)
        );
      return {
        ...hunk,
        category: 'debug_code',
        flagged: true,
        severity: debugSeverity === 'none' ? 'medium' : debugSeverity,
        confidence: debugSeverity === 'high' ? 0.92 : 0.78,
        reasons,
        autoRevertRecommended: onlyDebugLines,
      };
    }
  }

  // 2. Speculative fallback detection
  if (!requestWantsFallback && !isTestFile) {
    let fbSeverity: DraSeverity = 'none';
    for (const pat of SPECULATIVE_FALLBACK_PATTERNS) {
      if (hasNewPatternMatch(pat.re)) {
        reasons.push(pat.label);
        if (pat.severity === 'high') fbSeverity = 'high';
        else if (pat.severity === 'medium' && fbSeverity !== 'high') fbSeverity = 'medium';
        else if (fbSeverity === 'none') fbSeverity = 'low';
      }
    }
    if (reasons.length > 0) {
      return {
        ...hunk,
        category: 'speculative_fallback',
        flagged: true,
        severity: fbSeverity,
        confidence: fbSeverity === 'high' ? 0.85 : 0.68,
        reasons,
        autoRevertRecommended: fbSeverity === 'high' && hunk.removedLines.length === 0,
      };
    }
  }

  // 3. Unrelated refactor: formatting-only or comment-only churn
  if (!requestWantsRefactor && hunk.addedLines.length + hunk.removedLines.length > 0) {
    if (!hunk.isNewFile && !hunk.isDeletedFile && isFormattingOnlyChange(hunk.addedLines, hunk.removedLines)) {
      return {
        ...hunk,
        category: 'unrelated_refactor',
        flagged: true,
        severity: 'low',
        confidence: 0.88,
        reasons: ['formatting/whitespace-only hunk'],
        autoRevertRecommended: true,
      };
    }
    if (!hunk.isNewFile && !hunk.isDeletedFile && isCommentOnlyChange(hunk.addedLines, hunk.removedLines)) {
      return {
        ...hunk,
        category: 'unrelated_refactor',
        flagged: true,
        severity: 'low',
        confidence: 0.76,
        reasons: ['comment-only churn'],
        autoRevertRecommended: false,
      };
    }
  }

  // 4. Out-of-scope file/symbol edits relative to declared plan or user request
  if (targetFiles.size > 0 && !isTestFile && !targetFiles.has(hunk.filePath)) {
    const scopeLower = hunk.functionScope.toLowerCase();
    const matchesAllowedSymbol = allowedSymbols.size > 0 && allowedSymbols.has(scopeLower);
    if (!matchesAllowedSymbol) {
      const hunkTokens = tokenizeKeywords(`${hunk.filePath} ${hunk.functionScope} ${addedJoined} ${removedJoined}`);
      let overlap = 0;
      for (const kw of requestKeywords) {
        if (!PATH_STOPWORD_RE.test(kw) && hunkTokens.has(kw)) overlap += 1;
      }
      if (overlap === 0) {
        return {
          ...hunk,
          category: 'unrelated_refactor',
          flagged: true,
          severity: 'medium',
          confidence: 0.74,
          reasons: [`edit outside declared targetFiles (${Array.from(targetFiles).slice(0, 3).join(', ')}) with no request keyword overlap`],
          autoRevertRecommended: false,
        };
      }
    }
  }

  return {
    ...hunk,
    category: 'core',
    flagged: false,
    severity: 'none',
    confidence: 0.9,
    reasons: [],
    autoRevertRecommended: false,
  };
}

/**
 * Group classified hunks by file path and function scope.
 */
function groupHunksByFileAndFunction(hunks: readonly ClassifiedDiffHunk[]): DraFileGroup[] {
  const fileMap = new Map<string, Map<string, ClassifiedDiffHunk[]>>();
  for (const h of hunks) {
    if (!fileMap.has(h.filePath)) fileMap.set(h.filePath, new Map());
    const fnMap = fileMap.get(h.filePath)!;
    const scope = h.functionScope || '(module-level)';
    if (!fnMap.has(scope)) fnMap.set(scope, []);
    fnMap.get(scope)!.push(h);
  }

  const groups: DraFileGroup[] = [];
  for (const [filePath, fnMap] of fileMap.entries()) {
    const functions: DraFunctionGroup[] = [];
    let fileHunkCount = 0;
    let fileFlagged = 0;
    let fileAutoRevert = 0;
    let fileAdditions = 0;
    let fileDeletions = 0;

    for (const [functionScope, list] of fnMap.entries()) {
      const categories: Record<DraCategory, number> = {
        core: 0,
        debug_code: 0,
        speculative_fallback: 0,
        unrelated_refactor: 0,
      };
      let fnAdd = 0;
      let fnDel = 0;
      let fnFlag = 0;
      let fnAuto = 0;
      for (const h of list) {
        categories[h.category] += 1;
        fnAdd += h.addedLines.length;
        fnDel += h.removedLines.length;
        if (h.flagged) fnFlag += 1;
        if (h.autoRevertRecommended) fnAuto += 1;
      }
      functions.push({
        functionScope,
        hunkCount: list.length,
        flaggedCount: fnFlag,
        autoRevertCount: fnAuto,
        additions: fnAdd,
        deletions: fnDel,
        categories,
        hunkIds: list.map(x => x.hunkId),
      });
      fileHunkCount += list.length;
      fileFlagged += fnFlag;
      fileAutoRevert += fnAuto;
      fileAdditions += fnAdd;
      fileDeletions += fnDel;
    }

    groups.push({
      filePath,
      hunkCount: fileHunkCount,
      flaggedCount: fileFlagged,
      autoRevertCount: fileAutoRevert,
      additions: fileAdditions,
      deletions: fileDeletions,
      functions,
    });
  }
  return groups;
}

/**
 * Full Delta Residue Attribution (DRA) report for a unified git diff.
 */
export function analyzeDeltaResidue(diffText: string, opts: AnalyzeDraOptions = {}): DraReport {
  const parsed = parseDiffHunksForDra(diffText);
  const classified = parsed.map(h => classifyHunkResidue(h, opts));
  const groups = groupHunksByFileAndFunction(classified);

  const byCategory: Record<DraCategory, number> = {
    core: 0,
    debug_code: 0,
    speculative_fallback: 0,
    unrelated_refactor: 0,
  };
  let totalAdditions = 0;
  let totalDeletions = 0;
  let flaggedAdditions = 0;
  let flaggedDeletions = 0;
  const autoRevertCandidateIds: string[] = [];

  for (const h of classified) {
    byCategory[h.category] += 1;
    totalAdditions += h.addedLines.length;
    totalDeletions += h.removedLines.length;
    if (h.flagged) {
      flaggedAdditions += h.addedLines.length;
      flaggedDeletions += h.removedLines.length;
    }
    if (h.autoRevertRecommended) autoRevertCandidateIds.push(h.hunkId);
  }

  const totalChurn = totalAdditions + totalDeletions;
  const flaggedChurn = flaggedAdditions + flaggedDeletions;
  const churnRatio = totalChurn > 0 ? Math.round((flaggedChurn / totalChurn) * 1000) / 1000 : 0;
  const flaggedHunks = classified.length - byCategory.core;

  const summary = classified.length === 0
    ? 'No diff hunks detected.'
    : flaggedHunks === 0
      ? `Clean patch: ${classified.length} hunk(s) across ${groups.length} file(s), 0 residue flags.`
      : `${flaggedHunks}/${classified.length} hunk(s) flagged (${byCategory.debug_code} debug, ${byCategory.speculative_fallback} fallback, ${byCategory.unrelated_refactor} refactor; ${autoRevertCandidateIds.length} auto-revert candidate(s)).`;

  return {
    ok: true,
    totalHunks: classified.length,
    coreHunks: byCategory.core,
    flaggedHunks,
    autoRevertCandidateIds,
    byCategory,
    totalAdditions,
    totalDeletions,
    flaggedAdditions,
    flaggedDeletions,
    churnRatio,
    groups,
    hunks: classified,
    summary,
  };
}

/**
 * Pure, fail-closed reverse application of selected unified diff hunks against current file content.
 * Hunks are applied in descending newStart order so earlier line numbers never shift.
 */
export function revertHunksFromFileContent(
  content: string,
  hunks: readonly ParsedDiffHunk[]
): { ok: true; content: string; revertedHunkIds: string[] } | { ok: false; error: string; failedHunkId: string } {
  const hasTrailingNewline = content.endsWith('\n');
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.length === 0 ? [] : normalized.split('\n');
  if (hasTrailingNewline && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const distinctFiles = Array.from(new Set(hunks.map(h => normalizePath(h.filePath || '')).filter(Boolean)));
  if (distinctFiles.length > 1) {
    return {
      ok: false,
      failedHunkId: hunks[0]?.hunkId || '',
      error: `Refusing to revert hunks from multiple files (${distinctFiles.slice(0, 3).join(', ')}) against a single content string.`,
    };
  }

  const ordered = [...hunks].sort((a, b) => b.newStart - a.newStart);
  const revertedHunkIds: string[] = [];

  for (const hunk of ordered) {
    const startIdx = Math.max(0, hunk.newStart - 1);
    const expectedNew: string[] = [];
    const replacementOld: string[] = [];

    for (const raw of hunk.rawLines) {
      if (raw.startsWith('\\')) continue;
      if (raw.startsWith('+')) {
        expectedNew.push(raw.slice(1));
      } else if (raw.startsWith('-')) {
        replacementOld.push(raw.slice(1));
      } else if (raw.startsWith(' ')) {
        const line = raw.slice(1);
        expectedNew.push(line);
        replacementOld.push(line);
      }
    }

    if (expectedNew.length === 0 && replacementOld.length === 0) {
      revertedHunkIds.push(hunk.hunkId);
      continue;
    }

    // Exact check at newStart first, then narrow local search (+/- 2 lines) to handle benign shift
    let matchIdx = -1;
    const tryMatchAt = (idx: number): boolean => {
      if (idx < 0 || idx + expectedNew.length > lines.length) return false;
      for (let i = 0; i < expectedNew.length; i += 1) {
        if (lines[idx + i] !== expectedNew[i]) return false;
      }
      return true;
    };

    if (tryMatchAt(startIdx)) {
      matchIdx = startIdx;
    } else {
      for (const offset of [-1, 1, -2, 2]) {
        if (tryMatchAt(startIdx + offset)) {
          matchIdx = startIdx + offset;
          break;
        }
      }
    }

    if (matchIdx < 0) {
      return {
        ok: false,
        failedHunkId: hunk.hunkId,
        error: `Hunk ${hunk.hunkId} (${hunk.filePath}:${hunk.newStart}) does not match current file content; revert aborted (fail-closed).`,
      };
    }

    lines.splice(matchIdx, expectedNew.length, ...replacementOld);
    revertedHunkIds.push(hunk.hunkId);
  }

  const joined = lines.join(eol);
  const finalContent = lines.length === 0 ? '' : (hasTrailingNewline ? `${joined}${eol}` : joined);
  return {
    ok: true,
    content: finalContent,
    revertedHunkIds,
  };
}
