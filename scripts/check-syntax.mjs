import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { collectPythonSyntaxTargets, collectSyntaxTargets } from './manifest.mjs';

function resolvePythonBin() {
  for (const candidate of ['python3', 'python']) {
    const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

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

const pyTargets = collectPythonSyntaxTargets();
if (pyTargets.length > 0) {
  const pythonBin = resolvePythonBin();
  if (!pythonBin) {
    console.error(`Python interpreter not found; required to syntax-check ${pyTargets.length} Python file(s).`);
    process.exit(1);
  }
  for (const filePath of pyTargets) {
    if (!fs.existsSync(filePath)) {
      console.error(`Missing Python syntax target: ${filePath}`);
      process.exit(1);
    }
  }
  execFileSync(pythonBin, ['-m', 'py_compile', ...pyTargets], { stdio: 'inherit' });
}

console.log(`Syntax verified (${checked} JS/MJS files, ${pyTargets.length} Python files).`);
