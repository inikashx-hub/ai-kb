import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { collectSyntaxTargets } from './manifest.mjs';

const targets = collectSyntaxTargets();
let checked = 0;

for (const filePath of targets) {
  if (!fs.existsSync(filePath)) {
    console.error(`Missing syntax target: ${filePath}`);
    process.exit(1);
  }
  execFileSync(process.execPath, ['--check', filePath], { stdio: 'inherit' });
  checked += 1;
}

console.log(`Syntax verified (${checked} JS/MJS files).`);
