import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  PRO_CUT_VERSION,
  verifyProCutManifestIntegrity,
} from '../web/lib/procut-pruning-core.mjs';
import { runProCutCli } from '../bin/procut-prune.mjs';

test('ProCut CLI offline pipeline prunes built-in prompts, domain packs, and connectors before deploy with zero runtime overhead', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-procut-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const outPath = path.join(tmpDir, 'procut-manifest.json');

  const { manifest, verification } = runProCutCli([
    '--out',
    outPath,
    '--target-reduction',
    '0.74',
  ]);

  assert.equal(verification.ok, true);
  assert.equal(manifest.version, PRO_CUT_VERSION);
  assert.equal(manifest.summary.safetyInvariantsPreserved, true);
  assert.ok(fs.existsSync(outPath), 'Manifest artifact must be written offline');

  const diskManifest = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  assert.equal(verifyProCutManifestIntegrity(diskManifest).ok, true);

  // All 5 static role prompts + 3 domain packs + 4 curated MCP connectors processed
  assert.equal(diskManifest.artifacts.staticPrompts.length, 5);
  assert.equal(diskManifest.artifacts.domainPacks.length, 3);
  assert.equal(diskManifest.artifacts.connectors.length, 4);

  // Significant pre-deploy overhead reduction with safety invariants preserved
  const savedTokens = diskManifest.summary.originalTokens - diskManifest.summary.prunedTokens;
  assert.ok(
    diskManifest.summary.tokenSavingsRatio > 0 && diskManifest.summary.tokenSavingsRatio <= 0.9,
    `Unexpected token savings ratio: ${diskManifest.summary.tokenSavingsRatio}`
  );
  assert.ok(savedTokens > 0, `Expected positive savedTokens, got ${savedTokens}`);

  // Security & isolation invariants remain intact in pruned worker prompt
  const prunedWorkerEntry = diskManifest.artifacts.staticPrompts.find(
    (entry) => entry.targetId === 'tutor_system_prompt:worker'
  );
  const prunedWorker = String(prunedWorkerEntry?.promptText || '');
  assert.ok(prunedWorker.includes('CaMeL') || prunedWorker.includes('$cap_var_'));
  assert.ok(prunedWorker.includes('Fides') || prunedWorker.includes('declassify_run_artifact'));
  assert.ok(prunedWorker.includes('approval'));

  // Zero runtime code / latency on live serving path: serving modules do not import procut
  for (const relPath of [
    'src/research/agents/agent-runtime.ts',
    'src/server/services/chat-loop.ts',
    'workers/worker-workspace/worker.mjs',
    'src/research/studio/domain-packs.ts',
    'src/research/mcp/mcp-directory.ts',
  ]) {
    const src = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.equal(
      src.includes('procut-pruning'),
      false,
      `${relPath} must stay decoupled from offline ProCut optimizer for zero runtime latency`
    );
  }
});
