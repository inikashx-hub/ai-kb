import fs from 'node:fs';
import path from 'node:path';

function listMatchingFiles(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name))
    .map((entry) => path.posix.join(dir, entry.name))
    .sort();
}

function listWorkerEntrypoints(workersDir) {
  if (!fs.existsSync(workersDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(workersDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const subDir = path.posix.join(workersDir, entry.name);
    for (const child of fs.readdirSync(subDir, { withFileTypes: true })) {
      if (child.isFile() && child.name.endsWith('.mjs')) {
        results.push(path.posix.join(subDir, child.name));
      } else if (child.isDirectory() && child.name === 'lib') {
        const libDir = path.posix.join(subDir, child.name);
        for (const libChild of fs.readdirSync(libDir, { withFileTypes: true })) {
          if (libChild.isFile() && libChild.name.endsWith('.mjs')) {
            results.push(path.posix.join(libDir, libChild.name));
          }
        }
      }
    }
  }
  return results.sort();
}

export function collectSyntaxTargets(rootDir = '.') {
  const rel = (p) => path.posix.join(rootDir === '.' ? '' : rootDir, p);
  const rootServers = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^server(?:-[\w-]+)?\.m?js$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const targets = [
    'dist/server/index.js',
    'dist/lib/decisions.js',
    'web/dist/app.js',
    'web/app.js',
    'lib/decisions.js',
    'sw.js',
    ...rootServers,
    ...listMatchingFiles(rel('code'), (name) => name.endsWith('.mjs')),
    ...listMatchingFiles(rel('bin'), (name) => name.endsWith('.mjs')),
    ...listMatchingFiles(rel('scripts'), (name) => name.endsWith('.mjs')),
    ...listMatchingFiles(rel('lib'), (name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs')),
    ...listMatchingFiles(rel('web/lib'), (name) => name.endsWith('.mjs')),
    ...listWorkerEntrypoints(rel('workers')),
  ];

  return [...new Set(targets)].sort();
}

export function collectPythonSyntaxTargets(rootDir = '.') {
  const rel = (p) => path.posix.join(rootDir === '.' ? '' : rootDir, p);
  const rootPy = listMatchingFiles(rootDir, (name) => name.endsWith('.py'));
  const testPy = listMatchingFiles(rel('tests'), (name) => name.startsWith('test_') && name.endsWith('.py'));
  const targets = [
    ...rootPy,
    ...listMatchingFiles(rel('kb_build'), (name) => name.endsWith('.py')),
    ...listMatchingFiles(rel('kb_semantic'), (name) => name.endsWith('.py')),
    ...testPy,
  ];
  return [...new Set(targets)].sort();
}

export function collectRequiredBuildFiles() {
  const staticAssets = [
    'index.html',
    'code/index.html',
    'code/styles.css',
    'web/template.html',
    'web/kb-template.html',
    'web/styles.css',
    'web/dist/core/state.js',
    'web/dist/core/helpers.js',
    'manifest.webmanifest',
  ];
  return [...new Set([...staticAssets, ...collectSyntaxTargets()])].sort();
}
