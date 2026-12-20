import fs from 'node:fs';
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

const cssPath = 'web/styles.css';
const css = fs.readFileSync(cssPath, 'utf8');
const definedVars = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const usedVars = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
const undefinedVars = [...usedVars].filter((name) => !definedVars.has(name)).sort();

if (undefinedVars.length > 0) {
  console.error(`Undefined CSS custom properties in ${cssPath}: ${undefinedVars.join(', ')}`);
  process.exit(1);
}

console.log(`Build verified (${requiredFiles.length} artifacts, ${definedVars.size} CSS tokens).`);
