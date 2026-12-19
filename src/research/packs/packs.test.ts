import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_PACK_MANIFESTS,
  createDefaultKernel,
  resolvePackManifestById,
} from './index.js';

test('default kernel registers SBI PO, Code, and Research manifests separately', () => {
  const kernel = createDefaultKernel();
  assert.equal(BUILTIN_PACK_MANIFESTS.length, 3);
  assert.equal(kernel.getActivePack()?.id, 'sbi-po-2027');

  const sbi = kernel.getPack('sbi-po-2027');
  const code = kernel.getPack('software-engineering');
  const research = kernel.getPack('general-research');

  assert.ok(sbi && code && research);
  assert.equal(sbi.profile, 'study');
  assert.equal(code.profile, 'code');
  assert.equal(research.profile, 'research');

  assert.notEqual(sbi.memory.namespace, code.memory.namespace);
  assert.notEqual(sbi.uiEntry, code.uiEntry);
  assert.equal(sbi.capabilities.showAudioCoach, true);
  assert.equal(code.capabilities.showAudioCoach, false);
  assert.equal(code.capabilities.showCodeWorkbench, true);
  assert.equal(sbi.capabilities.showCodeWorkbench, false);
  assert.equal(resolvePackManifestById('software-engineering')?.uiEntry, 'code/index.html');
});

test('SBI PO and Code packs strictly isolate commands and tools', async () => {
  const kernel = createDefaultKernel();

  // Shared command allowed in both
  assert.equal(kernel.canRunCommand('sbi-po-2027', '/help').allowed, true);
  assert.equal(kernel.canRunCommand('software-engineering', '/help').allowed, true);

  // Study commands blocked in Code, Code commands blocked in SBI PO
  assert.equal(kernel.canRunCommand('sbi-po-2027', '/mock').allowed, true);
  assert.equal(kernel.canRunCommand('software-engineering', '/mock').allowed, false);
  assert.equal(kernel.canRunCommand('software-engineering', '/diff').allowed, true);
  assert.equal(kernel.canRunCommand('sbi-po-2027', '/diff').allowed, false);

  // Tool isolation enforced at kernel dispatch boundary
  const bashInStudy = await kernel.dispatchTool({
    packId: 'sbi-po-2027',
    runId: 'study-run',
    toolName: 'bash',
    args: { command: 'rm -rf /' },
  });
  assert.equal(bashInStudy.allowed, false);
  assert.equal(bashInStudy.decision, 'deny');

  const flashcardsInCode = await kernel.dispatchTool({
    packId: 'software-engineering',
    runId: 'code-run',
    toolName: 'flashcard_review',
  });
  assert.equal(flashcardsInCode.allowed, false);
  assert.equal(flashcardsInCode.decision, 'deny');

  // Shared tool allowed in both
  const kbInStudy = await kernel.dispatchTool({
    packId: 'sbi-po-2027',
    runId: 'study-run',
    toolName: 'kb_search',
    args: { query: 'syllogism' },
  });
  const kbInCode = await kernel.dispatchTool({
    packId: 'software-engineering',
    runId: 'code-run',
    toolName: 'kb_search',
    args: { query: 'backoff strategy' },
  });
  assert.equal(kbInStudy.allowed, true);
  assert.equal(kbInCode.allowed, true);

  // Pack storage stays isolated between SBI PO and Code
  await kernel.getPackStore('sbi-po-2027').set('tracker', ['syllogism']);
  await kernel.getPackStore('software-engineering').set('tracker', ['race-condition']);
  assert.deepEqual(await kernel.getPackStore('sbi-po-2027').get('tracker'), ['syllogism']);
  assert.deepEqual(await kernel.getPackStore('software-engineering').get('tracker'), ['race-condition']);

  assert.equal(kernel.verifyEvidence().valid, true);
});
