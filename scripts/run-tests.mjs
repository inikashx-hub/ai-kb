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

let failedExitCode = 0;

function runSuite(command, args, label, fileCount) {
  console.log(`Running ${label} (${fileCount} files)...`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(`Failed to launch ${label}:`, result.error.message);
    failedExitCode = failedExitCode || 1;
    return;
  }
  if (result.status !== 0) {
    failedExitCode = failedExitCode || result.status || 1;
  }
}

function resolvePythonBin() {
  for (const candidate of ['python3', 'python']) {
    const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

const tsTests = [
  ...walkTests('src', '.test.ts'),
  ...walkTests('scripts', '.test.ts'),
];
const mjsTests = [
  ...walkTests('tests', '.test.mjs'),
  ...walkTests('lib', '.test.mjs'),
];
const pyTests = walkTests('tests', '.py').filter((f) => path.posix.basename(f).startsWith('test_'));

const tsxBin = fs.existsSync('node_modules/.bin/tsx') ? 'node_modules/.bin/tsx' : 'tsx';
if (tsTests.length > 0) {
  runSuite(tsxBin, ['--test', ...tsTests], 'TypeScript unit tests', tsTests.length);
}
if (mjsTests.length > 0) {
  runSuite(process.execPath, ['--test', ...mjsTests], 'JavaScript/MJS tests', mjsTests.length);
}
if (pyTests.length > 0) {
  const pythonBin = resolvePythonBin();
  if (!pythonBin) {
    console.error(`Python interpreter not found; required to run ${pyTests.length} Python test suite(s).`);
    failedExitCode = failedExitCode || 1;
  } else {
    runSuite(
      pythonBin,
      ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'],
      'Python unit tests',
      pyTests.length
    );
  }
}

if (failedExitCode !== 0) {
  process.exit(failedExitCode);
}
