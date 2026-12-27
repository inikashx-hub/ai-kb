import path from 'node:path';
import { createRequire } from 'node:module';
import {
  expandCallGraphNeighborhood,
  localizeWithPpr,
  searchRepoEntities,
} from '../web/lib/coding-session-core.mjs';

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

export const DEFAULT_LOCALIZE_TOP_K = 5;
export const DEFAULT_PPR_ITERATIONS = 10;
export const DEFAULT_PPR_DAMPING = 0.85;

const IMPORT_RE = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|require\s*\(\s*)['"]([^'"]+)['"]/g;
const SYMBOL_RE = /(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)|export\s+(?:const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
const TS_JS_EXT_RE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
const SKIP_CALL_NAMES = [
  'if', 'for', 'while', 'switch', 'catch', 'return', 'super', 'require', 'import',
  'console', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Math', 'JSON',
  'Date', 'Promise', 'Map', 'Set', 'Error', 'RegExp', 'Symbol', 'parseInt',
  'parseFloat', 'isNaN', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
];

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

function getLineSpan(sf, node, ts) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { line: Math.max(1, start), endLine: Math.max(start, end) };
}

function createEmptyExtraction(parser) {
  return {
    symbols: [],
    symbolMeta: [],
    importSpecs: [],
    // importBindings: { localName, importedName, spec, isNamespace, isDefault }
    importBindings: [],
    // rawCalls: { fromSymbol, callee, receiver }
    rawCalls: [],
    // rawInherits: { fromSymbol, target, kind: 'extends' | 'implements' }
    rawInherits: [],
    // rawRefs: { fromSymbol, name }
    rawRefs: [],
    parser,
  };
}

function extractWithTypeScriptAst(filePath, text) {
  if (!tsMod || !TS_JS_EXT_RE.test(filePath)) return null;
  const ts = tsMod;
  try {
    const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, scriptKindForPath(filePath, ts));
    const out = createEmptyExtraction('typescript_ast');
    const symSet = new Set();
    const specSet = new Set();
    const callSet = new Set();
    const inheritSet = new Set();
    const refSet = new Set();

    const addSym = (name, kind, node, exported = false, parentName = '') => {
      const clean = String(name || '').trim();
      if (!clean || symSet.has(clean) || out.symbols.length >= 160) return;
      symSet.add(clean);
      out.symbols.push(clean);
      const span = getLineSpan(sf, node, ts);
      out.symbolMeta.push({
        name: clean,
        kind,
        line: span.line,
        endLine: span.endLine,
        exported: Boolean(exported),
        ...(parentName ? { parentName } : {}),
      });
    };

    const addSpec = spec => {
      const clean = String(spec || '').trim();
      if (clean && !specSet.has(clean)) {
        specSet.add(clean);
        out.importSpecs.push(clean);
      }
    };

    const addBinding = (localName, importedName, spec, { isNamespace = false, isDefault = false } = {}) => {
      const cleanLocal = String(localName || '').trim();
      const cleanImported = String(importedName || '').trim();
      if (!cleanLocal || !spec) return;
      out.importBindings.push({
        localName: cleanLocal,
        importedName: cleanImported || cleanLocal,
        spec: String(spec).trim(),
        isNamespace: Boolean(isNamespace),
        isDefault: Boolean(isDefault),
      });
    };

    const addCall = (fromSymbol, callee, receiver = '') => {
      const cleanCallee = String(callee || '').trim();
      if (!cleanCallee || SKIP_CALL_NAMES.includes(cleanCallee)) return;
      if (receiver && SKIP_CALL_NAMES.includes(receiver)) return;
      if (out.rawCalls.length >= 400) return;
      const key = `${fromSymbol}|${receiver}|${cleanCallee}`;
      if (callSet.has(key)) return;
      callSet.add(key);
      out.rawCalls.push({ fromSymbol, callee: cleanCallee, receiver: String(receiver || '').trim() });
    };

    const addInherit = (fromSymbol, target, kind) => {
      const cleanTarget = String(target || '').trim();
      if (!cleanTarget || !fromSymbol) return;
      const key = `${fromSymbol}|${kind}|${cleanTarget}`;
      if (inheritSet.has(key)) return;
      inheritSet.add(key);
      out.rawInherits.push({ fromSymbol, target: cleanTarget, kind });
    };

    const addRef = (fromSymbol, name) => {
      const cleanName = String(name || '').trim();
      if (!cleanName || cleanName.length < 2 || SKIP_CALL_NAMES.includes(cleanName)) return;
      if (out.rawRefs.length >= 400) return;
      const key = `${fromSymbol}|${cleanName}`;
      if (refSet.has(key)) return;
      refSet.add(key);
      out.rawRefs.push({ fromSymbol, name: cleanName });
    };

    const extractHeritageName = expr => {
      if (!expr) return '';
      if (ts.isIdentifier(expr)) return expr.text;
      if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.name)) {
        return expr.expression && ts.isIdentifier(expr.expression)
          ? `${expr.expression.text}.${expr.name.text}`
          : expr.name.text;
      }
      return '';
    };

    const visit = (node, currentScope = '', currentClass = '') => {
      let nextScope = currentScope;
      let nextClass = currentClass;

      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
        addSpec(spec);
        const clause = node.importClause;
        if (clause) {
          if (clause.name) {
            addBinding(clause.name.text, 'default', spec, { isDefault: true });
          }
          const nb = clause.namedBindings;
          if (nb) {
            if (ts.isNamespaceImport(nb)) {
              addBinding(nb.name.text, '*', spec, { isNamespace: true });
            } else if (ts.isNamedImports(nb)) {
              for (const el of nb.elements) {
                const imported = el.propertyName ? el.propertyName.text : el.name.text;
                addBinding(el.name.text, imported, spec);
              }
            }
          }
        }
        return;
      }

      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        addSpec(node.moduleSpecifier.text);
        return;
      }

      if (ts.isFunctionDeclaration(node) && node.name) {
        const fnName = node.name.text;
        addSym(fnName, 'function', node, hasExportModifier(node, ts));
        nextScope = fnName;
      } else if (ts.isClassDeclaration(node) && node.name) {
        const clsName = node.name.text;
        const exp = hasExportModifier(node, ts);
        addSym(clsName, 'class', node, exp);
        for (const hc of node.heritageClauses || []) {
          const kind = hc.token === ts.SyntaxKind.ImplementsKeyword ? 'implements' : 'extends';
          for (const ht of hc.types || []) {
            const target = extractHeritageName(ht.expression);
            if (target) addInherit(clsName, target, kind);
          }
        }
        nextScope = clsName;
        nextClass = clsName;
      } else if (ts.isMethodDeclaration(node) && currentClass && node.name && ts.isIdentifier(node.name)) {
        const methodFull = `${currentClass}.${node.name.text}`;
        const parentMeta = out.symbolMeta.find(m => m.name === currentClass);
        addSym(methodFull, 'method', node, Boolean(parentMeta?.exported), currentClass);
        nextScope = methodFull;
      } else if (ts.isInterfaceDeclaration(node) && node.name) {
        const ifaceName = node.name.text;
        addSym(ifaceName, 'interface', node, hasExportModifier(node, ts));
        for (const hc of node.heritageClauses || []) {
          for (const ht of hc.types || []) {
            const target = extractHeritageName(ht.expression);
            if (target) addInherit(ifaceName, target, 'extends');
          }
        }
        nextScope = ifaceName;
      } else if (ts.isTypeAliasDeclaration(node) && node.name) {
        addSym(node.name.text, 'type', node, hasExportModifier(node, ts));
        nextScope = node.name.text;
      } else if (ts.isEnumDeclaration(node) && node.name) {
        addSym(node.name.text, 'enum', node, hasExportModifier(node, ts));
        nextScope = node.name.text;
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const isTopExport =
          node.parent &&
          node.parent.parent &&
          ts.isVariableStatement(node.parent.parent) &&
          hasExportModifier(node.parent.parent, ts);
        if (isTopExport) {
          addSym(node.name.text, 'variable', node, true);
        }
        // Track arrow/function-expression variables as enclosing scopes
        if (!currentScope && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
          if (!isTopExport && symSet.size < 160 && node.parent?.parent?.parent === sf) {
            addSym(node.name.text, 'function', node, false);
          }
          nextScope = node.name.text;
        }
      } else if (ts.isCallExpression(node)) {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isStringLiteralLike(arg0)) {
          if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            addSpec(arg0.text);
          } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
            addSpec(arg0.text);
          }
        }
        if (ts.isIdentifier(node.expression)) {
          addCall(currentScope, node.expression.text);
        } else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
          const calleeName = node.expression.name.text;
          if (node.expression.expression.kind === ts.SyntaxKind.ThisKeyword && currentClass) {
            addCall(currentScope, `${currentClass}.${calleeName}`, 'this');
          } else if (ts.isIdentifier(node.expression.expression)) {
            addCall(currentScope, calleeName, node.expression.expression.text);
          }
        }
      } else if (ts.isNewExpression(node)) {
        if (ts.isIdentifier(node.expression)) {
          addCall(currentScope, node.expression.text);
          addRef(currentScope, node.expression.text);
        }
      } else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
        addRef(currentScope, node.typeName.text);
      } else if (ts.isIdentifier(node)) {
        // Record capitalized or imported-style identifier references inside bodies
        if (
          node.parent &&
          !ts.isPropertyAccessExpression(node.parent) &&
          !ts.isFunctionDeclaration(node.parent) &&
          !ts.isClassDeclaration(node.parent) &&
          !ts.isVariableDeclaration(node.parent) &&
          !ts.isParameter(node.parent) &&
          !ts.isImportSpecifier(node.parent) &&
          !ts.isExportSpecifier(node.parent) &&
          node.text.length >= 2 &&
          /^[A-Z]/.test(node.text)
        ) {
          addRef(currentScope, node.text);
        }
      }

      ts.forEachChild(node, child => visit(child, nextScope, nextClass));
    };

    visit(sf, '', '');
    return out;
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
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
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
    if (/[A-Za-z_$]/.test(ch)) {
      const startLine = line;
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
      tokens.push({ type: 'ident', value: text.slice(i, end), line: startLine });
      i = end;
      continue;
    }
    tokens.push({ type: 'punct', value: ch, line });
    i += 1;
  }
  return tokens;
}

function extractWithLexerAst(filePath, text) {
  if (!TS_JS_EXT_RE.test(filePath)) return null;
  const tokens = tokenizeTsJs(text);
  const out = createEmptyExtraction('lexer_ast');
  const symSet = new Set();
  const specSet = new Set();
  const callSet = new Set();
  const inheritSet = new Set();

  const addSym = (name, kind, line, exported = false, parentName = '') => {
    const clean = String(name || '').trim();
    if (!clean || symSet.has(clean) || out.symbols.length >= 160) return;
    symSet.add(clean);
    out.symbols.push(clean);
    out.symbolMeta.push({
      name: clean,
      kind,
      line,
      exported: Boolean(exported),
      ...(parentName ? { parentName } : {}),
    });
  };
  const addSpec = spec => {
    const clean = String(spec || '').trim();
    if (clean && !specSet.has(clean)) {
      specSet.add(clean);
      out.importSpecs.push(clean);
    }
  };
  const addCall = (fromSymbol, callee, receiver = '') => {
    if (!callee || SKIP_CALL_NAMES.includes(callee)) return;
    const key = `${fromSymbol}|${receiver}|${callee}`;
    if (!callSet.has(key) && out.rawCalls.length < 300) {
      callSet.add(key);
      out.rawCalls.push({ fromSymbol, callee, receiver });
    }
  };
  const addInherit = (fromSymbol, target, kind) => {
    if (!fromSymbol || !target) return;
    const key = `${fromSymbol}|${kind}|${target}`;
    if (!inheritSet.has(key)) {
      inheritSet.add(key);
      out.rawInherits.push({ fromSymbol, target, kind });
    }
  };

  let braceDepth = 0;
  let pendingExport = false;
  const classStack = []; // { name, depth, exported }
  const scopeStack = []; // { name, depth }
  const METHOD_SKIP = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'get', 'set', 'async', 'static', 'public', 'private', 'protected', 'readonly', 'function', 'new']);

  const currentScopeName = () => (scopeStack.length ? scopeStack[scopeStack.length - 1].name : '');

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
      while (scopeStack.length && braceDepth < scopeStack[scopeStack.length - 1].depth) {
        scopeStack.pop();
      }
      continue;
    }
    if (t.type === 'punct' && t.value === ';') {
      if (braceDepth === 0) pendingExport = false;
      continue;
    }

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

    if (t.type === 'ident' && t.value === 'import' && braceDepth === 0) {
      if (next?.type === 'string') {
        addSpec(next.value);
      } else {
        let spec = '';
        let fromIdx = -1;
        for (let j = i + 1; j < tokens.length && j < i + 64; j++) {
          if (tokens[j].type === 'punct' && tokens[j].value === ';') break;
          if (tokens[j].type === 'ident' && tokens[j].value === 'from' && tokens[j + 1]?.type === 'string') {
            spec = tokens[j + 1].value;
            fromIdx = j;
            break;
          }
        }
        if (spec) {
          addSpec(spec);
          // Parse simple named imports: import { a, b as c } from './x'
          let inNamed = false;
          for (let j = i + 1; j < fromIdx; j++) {
            const cur = tokens[j];
            if (cur.type === 'punct' && cur.value === '{') { inNamed = true; continue; }
            if (cur.type === 'punct' && cur.value === '}') { inNamed = false; continue; }
            if (inNamed && cur.type === 'ident' && cur.value !== 'type' && cur.value !== 'as') {
              if (tokens[j + 1]?.type === 'ident' && tokens[j + 1].value === 'as' && tokens[j + 2]?.type === 'ident') {
                out.importBindings.push({ localName: tokens[j + 2].value, importedName: cur.value, spec, isNamespace: false, isDefault: false });
                j += 2;
              } else {
                out.importBindings.push({ localName: cur.value, importedName: cur.value, spec, isNamespace: false, isDefault: false });
              }
            } else if (!inNamed && cur.type === 'ident' && cur.value !== 'type') {
              out.importBindings.push({ localName: cur.value, importedName: 'default', spec, isNamespace: false, isDefault: true });
            }
          }
        }
      }
      continue;
    }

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

    if (braceDepth === 0 && t.type === 'ident') {
      if (t.value === 'function' && next?.type === 'ident') {
        addSym(next.value, 'function', next.line, pendingExport);
        scopeStack.push({ name: next.value, depth: braceDepth + 1 });
        pendingExport = false;
        continue;
      }
      if (t.value === 'class' && next?.type === 'ident') {
        const clsName = next.value;
        addSym(clsName, 'class', next.line, pendingExport);
        let hKind = '';
        for (let j = i + 2; j < tokens.length && j < i + 24; j++) {
          const tok = tokens[j];
          if (tok.type === 'punct' && tok.value === '{') {
            classStack.push({ name: clsName, depth: braceDepth + 1, exported: pendingExport });
            scopeStack.push({ name: clsName, depth: braceDepth + 1 });
            break;
          }
          if (tok.type === 'punct' && tok.value === ';') break;
          if (tok.type === 'ident' && (tok.value === 'extends' || tok.value === 'implements')) {
            hKind = tok.value;
          } else if (hKind && tok.type === 'ident') {
            addInherit(clsName, tok.value, hKind);
          }
        }
        pendingExport = false;
        continue;
      }
      if (t.value === 'interface' && next?.type === 'ident') {
        const ifaceName = next.value;
        addSym(ifaceName, 'interface', next.line, pendingExport);
        for (let j = i + 2; j < tokens.length && j < i + 16; j++) {
          const tok = tokens[j];
          if (tok.type === 'punct' && tok.value === '{') break;
          if (tok.type === 'ident' && tok.value === 'extends' && tokens[j + 1]?.type === 'ident') {
            addInherit(ifaceName, tokens[j + 1].value, 'extends');
          }
        }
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

    if (
      classStack.length > 0 &&
      braceDepth === classStack[classStack.length - 1].depth &&
      t.type === 'ident' &&
      !METHOD_SKIP.has(t.value) &&
      next?.type === 'punct' &&
      next.value === '(' &&
      (prev?.type !== 'punct' || prev?.value === '{' || prev?.value === '}' || prev?.value === ';')
    ) {
      const cls = classStack[classStack.length - 1];
      const fullName = `${cls.name}.${t.value}`;
      addSym(fullName, 'method', t.line, cls.exported, cls.name);
      scopeStack.push({ name: fullName, depth: braceDepth + 1 });
      continue;
    }

    // Call site detection inside functions/methods or top-level
    if (
      t.type === 'ident' &&
      !METHOD_SKIP.has(t.value) &&
      next?.type === 'punct' &&
      next.value === '(' &&
      prev?.value !== 'function' &&
      prev?.value !== 'class'
    ) {
      const receiver = prev?.type === 'punct' && prev.value === '.' && tokens[i - 2]?.type === 'ident'
        ? tokens[i - 2].value
        : '';
      addCall(currentScopeName(), t.value, receiver);
    }
  }

  return out;
}

function extractWithRegex(text) {
  const out = createEmptyExtraction('regex');
  const symSet = new Set();
  let m;
  SYMBOL_RE.lastIndex = 0;
  while ((m = SYMBOL_RE.exec(text)) && out.symbols.length < 120) {
    const name = m[1] || m[2];
    if (name && !symSet.has(name)) {
      symSet.add(name);
      out.symbols.push(name);
      out.symbolMeta.push({ name, kind: 'symbol', line: 1, exported: m[0].trimStart().startsWith('export') });
    }
  }
  const specSet = new Set();
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(text))) {
    if (m[1] && !specSet.has(m[1])) {
      specSet.add(m[1]);
      out.importSpecs.push(m[1]);
    }
  }
  return out;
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

function normalizeEntityKind(raw) {
  switch (String(raw || '').toLowerCase()) {
    case 'file':
    case 'class':
    case 'interface':
    case 'type':
    case 'enum':
    case 'function':
    case 'method':
    case 'variable':
      return String(raw).toLowerCase();
    default:
      return 'symbol';
  }
}

export function buildCodeGraph(filesInput = new Map(), opts = {}) {
  const entries = filesInput instanceof Map
    ? Array.from(filesInput.entries())
    : Object.entries(filesInput || {});
  const allPaths = new Set(entries.map(([p]) => String(p).replace(/\\/g, '/')));
  const nodesMap = new Map();
  const extractedByPath = new Map();
  const edges = [];
  const entities = [];
  const entityMap = new Map();
  const entityEdges = [];
  const entityEdgeKeys = new Set();
  const fileSymbolLookup = new Map(); // filePath -> Map<symbolName, entityId>
  const globalSymbolOwners = new Map(); // shortName -> entityId[]
  let astFiles = 0;
  let lexerFiles = 0;
  let regexFiles = 0;
  let callEdges = 0;
  let inheritEdges = 0;
  let referenceEdges = 0;
  let containsEdges = 0;

  const addEntity = ent => {
    if (!ent?.id || entityMap.has(ent.id)) return;
    entities.push(ent);
    entityMap.set(ent.id, ent);
  };

  const addEntityEdge = (from, to, kind, symbol = '') => {
    if (!from || !to || from === to) return;
    if (!entityMap.has(from) || !entityMap.has(to)) return;
    const key = `${from}|${kind}|${to}`;
    if (entityEdgeKeys.has(key)) return;
    entityEdgeKeys.add(key);
    entityEdges.push({ from, to, kind, ...(symbol ? { symbol } : {}) });
    if (kind === 'calls') callEdges += 1;
    else if (kind === 'extends' || kind === 'implements') inheritEdges += 1;
    else if (kind === 'references') referenceEdges += 1;
    else if (kind === 'contains') containsEdges += 1;
  };

  // Pass 1: extract AST metadata, create file & symbol entities + contains edges
  for (const [rawPath, content] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const text = String(content ?? '');
    const lineCount = text ? text.split(/\r?\n/).length : 0;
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
      exports: extracted.symbolMeta.filter(m => m.exported).map(m => m.name),
      parser: extracted.parser,
      imports: [],
      resolvedImports: [],
      importedBy: [],
      inDegree: 0,
      outDegree: 0,
      lines: lineCount,
    });

    const fileEntId = `file:${filePath}`;
    addEntity({
      id: fileEntId,
      name: filePath,
      kind: 'file',
      path: filePath,
      line: 1,
      endLine: Math.max(1, lineCount),
    });

    const localMap = new Map();
    fileSymbolLookup.set(filePath, localMap);

    for (const meta of extracted.symbolMeta) {
      const entId = `${filePath}#${meta.name}`;
      const parentId = meta.parentName ? `${filePath}#${meta.parentName}` : fileEntId;
      addEntity({
        id: entId,
        name: meta.name,
        kind: normalizeEntityKind(meta.kind),
        path: filePath,
        line: Math.max(1, meta.line || 1),
        ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
        exported: Boolean(meta.exported),
        parentId,
      });
      localMap.set(meta.name, entId);
      addEntityEdge(parentId, entId, 'contains');

      const owners = globalSymbolOwners.get(meta.name) || [];
      owners.push(entId);
      globalSymbolOwners.set(meta.name, owners);
    }
  }

  // Pass 2: resolve file imports + binding maps
  const importBindingLookupByFile = new Map(); // filePath -> Map<localName, { targetFile, importedName, isNamespace }>
  for (const [rawPath] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const fromNode = nodesMap.get(filePath);
    const extracted = extractedByPath.get(filePath);
    if (!fromNode || !extracted) continue;

    const seen = new Set();
    const specToTarget = new Map();
    for (const spec of extracted.importSpecs) {
      const target = resolveImportPath(filePath, spec, allPaths);
      if (!target || target === filePath) continue;
      specToTarget.set(spec, target);
      if (seen.has(target)) continue;
      seen.add(target);
      fromNode.imports.push(target);
      fromNode.resolvedImports.push(target);
      fromNode.outDegree += 1;
      const toNode = nodesMap.get(target);
      if (toNode) {
        toNode.importedBy.push(filePath);
        toNode.inDegree += 1;
      }
      edges.push({ from: filePath, to: target, kind: 'import' });
      addEntityEdge(`file:${filePath}`, `file:${target}`, 'import');
    }

    const bindMap = new Map();
    for (const binding of extracted.importBindings || []) {
      const targetFile = specToTarget.get(binding.spec);
      if (!targetFile) continue;
      bindMap.set(binding.localName, {
        targetFile,
        importedName: binding.importedName,
        isNamespace: Boolean(binding.isNamespace),
        isDefault: Boolean(binding.isDefault),
      });
    }
    importBindingLookupByFile.set(filePath, bindMap);
  }

  // Pass 3: resolve heterogeneous calls, extends/implements, and references edges
  const resolveSymbolTarget = (fromFile, name, receiver = '') => {
    const localSyms = fileSymbolLookup.get(fromFile);
    const bindMap = importBindingLookupByFile.get(fromFile);

    if (receiver === 'this' && localSyms?.has(name)) {
      return localSyms.get(name);
    }

    if (receiver && bindMap?.has(receiver)) {
      const b = bindMap.get(receiver);
      const tgtSyms = fileSymbolLookup.get(b.targetFile);
      if (b.isNamespace && tgtSyms?.has(name)) {
        return tgtSyms.get(name);
      }
      const qualified = `${b.importedName}.${name}`;
      if (tgtSyms?.has(qualified)) return tgtSyms.get(qualified);
      if (tgtSyms?.has(name)) return tgtSyms.get(name);
    }

    // Direct local symbol match
    if (!receiver && localSyms?.has(name)) {
      return localSyms.get(name);
    }

    // Imported binding direct match (e.g., import { helper } from './helper')
    if (!receiver && bindMap?.has(name)) {
      const b = bindMap.get(name);
      const tgtSyms = fileSymbolLookup.get(b.targetFile);
      if (tgtSyms?.has(b.importedName)) return tgtSyms.get(b.importedName);
      if (tgtSyms?.has(name)) return tgtSyms.get(name);
      if (b.isDefault && tgtSyms?.size) {
        for (const [symName, id] of tgtSyms.entries()) {
          if (entityMap.get(id)?.exported) return id;
        }
      }
      return `file:${b.targetFile}`;
    }

    // Receiver method call matching an imported class/instance symbol in global repo only if unique
    if (receiver && name && localSyms?.has(`${receiver}.${name}`)) {
      return localSyms.get(`${receiver}.${name}`);
    }

    // Unique exported cross-file fallback only for imported targets (avoid false positives)
    if (!receiver && name && nodesMap.get(fromFile)?.imports?.length) {
      for (const impFile of nodesMap.get(fromFile).imports) {
        const tgtSyms = fileSymbolLookup.get(impFile);
        if (tgtSyms?.has(name)) return tgtSyms.get(name);
      }
    }

    return '';
  };

  for (const [rawPath] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const extracted = extractedByPath.get(filePath);
    if (!extracted) continue;
    const localSyms = fileSymbolLookup.get(filePath);
    const scopeEntityId = fromSymbol =>
      fromSymbol && localSyms?.has(fromSymbol) ? localSyms.get(fromSymbol) : `file:${filePath}`;

    for (const inh of extracted.rawInherits || []) {
      const fromId = scopeEntityId(inh.fromSymbol);
      const parts = inh.target.split('.');
      const targetId = parts.length === 2
        ? resolveSymbolTarget(filePath, parts[1], parts[0])
        : resolveSymbolTarget(filePath, inh.target);
      if (targetId && targetId !== fromId) {
        addEntityEdge(fromId, targetId, inh.kind, inh.target);
      }
    }

    for (const call of extracted.rawCalls || []) {
      const fromId = scopeEntityId(call.fromSymbol);
      const targetId = resolveSymbolTarget(filePath, call.callee, call.receiver);
      if (targetId && targetId !== fromId) {
        addEntityEdge(fromId, targetId, 'calls', call.callee);
      }
    }

    for (const ref of extracted.rawRefs || []) {
      const fromId = scopeEntityId(ref.fromSymbol);
      const targetId = resolveSymbolTarget(filePath, ref.name);
      if (targetId && targetId !== fromId) {
        addEntityEdge(fromId, targetId, 'references', ref.name);
      }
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
    entities,
    entityMap,
    entityEdges,
    stats: {
      files: nodes.length,
      fileCount: nodes.length,
      symbols: totalSymbols,
      edges: edges.length,
      edgeCount: edges.length,
      astFiles,
      lexerFiles,
      regexFiles,
      entities: entities.length,
      entityEdges: entityEdges.length,
      callEdges,
      inheritEdges,
      referenceEdges,
      containsEdges,
    },
  };
}

export function extractFileGraphInfo(source = '', filePath = 'file.js') {
  const text = String(source ?? '');
  const extracted =
    extractWithTypeScriptAst(filePath, text) ||
    extractWithLexerAst(filePath, text) ||
    extractWithRegex(text);
  return {
    path: String(filePath || '').replace(/\\/g, '/'),
    imports: extracted.importSpecs.slice(),
    symbols: extracted.symbols.slice(),
    exports: extracted.symbolMeta.filter(m => m.exported).map(m => m.name),
    parser: extracted.parser,
  };
}

export function parseFixCommand(input = '') {
  const raw = String(input || '').trim();
  const match = /^\/fix(?:\s+([\s\S]+))?$/i.exec(raw);
  if (!match) return { matched: false, task: '' };
  return { matched: true, task: String(match[1] || '').trim() };
}

export function localizeRelevantFiles(graphOrFiles, query = '', opts = {}) {
  const isGraph = Boolean(
    graphOrFiles &&
    typeof graphOrFiles === 'object' &&
    (graphOrFiles.files instanceof Map || Array.isArray(graphOrFiles.nodes))
  );
  const graph = isGraph ? graphOrFiles : buildCodeGraph(graphOrFiles || new Map());
  const files = opts.files || (isGraph ? undefined : graphOrFiles);
  const iterations = Math.max(1, Math.floor(Number(opts.iterations) || DEFAULT_PPR_ITERATIONS));
  const damping = Number.isFinite(Number(opts.damping)) ? Number(opts.damping) : DEFAULT_PPR_DAMPING;
  const topK = Math.max(1, Math.floor(Number(opts.topK) || DEFAULT_LOCALIZE_TOP_K));
  const res = localizeWithPpr(graph, query, { ...opts, files, topK, iterations, damping });
  const queryTokens = new Set(
    String(query || '').toLowerCase().split(/[^a-z0-9_]+/).filter(t => t.length >= 3)
  );
  const scoredResults = Array.isArray(res?.results)
    ? res.results
        .map(item => {
          const node = graph.files instanceof Map ? graph.files.get(item.path) : null;
          const syms = Array.isArray(node?.symbols) ? node.symbols : [];
          const defHits = syms.filter(s => queryTokens.has(String(s).toLowerCase())).length;
          return defHits > 0 ? { ...item, score: Number((Number(item.score || 0) + defHits * 2.5).toFixed(3)) } : item;
        })
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    : [];
  const basePrompt = String(res?.promptContext || '');
  const promptContext = basePrompt.includes(`${iterations}-iter PPR`)
    ? basePrompt
    : `[${iterations}-iter PPR]\n${basePrompt}`.trim();
  return {
    ...res,
    results: scoredResults,
    iterations,
    damping,
    promptContext,
  };
}

export function searchGraphEntities(graph, query = '', opts = {}) {
  return searchRepoEntities(graph, query, opts);
}

export function expandGraphNeighborhood(graph, seedEntities = [], opts = {}) {
  return expandCallGraphNeighborhood(graph, seedEntities, opts);
}
