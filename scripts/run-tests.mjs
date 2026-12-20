import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function walkTests(dir, suffix, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTests(full, suffix, out);
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      out.push(full);
    }
  }
  return out.sort();
}

function runSuite(command, args, label) {
  console.log(`Running ${label} (${args.length - 1} files)...`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`Failed to launch ${label}:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const tsTests = walkTests('src', '.test.ts');
const mjsTests = [
  ...walkTests('tests', '.test.mjs'),
  ...walkTests('lib', '.test.mjs'),
];

const tsxBin = fs.existsSync('node_modules/.bin/tsx') ? 'node_modules/.bin/tsx' : 'tsx';
if (tsTests.length > 0) {
  runSuite(tsxBin, ['--test', ...tsTests], 'TypeScript unit tests');
}
if (mjsTests.length > 0) {
  runSuite(process.execPath, ['--test', ...mjsTests], 'JavaScript/MJS tests');
}
