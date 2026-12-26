import fs from 'node:fs';
import path from 'node:path';

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (entry.isFile() && predicate(full)) out.push(full);
  }
  return out.sort();
}

function walkTs(dir, out = []) {
  return walkFiles(dir, (f) => f.endsWith('.ts') && !f.endsWith('.test.ts'), out);
}

function findSccs(files, { includeMjs = false } = {}) {
  const fileSet = new Set(files.map((f) => path.posix.normalize(f)));
  const edges = new Map();
  for (const f of fileSet) edges.set(f, []);

  const impRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const f of fileSet) {
    const txt = fs.readFileSync(f, 'utf8');
    const seen = new Set();
    let m;
    while ((m = impRe.exec(txt)) !== null) {
      const spec = m[1] || m[2];
      if (!spec || !spec.startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(f), spec));
      const cands = includeMjs
        ? [base, `${base}.mjs`, `${base}.js`, base.replace(/\.js$/, '.ts'), `${base}.ts`, path.posix.join(base, 'index.ts')]
        : [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, path.posix.join(base, 'index.ts')];
      const tgt = cands.find((c) => fileSet.has(c));
      if (tgt && tgt !== f && !seen.has(tgt)) {
        seen.add(tgt);
        edges.get(f).push(tgt);
      }
    }
  }

  let idx = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function strong(v) {
    index.set(v, idx);
    low.set(v, idx);
    idx += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of edges.get(v) || []) {
      if (!index.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) sccs.push(scc.sort());
    }
  }

  for (const v of fileSet) {
    if (!index.has(v)) strong(v);
  }
  return sccs;
}

const errors = [];

// 1. Disallow circular dependencies inside src/web, src/server, and src/research
for (const layer of ['src/web', 'src/server', 'src/research']) {
  const sccs = findSccs(walkTs(layer));
  for (const scc of sccs) {
    errors.push(`Circular dependency in ${layer} (${scc.length} files): ${scc.join(' <-> ')}`);
  }
}

// 1b. Disallow circular dependencies across Node/Worker/code runtime modules (server*.mjs, lib/, bin/, workers/, code/)
const runtimeMjsFiles = [
  ...fs.readdirSync('.').filter((n) => /^server.*\.m?js$/.test(n)).sort(),
  ...walkFiles('lib', (f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')),
  ...walkFiles('bin', (f) => f.endsWith('.mjs')),
  ...walkFiles('workers', (f) => f.endsWith('.mjs')),
  ...walkFiles('code', (f) => f.endsWith('.mjs')),
];
for (const scc of findSccs(runtimeMjsFiles, { includeMjs: true })) {
  errors.push(`Circular dependency in JS/MJS runtime (${scc.length} files): ${scc.join(' <-> ')}`);
}

// 2. Disallow src/server importing compiled artifacts from web/research/ or web/dist/
const impRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
for (const f of walkTs('src/server')) {
  const txt = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = impRe.exec(txt)) !== null) {
    const spec = m[1] || m[2];
    if (spec && (spec.includes('web/research/') || spec.includes('web/dist/'))) {
      errors.push(`Forbidden compiled-artifact import: ${f} -> ${spec}`);
    }
  }
}

// 3. Disallow node:* built-in imports inside browser-shared layers (including semicolon-less & multi-line)
const nodeImpRe = /^\s*(?:import|export)\s+(?:type\s+)?(?:[A-Za-z0-9_*,{}\s]+?\s+from\s+)?["'](node:[^"']+)["']/gm;
const nodeDynImpRe = /(?<!["'`])\bimport\s*\(\s*["'](node:[^"']+)["']\s*\)/g;
function checkNoNodeImports(filePath, label) {
  const txt = fs.readFileSync(filePath, 'utf8');
  let m;
  while ((m = nodeImpRe.exec(txt)) !== null) {
    errors.push(`Node-only import in ${label}: ${filePath} -> ${m[1]}`);
  }
  while ((m = nodeDynImpRe.exec(txt)) !== null) {
    errors.push(`Dynamic node-only import in ${label}: ${filePath} -> ${m[1]}`);
  }
}
for (const layer of ['src/research', 'src/web']) {
  for (const f of walkTs(layer)) checkNoNodeImports(f, 'shared/browser module');
}
for (const f of walkFiles('web/lib', (p) => p.endsWith('.mjs'))) {
  checkNoNodeImports(f, 'browser core module');
}

// 4. Disallow new phantom relative imports in src/web (all except documented pre-existing API mismatch)
const PHANTOM_ALLOWLIST = [
  // Pre-existing API mismatch noted in src/types/legacy-modules.d.ts
  'src/web/features/playground/drive-bridge.ts -> ../../../lib/playground-drive-bridge.mjs',
  'src/web/features/playground/runners-and-events.ts -> ../../../lib/playground-drive-bridge.mjs',
  'src/web/features/playground/state.ts -> ../../../lib/playground-drive-bridge.mjs',
];
const seenPhantom = [];
for (const f of walkTs('src/web')) {
  const txt = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = impRe.exec(txt)) !== null) {
    const spec = m[1] || m[2];
    if (!spec || !spec.startsWith('.')) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(f), spec));
    const cands = [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, path.posix.join(base, 'index.ts')];
    if (!cands.some((c) => fs.existsSync(c))) {
      const key = `${f} -> ${spec}`;
      if (!seenPhantom.includes(key)) seenPhantom.push(key);
      if (!PHANTOM_ALLOWLIST.includes(key)) {
        errors.push(`Phantom relative import in src/web (resolve via src/research/*.js): ${key}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error('Boundary check failed:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `Boundaries verified (0 TS/MJS cycles; ${runtimeMjsFiles.length} runtime modules; 0 compiled-artifact imports from src/server; 0 node:* imports in src/research, src/web, or web/lib; ${seenPhantom.length}/${PHANTOM_ALLOWLIST.length} allowlisted legacy phantom imports in src/web).`
);
