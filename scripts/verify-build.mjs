import fs from 'node:fs';
import path from 'node:path';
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

const cssPath = 'web/styles.css';
const css = readCssBundle(cssPath);
const definedVars = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const usedVars = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
const undefinedVars = [...usedVars].filter((name) => !definedVars.has(name)).sort();

if (undefinedVars.length > 0) {
  console.error(`Undefined CSS custom properties in ${cssPath}: ${undefinedVars.join(', ')}`);
  process.exit(1);
}

console.log(`Build verified (${requiredFiles.length} artifacts, ${definedVars.size} CSS tokens).`);
