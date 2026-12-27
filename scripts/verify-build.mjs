import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { collectRequiredBuildFiles } from './manifest.mjs';

const requiredFiles = collectRequiredBuildFiles();
const missing = requiredFiles.filter((filePath) => !fs.existsSync(filePath));

if (missing.length > 0) {
  console.error(`Missing ${missing.length} required build artifact(s):`);
  for (const filePath of missing) {
    console.error(`  - ${filePath}`);
  }
  process.exit(1);
}

function readCssBundle(entryPath, seen = new Set()) {
  const norm = path.posix.normalize(entryPath.replace(/\\/g, '/'));
  if (seen.has(norm) || !fs.existsSync(norm)) return '';
  seen.add(norm);
  const content = fs.readFileSync(norm, 'utf8');
  const dir = path.posix.dirname(norm);
  return content.replace(/@import\s+(?:url\()?["']?([^"')]+)["']?\)?\s*;/g, (_m, href) => {
    if (/^https?:\/\//i.test(href)) return '';
    return `\n${readCssBundle(path.posix.join(dir, href), seen)}\n`;
  });
}

function extractInlineStyles(html) {
  return [...html.matchAll(/<style(?:\s+[^>]*)?>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
}

function findUndefinedCssVars(cssText, extraDefinedVars = new Set()) {
  const definedVars = new Set([...extraDefinedVars, ...[...cssText.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1])]);
  const usedVars = new Set([...cssText.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  const undefinedVars = [...usedVars].filter((name) => !definedVars.has(name)).sort();
  return { definedVars, undefinedVars };
}

const cssPath = 'web/styles.css';
const css = readCssBundle(cssPath);
const { definedVars, undefinedVars } = findUndefinedCssVars(css);

if (undefinedVars.length > 0) {
  console.error(`Undefined CSS custom properties in ${cssPath}: ${undefinedVars.join(', ')}`);
  process.exit(1);
}

const indexHtml = fs.readFileSync('index.html', 'utf8');
const templateHtml = fs.readFileSync('web/template.html', 'utf8');
const normalizeTemplate = (html) =>
  html
    .replace(/data-root="__SITE_ROOT__"/g, 'data-root="./"')
    .replace(/__ASSET_BASE__/g, './')
    .replace(
      /(<script id="kb-data" type="application\/json">)[\s\S]*?(<\/script>)/,
      '$1__DATA_JSON__$2'
    );
if (normalizeTemplate(indexHtml) !== normalizeTemplate(templateHtml)) {
  console.error('Template drift detected: index.html diverges from web/template.html outside placeholder tokens.');
  process.exit(1);
}

for (const [htmlPath, html] of [['index.html', indexHtml], ['web/template.html', templateHtml]]) {
  const inlineCss = extractInlineStyles(html);
  if (inlineCss.trim()) {
    const check = findUndefinedCssVars(inlineCss, definedVars);
    if (check.undefinedVars.length > 0) {
      console.error(`Undefined CSS custom properties in ${htmlPath}: ${check.undefinedVars.join(', ')}`);
      process.exit(1);
    }
  }
}

const kbTemplatePath = 'web/kb-template.html';
const kbHtml = fs.readFileSync(kbTemplatePath, 'utf8');
if (!kbHtml.includes('__DATA_JSON__')) {
  console.error(`Missing required __DATA_JSON__ placeholder in ${kbTemplatePath}.`);
  process.exit(1);
}
const kbCssCheck = findUndefinedCssVars(extractInlineStyles(kbHtml));
if (kbCssCheck.undefinedVars.length > 0) {
  console.error(`Undefined CSS custom properties in ${kbTemplatePath}: ${kbCssCheck.undefinedVars.join(', ')}`);
  process.exit(1);
}
let kbScriptCount = 0;
for (const m of kbHtml.matchAll(/<script(?:\s+([^>]*))?>([\s\S]*?)<\/script>/gi)) {
  const attrs = m[1] || '';
  if (/\bsrc\s*=/.test(attrs)) continue;
  const code = m[2];
  if (!code.trim()) continue;
  try {
    new vm.Script(code, { filename: `${kbTemplatePath}#script${kbScriptCount}` });
  } catch (err) {
    console.error(`Invalid inline script #${kbScriptCount} in ${kbTemplatePath}: ${err.message}`);
    process.exit(1);
  }
  kbScriptCount += 1;
}

const COMPILED_DIR_PAIRS = [
  ['src/research', 'web/research'],
  ['src/web', 'web/dist'],
  ['src/server', 'dist/server'],
  ['src/lib', 'dist/lib'],
];

function walkDirFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walkDirFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

export function findOrphanCompiledFiles(pairs = COMPILED_DIR_PAIRS) {
  const orphans = [];
  for (const [srcDir, outDir] of pairs) {
    if (!fs.existsSync(outDir)) continue;
    const allowed = new Set();
    for (const f of walkDirFiles(srcDir)) {
      if (!f.endsWith('.ts') || f.endsWith('.test.ts') || f.endsWith('.d.ts')) continue;
      const stem = path.posix.relative(srcDir, f).replace(/\.ts$/, '');
      for (const ext of ['.js', '.js.map', '.d.ts', '.d.ts.map']) {
        allowed.add(path.posix.join(outDir, stem + ext));
      }
    }
    for (const f of walkDirFiles(outDir)) {
      if (f.endsWith('.tsbuildinfo')) continue;
      if (!/\.(?:d\.ts\.map|js\.map|d\.ts|js)$/.test(f)) continue;
      if (!allowed.has(f)) orphans.push(f);
    }
  }
  return orphans.sort();
}

function pruneEmptyDirs(dir, stopRoot) {
  if (!fs.existsSync(dir) || dir === stopRoot) return;
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    pruneEmptyDirs(path.posix.dirname(dir), stopRoot);
  }
}

const pruneMode = process.argv.includes('--prune');
let orphans = findOrphanCompiledFiles();
if (orphans.length > 0 && pruneMode) {
  for (const filePath of orphans) {
    fs.unlinkSync(filePath);
    const outRoot = COMPILED_DIR_PAIRS.find(([, outDir]) => filePath.startsWith(`${outDir}/`))?.[1] || '';
    if (outRoot) pruneEmptyDirs(path.posix.dirname(filePath), outRoot);
  }
  console.log(`Pruned ${orphans.length} orphaned compiled file(s).`);
  orphans = findOrphanCompiledFiles();
}
if (orphans.length > 0) {
  console.error(`Found ${orphans.length} orphaned compiled file(s) with no matching TypeScript source (run with --prune to remove):`);
  for (const filePath of orphans) {
    console.error(`  - ${filePath}`);
  }
  process.exit(1);
}

export function findStaleCompiledFiles(pairs = COMPILED_DIR_PAIRS) {
  const stale = [];
  for (const [srcDir, outDir] of pairs) {
    if (!fs.existsSync(srcDir)) continue;
    for (const srcFile of walkDirFiles(srcDir)) {
      if (!srcFile.endsWith('.ts') || srcFile.endsWith('.test.ts') || srcFile.endsWith('.d.ts')) continue;
      const rel = path.posix.relative(srcDir, srcFile).replace(/\.ts$/, '.js');
      const outFile = path.posix.join(outDir, rel);
      if (!fs.existsSync(outFile)) {
        stale.push({ srcFile, outFile, reason: 'missing' });
        continue;
      }
      const srcMtime = fs.statSync(srcFile).mtimeMs;
      const outMtime = fs.statSync(outFile).mtimeMs;
      if (outMtime < srcMtime) {
        stale.push({ srcFile, outFile, reason: 'older-than-source' });
      }
    }
  }
  return stale;
}

export function findResearchParityMismatches(distDir = 'dist/research', webDir = 'web/research') {
  const mismatches = [];
  if (!fs.existsSync(distDir)) return mismatches;
  for (const distFile of walkDirFiles(distDir)) {
    if (!distFile.endsWith('.js')) continue;
    const rel = path.posix.relative(distDir, distFile);
    const webFile = path.posix.join(webDir, rel);
    if (!fs.existsSync(webFile)) {
      mismatches.push({ rel, reason: 'missing-in-web', distFile, webFile });
      continue;
    }
    const distCode = fs.readFileSync(distFile, 'utf8').replace(/\r\n/g, '\n');
    const webCode = fs.readFileSync(webFile, 'utf8').replace(/\r\n/g, '\n');
    if (distCode !== webCode) {
      mismatches.push({
        rel,
        reason: 'content-mismatch',
        distFile,
        webFile,
        distBytes: distCode.length,
        webBytes: webCode.length,
      });
    }
  }
  return mismatches;
}

const staleOutputs = findStaleCompiledFiles();
if (staleOutputs.length > 0) {
  console.error(`Found ${staleOutputs.length} missing or stale compiled file(s) (remove stale *.tsbuildinfo and rebuild):`);
  for (const item of staleOutputs) {
    console.error(`  - ${item.outFile} (${item.reason} vs ${item.srcFile})`);
  }
  process.exit(1);
}

const parityMismatches = findResearchParityMismatches();
if (parityMismatches.length > 0) {
  console.error(`Found ${parityMismatches.length} dist/research vs web/research mismatch(es) (run: rm -f tsconfig.research.tsbuildinfo && npm run build):`);
  for (const item of parityMismatches) {
    const detail = item.reason === 'content-mismatch' ? `dist=${item.distBytes}B vs web=${item.webBytes}B` : item.reason;
    console.error(`  - ${item.rel} (${detail})`);
  }
  process.exit(1);
}

// Intentional emission boundary: tsconfig.research.json emits all src/research/**/*.ts into
// web/research/, while tsconfig.server.json emits only the subset transitively imported by
// src/server/ into dist/research/. Parity is enforced above for every shared .js output.
const checkedResearchJs = walkDirFiles('dist/research').filter((f) => f.endsWith('.js')).length;
const totalWebResearchJs = walkDirFiles('web/research').filter((f) => f.endsWith('.js')).length;
console.log(
  `Build verified (${requiredFiles.length} artifacts, 0 orphaned outputs, ${checkedResearchJs}/${totalWebResearchJs} research parity checks, ${definedVars.size} CSS tokens, ${kbTemplatePath}: ${kbCssCheck.definedVars.size} tokens / ${kbScriptCount} inline scripts).`
);
