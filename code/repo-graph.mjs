import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let tsMod = null;
try {
  const candidate = require('typescript');
  if (candidate && typeof candidate.createSourceFile === 'function') {
    tsMod = candidate;
  }
} catch {
  tsMod = null;
}

const IMPORT_RE = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|require\s*\(\s*)['"]([^'"]+)['"]/g;
const SYMBOL_RE = /(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)|export\s+(?:const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
const TS_JS_EXT_RE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;

function scriptKindForPath(filePath, ts) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function hasExportModifier(node, ts) {
  const mods = ts.canHaveModifiers?.(node) ? ts.getModifiers(node) : node.modifiers;
  return Boolean(mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
}

function extractWithTypeScriptAst(filePath, text) {
  if (!tsMod || !TS_JS_EXT_RE.test(filePath)) return null;
  const ts = tsMod;
  try {
    const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, scriptKindForPath(filePath, ts));
    const symbols = [];
    const symSet = new Set();
    const symbolMeta = [];
    const importSpecs = [];
    const specSet = new Set();

    const addSym = (name, kind, node, exported = false) => {
      const clean = String(name || '').trim();
      if (!clean || symSet.has(clean) || symbols.length >= 120) return;
      symSet.add(clean);
      symbols.push(clean);
      const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      symbolMeta.push({ name: clean, kind, line: pos.line + 1, exported: Boolean(exported) });
    };

    const addSpec = spec => {
      const clean = String(spec || '').trim();
      if (clean && !specSet.has(clean)) {
        specSet.add(clean);
        importSpecs.push(clean);
      }
    };

    const visit = node => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        addSpec(node.moduleSpecifier.text);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        addSpec(node.moduleSpecifier.text);
      } else if (ts.isCallExpression(node)) {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isStringLiteralLike(arg0)) {
          if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            addSpec(arg0.text);
          } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
            addSpec(arg0.text);
          }
        }
      } else if (ts.isFunctionDeclaration(node) && node.name) {
        addSym(node.name.text, 'function', node, hasExportModifier(node, ts));
      } else if (ts.isClassDeclaration(node) && node.name) {
        const exp = hasExportModifier(node, ts);
        addSym(node.name.text, 'class', node, exp);
        for (const mem of node.members || []) {
          if (ts.isMethodDeclaration(mem) && mem.name && ts.isIdentifier(mem.name)) {
            addSym(`${node.name.text}.${mem.name.text}`, 'method', mem, exp);
          }
        }
      } else if (ts.isInterfaceDeclaration(node) && node.name) {
        addSym(node.name.text, 'interface', node, hasExportModifier(node, ts));
      } else if (ts.isTypeAliasDeclaration(node) && node.name) {
        addSym(node.name.text, 'type', node, hasExportModifier(node, ts));
      } else if (ts.isEnumDeclaration(node) && node.name) {
        addSym(node.name.text, 'enum', node, hasExportModifier(node, ts));
      } else if (ts.isVariableStatement(node) && hasExportModifier(node, ts)) {
        for (const decl of node.declarationList.declarations || []) {
          if (ts.isIdentifier(decl.name)) {
            addSym(decl.name.text, 'variable', decl, true);
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sf);
    return { symbols, symbolMeta, importSpecs, parser: 'typescript_ast' };
  } catch {
    return null;
  }
}

function tokenizeTsJs(text) {
  const tokens = [];
  const len = text.length;
  let i = 0;
  let line = 1;
  while (i < len) {
    const ch = text[i];
    const next = i + 1 < len ? text[i + 1] : '';
    if (ch === '\n') { line += 1; i += 1; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') { i += 1; continue; }
    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && text[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
    // String or template literal
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const startLine = line;
      let val = '';
      i += 1;
      while (i < len && text[i] !== quote) {
        if (text[i] === '\\' && i + 1 < len) {
          if (text[i + 1] === '\n') line += 1;
          val += text[i + 1];
          i += 2;
          continue;
        }
        if (text[i] === '\n') line += 1;
        val += text[i];
        i += 1;
      }
      if (i < len) i += 1;
      tokens.push({ type: 'string', value: val, line: startLine });
      continue;
    }
    // Identifier / keyword
    if (/[A-Za-z_$]/.test(ch)) {
      const startLine = line;
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
      tokens.push({ type: 'ident', value: text.slice(i, end), line: startLine });
      i = end;
      continue;
    }
    // Punctuation
    tokens.push({ type: 'punct', value: ch, line });
    i += 1;
  }
  return tokens;
}

function extractWithLexerAst(filePath, text) {
  if (!TS_JS_EXT_RE.test(filePath)) return null;
  const tokens = tokenizeTsJs(text);
  const symbols = [];
  const symSet = new Set();
  const symbolMeta = [];
  const importSpecs = [];
  const specSet = new Set();

  const addSym = (name, kind, line, exported = false) => {
    const clean = String(name || '').trim();
    if (!clean || symSet.has(clean) || symbols.length >= 120) return;
    symSet.add(clean);
    symbols.push(clean);
    symbolMeta.push({ name: clean, kind, line, exported: Boolean(exported) });
  };
  const addSpec = spec => {
    const clean = String(spec || '').trim();
    if (clean && !specSet.has(clean)) {
      specSet.add(clean);
      importSpecs.push(clean);
    }
  };

  let braceDepth = 0;
  let pendingExport = false;
  const classStack = []; // { name, depth, exported }
  const METHOD_SKIP = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'get', 'set', 'async', 'static', 'public', 'private', 'protected', 'readonly', 'function', 'new']);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    if (t.type === 'punct' && t.value === '{') {
      braceDepth += 1;
      continue;
    }
    if (t.type === 'punct' && t.value === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      while (classStack.length && braceDepth < classStack[classStack.length - 1].depth) {
        classStack.pop();
      }
      continue;
    }
    if (t.type === 'punct' && t.value === ';') {
      if (braceDepth === 0) pendingExport = false;
      continue;
    }

    // Dynamic import('spec') / require('spec') anywhere outside comments/strings
    if (
      t.type === 'ident' &&
      (t.value === 'import' || t.value === 'require') &&
      next?.type === 'punct' &&
      next.value === '(' &&
      tokens[i + 2]?.type === 'string'
    ) {
      addSpec(tokens[i + 2].value);
      continue;
    }

    // Static import ... from 'spec' or side-effect import 'spec'
    if (t.type === 'ident' && t.value === 'import' && braceDepth === 0) {
      if (next?.type === 'string') {
        addSpec(next.value);
      } else {
        for (let j = i + 1; j < tokens.length && j < i + 64; j++) {
          if (tokens[j].type === 'punct' && tokens[j].value === ';') break;
          if (tokens[j].type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
            addSpec(tokens[j + 1].value);
            break;
          }
        }
      }
      continue;
    }

    // Top-level export tracking & re-exports: export ... from 'spec'
    if (t.type === 'ident' && t.value === 'export' && braceDepth === 0) {
      pendingExport = true;
      for (let j = i + 1; j < tokens.length && j < i + 64; j++) {
        if (tokens[j].type === 'punct' && tokens[j].value === ';') break;
        if (tokens[j].type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
          addSpec(tokens[j + 1].value);
          pendingExport = false;
          break;
        }
        if (
          tokens[j].type === 'ident' &&
          (tokens[j].value === 'function' || tokens[j].value === 'class' || tokens[j].value === 'interface' ||
            tokens[j].value === 'type' || tokens[j].value === 'enum' || tokens[j].value === 'const' ||
            tokens[j].value === 'let' || tokens[j].value === 'var')
        ) {
          break;
        }
      }
      continue;
    }

    // Declarations at top level
    if (braceDepth === 0 && t.type === 'ident') {
      if (t.value === 'function' && next?.type === 'ident') {
        addSym(next.value, 'function', next.line, pendingExport);
        pendingExport = false;
        continue;
      }
      if (t.value === 'class' && next?.type === 'ident') {
        const clsName = next.value;
        addSym(clsName, 'class', next.line, pendingExport);
        // Find opening brace of the class body
        for (let j = i + 2; j < tokens.length && j < i + 16; j++) {
          if (tokens[j].type === 'punct' && tokens[j].value === '{') {
            classStack.push({ name: clsName, depth: braceDepth + 1, exported: pendingExport });
            break;
          }
          if (tokens[j].type === 'punct' && tokens[j].value === ';') break;
        }
        pendingExport = false;
        continue;
      }
      if (t.value === 'interface' && next?.type === 'ident') {
        addSym(next.value, 'interface', next.line, pendingExport);
        pendingExport = false;
        continue;
      }
      if (t.value === 'type' && next?.type === 'ident') {
        addSym(next.value, 'type', next.line, pendingExport);
        pendingExport = false;
        continue;
      }
      if (t.value === 'enum' && next?.type === 'ident') {
        addSym(next.value, 'enum', next.line, pendingExport);
        pendingExport = false;
        continue;
      }
      if ((t.value === 'const' || t.value === 'let' || t.value === 'var') && pendingExport && next?.type === 'ident') {
        addSym(next.value, 'variable', next.line, true);
        pendingExport = false;
        continue;
      }
      if (t.value !== 'default' && t.value !== 'async' && t.value !== 'abstract' && t.value !== 'declare') {
        pendingExport = false;
      }
    }

    // Class method declarations directly inside a class body
    if (
      classStack.length > 0 &&
      braceDepth === classStack[classStack.length - 1].depth &&
      t.type === 'ident' &&
      !METHOD_SKIP.has(t.value) &&
      next?.type === 'punct' &&
      next.value === '(' &&
      prev?.type !== 'punct' ||
      (classStack.length > 0 &&
        braceDepth === classStack[classStack.length - 1].depth &&
        t.type === 'ident' &&
        !METHOD_SKIP.has(t.value) &&
        next?.type === 'punct' &&
        next.value === '(' &&
        (prev?.value === '{' || prev?.value === '}' || prev?.value === ';'))
    ) {
      const cls = classStack[classStack.length - 1];
      addSym(`${cls.name}.${t.value}`, 'method', t.line, cls.exported);
    }
  }

  return { symbols, symbolMeta, importSpecs, parser: 'lexer_ast' };
}

function extractWithRegex(text) {
  const symbols = [];
  const symSet = new Set();
  const symbolMeta = [];
  let m;
  SYMBOL_RE.lastIndex = 0;
  while ((m = SYMBOL_RE.exec(text)) && symbols.length < 120) {
    const name = m[1] || m[2];
    if (name && !symSet.has(name)) {
      symSet.add(name);
      symbols.push(name);
      symbolMeta.push({ name, kind: 'symbol', line: 1, exported: m[0].trimStart().startsWith('export') });
    }
  }
  const importSpecs = [];
  const specSet = new Set();
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(text))) {
    if (m[1] && !specSet.has(m[1])) {
      specSet.add(m[1]);
      importSpecs.push(m[1]);
    }
  }
  return { symbols, symbolMeta, importSpecs, parser: 'regex' };
}

function resolveImportPath(fromFile, spec, allPaths) {
  if (!spec.startsWith('.')) return null;
  const dir = path.posix.dirname(fromFile);
  const raw = path.posix.normalize(path.posix.join(dir, spec));
  const candidates = [
    raw,
    raw.replace(/\.js$/, '.ts'),
    raw.replace(/\.js$/, '.tsx'),
    raw.replace(/\.mjs$/, '.ts'),
    `${raw}.ts`,
    `${raw}.tsx`,
    `${raw}.js`,
    `${raw}.mjs`,
    `${raw}/index.ts`,
    `${raw}/index.js`,
    `${raw}/index.mjs`,
  ];
  for (const c of candidates) {
    if (allPaths.has(c)) return c;
  }
  return null;
}

export function buildCodeGraph(filesInput = new Map(), opts = {}) {
  const entries = filesInput instanceof Map
    ? Array.from(filesInput.entries())
    : Object.entries(filesInput || {});
  const allPaths = new Set(entries.map(([p]) => String(p).replace(/\\/g, '/')));
  const nodesMap = new Map();
  const extractedByPath = new Map();
  const edges = [];
  let astFiles = 0;
  let lexerFiles = 0;
  let regexFiles = 0;

  for (const [rawPath, content] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const text = String(content ?? '');
    const extracted =
      extractWithTypeScriptAst(filePath, text) ||
      extractWithLexerAst(filePath, text) ||
      extractWithRegex(text);
    if (extracted.parser === 'typescript_ast') astFiles += 1;
    else if (extracted.parser === 'lexer_ast') lexerFiles += 1;
    else regexFiles += 1;
    extractedByPath.set(filePath, extracted);

    nodesMap.set(filePath, {
      path: filePath,
      symbols: extracted.symbols,
      symbolMeta: extracted.symbolMeta,
      parser: extracted.parser,
      imports: [],
      importedBy: [],
      inDegree: 0,
      outDegree: 0,
      lines: text ? text.split(/\r?\n/).length : 0,
    });
  }

  for (const [rawPath] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const fromNode = nodesMap.get(filePath);
    const extracted = extractedByPath.get(filePath);
    if (!fromNode || !extracted) continue;
    const seen = new Set();
    for (const spec of extracted.importSpecs) {
      const target = resolveImportPath(filePath, spec, allPaths);
      if (!target || target === filePath || seen.has(target)) continue;
      seen.add(target);
      fromNode.imports.push(target);
      fromNode.outDegree += 1;
      const toNode = nodesMap.get(target);
      if (toNode) {
        toNode.importedBy.push(filePath);
        toNode.inDegree += 1;
      }
      edges.push({ from: filePath, to: target, kind: 'import' });
    }
  }

  const nodes = Array.from(nodesMap.values());
  const totalSymbols = nodes.reduce((acc, n) => acc + n.symbols.length, 0);
  const worktreeEpoch =
    typeof opts?.worktreeEpoch === 'number' && Number.isFinite(opts.worktreeEpoch)
      ? Math.max(0, Math.floor(opts.worktreeEpoch))
      : undefined;

  return {
    ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}),
    nodes,
    files: nodesMap,
    edges,
    stats: {
      files: nodes.length,
      symbols: totalSymbols,
      edges: edges.length,
      astFiles,
      lexerFiles,
      regexFiles,
    },
  };
}

export function localizeRelevantFiles(graph, query = '', opts = {}) {
  const expectedEpoch =
    typeof opts?.expectedEpoch === 'number' && Number.isFinite(opts.expectedEpoch)
      ? Math.max(0, Math.floor(opts.expectedEpoch))
      : undefined;
  const graphEpoch =
    typeof graph?.worktreeEpoch === 'number' && Number.isFinite(graph.worktreeEpoch)
      ? Math.max(0, Math.floor(graph.worktreeEpoch))
      : undefined;

  if (expectedEpoch !== undefined && graphEpoch !== undefined && expectedEpoch !== graphEpoch) {
    return {
      ok: false,
      stale: true,
      epochMismatch: true,
      expectedEpoch,
      worktreeEpoch: graphEpoch,
      query: String(query || ''),
      topK: Math.max(1, Math.min(30, Number(opts.topK) || 6)),
      results: [],
      coChangeSuggestions: [],
      promptContext: '',
      error: `Repo graph epoch mismatch (expected ${expectedEpoch}, graph has ${graphEpoch}).`,
    };
  }

  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(t => t.length >= 2);
  const topK = Math.max(1, Math.min(30, Number(opts.topK) || 6));
  const filesMap = opts.files instanceof Map ? opts.files : null;
  const coChangeEdges = Array.isArray(opts.coChangeEdges) ? opts.coChangeEdges : [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];

  const scored = nodes.map(node => {
    let score = 0;
    const matchedSymbols = [];
    const pathLower = node.path.toLowerCase();
    for (const tok of tokens) {
      if (pathLower.includes(tok)) score += 6;
      for (const sym of node.symbols || []) {
        if (sym.toLowerCase().includes(tok)) {
          score += 5;
          if (!matchedSymbols.includes(sym)) matchedSymbols.push(sym);
        }
      }
      if (filesMap && filesMap.has(node.path)) {
        const body = String(filesMap.get(node.path) || '').toLowerCase();
        if (body.includes(tok)) score += 2;
      }
    }
    score += Math.min(4, (node.inDegree || 0) * 0.5);
    return {
      path: node.path,
      score,
      symbols: node.symbols.slice(0, 12),
      matchedSymbols: matchedSymbols.slice(0, 10),
      imports: node.imports.slice(0, 8),
      importedBy: node.importedBy.slice(0, 8),
      lines: node.lines,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter(x => x.score > 0).slice(0, topK);
  const topPaths = new Set(top.map(x => x.path));
  const coChanged = [];
  for (const e of coChangeEdges) {
    if (topPaths.has(e.a) && !topPaths.has(e.b)) coChanged.push(e.b);
    else if (topPaths.has(e.b) && !topPaths.has(e.a)) coChanged.push(e.a);
  }

  const promptContext = top
    .map(r => `- ${r.path} (score ${r.score.toFixed(1)}, symbols: ${(r.matchedSymbols.length ? r.matchedSymbols : r.symbols).slice(0, 5).join(', ') || 'n/a'})`)
    .join('\n');

  return {
    ok: true,
    ...(graphEpoch !== undefined ? { worktreeEpoch: graphEpoch } : {}),
    query: String(query || ''),
    topK,
    results: top,
    coChangeSuggestions: Array.from(new Set(coChanged)).slice(0, 6),
    promptContext,
  };
}
