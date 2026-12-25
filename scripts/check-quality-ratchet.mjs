import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BASELINE_PATH = path.join(ROOT, '.quality-baseline.json');
const SKIP_DIRS = ['node_modules', '.git', 'dist', '.data', 'coverage'];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.includes(ent.name)) continue;
    const full = path.join(dir, ent.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (ent.isDirectory()) {
      if (rel === 'web/dist' || rel === 'web/research') continue;
      walk(full, out);
    } else {
      out.push({ full, rel });
    }
  }
  return out;
}

export function measureQualityMetrics() {
  const files = walk(ROOT).filter(
    ({ rel }) => /\.(ts|mjs|js)$/.test(rel) && !/\.test\.(ts|mjs|js)$/.test(rel) && !rel.endsWith('.d.ts')
  );
  let anyCount = 0;
  let tsNoCheck = 0;
  let emptyCatch = 0;
  let innerHtml = 0;
  let topSingletons = 0;

  for (const { full, rel } of files) {
    const txt = fs.readFileSync(full, 'utf8');
    if (rel.endsWith('.ts')) {
      anyCount += (txt.match(/(?::\s*any\b|\bas\s+any\b|<any>)/g) || []).length;
      if (/^\s*\/\/\s*@ts-nocheck\b/m.test(txt)) {
        tsNoCheck += 1;
      }
    }
    emptyCatch += (
      txt.match(
        /catch\s*(?:\(\s*([A-Za-z0-9_$]+)?\s*(?::\s*[^)]*)?\))?\s*\{\s*(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*)\s*)*\}/g
      ) || []
    ).length;
    emptyCatch += (txt.match(/catch\s*\(\s*([A-Za-z0-9_$]+)\s*(?::\s*[^)]*)?\)\s*\{\s*void\s+\1\s*;?\s*\}/g) || []).length;
    innerHtml += (txt.match(/\.innerHTML\s*=/g) || []).length;
    topSingletons += (txt.match(/^(?:export\s+)?const\s+[A-Za-z0-9_]+\s*=\s*new\s+(?:Map|Set)\s*\(/gm) || []).length;
  }

  return { fileCount: files.length, anyCount, tsNoCheck, emptyCatch, innerHtml, topSingletons };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`Missing ${path.basename(BASELINE_PATH)}.`);
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const current = measureQualityMetrics();
  const keys = ['anyCount', 'tsNoCheck', 'emptyCatch', 'innerHtml', 'topSingletons'];
  const regressions = [];
  const improvements = [];

  for (const key of keys) {
    const baseVal = Number(baseline[key]);
    const curVal = Number(current[key]);
    if (!Number.isFinite(baseVal)) continue;
    if (curVal > baseVal) {
      regressions.push(`${key}: ${curVal} > baseline ${baseVal} (+${curVal - baseVal})`);
    } else if (curVal < baseVal) {
      improvements.push(`${key}: ${curVal} < baseline ${baseVal} (-${baseVal - curVal})`);
    }
  }

  if (regressions.length > 0) {
    console.error('Quality ratchet failed (regressions above .quality-baseline.json):');
    for (const line of regressions) console.error(`  - ${line}`);
    process.exit(1);
  }

  const summary = keys.map(k => `${k}=${current[k]}/${baseline[k]}`).join(', ');
  console.log(`Quality ratchet verified (${current.fileCount} files; ${summary}).`);
  if (improvements.length > 0) {
    console.log(`Improvements available to tighten in .quality-baseline.json: ${improvements.join('; ')}`);
  }
}
