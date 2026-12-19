import test from 'node:test';
import assert from 'node:assert/strict';
import { createKernel, buildNamespacedKey, validateScopedKey } from './index.js';
import type { PackManifest } from './types.js';
import { getBuiltInDomainPack } from '../studio/domain-packs.js';

function makeMinimalManifest(overrides: Partial<PackManifest> = {}): PackManifest {
  const domainPack = getBuiltInDomainPack('sbi-po-2027');
  return {
    id: overrides.id || 'pack-a',
    name: overrides.name || 'Pack A',
    shortLabel: overrides.shortLabel || 'A',
    tagline: overrides.tagline || 'Test pack A',
    profile: overrides.profile || 'study',
    version: 1,
    isBuiltIn: false,
    uiEntry: overrides.uiEntry || 'web/index.html',
    connectorProviders: overrides.connectorProviders || ['google_workspace'],
    slots: domainPack.workspaceSlots.slice(0, 2),
    capabilities: {
      showStudio: true,
      showAudioCoach: false,
      showCardsDueStat: false,
      showCodeWorkbench: false,
      showCodeSlashTools: false,
      showRepoConnectors: false,
      navPacksLabel: 'Packs',
      navJourneyLabel: 'Log',
      mobileArtifactsLabel: 'Artifacts',
      moreMenuAriaLabel: 'More tools',
      packKindLabel: 'Test Pack',
    },
    commands: overrides.commands || [{ name: 'alpha', description: 'Alpha command', scope: 'pack' }],
    tools: overrides.tools || {
      allowedTools: ['kb_search', 'echo'],
      deniedTools: ['bash'],
      allowExternalNetwork: false,
      allowProcessExec: false,
      requireEndorsementForExec: true,
      onViolation: 'deny',
    },
    memory: overrides.memory || {
      namespace: overrides.id || 'pack-a',
      untrustedShareRatio: 0.25,
      maxContextTokens: 40_000,
      maxContextBytes: 160_000,
      trustedPolicyTokens: 2_000,
    },
    routing: overrides.routing || {
      thinkingLevel: 'medium',
    },
    domainPack,
  };
}

test('pack registration guards duplicates and switches active pack cleanly', () => {
  const kernel = createKernel();
  kernel.registerPack(makeMinimalManifest({ id: 'alpha', name: 'Alpha' }));
  kernel.registerPack(makeMinimalManifest({ id: 'beta', name: 'Beta' }));

  assert.equal(kernel.getActivePack()?.id, 'alpha');
  assert.equal(kernel.listPacks().length, 2);

  assert.throws(() => kernel.registerPack(makeMinimalManifest({ id: 'alpha', name: 'Dup' })));
  kernel.registerPack(makeMinimalManifest({ id: 'alpha', name: 'Alpha v2' }), { replace: true });
  assert.equal(kernel.getPack('alpha')?.name, 'Alpha v2');

  kernel.setActivePack('beta');
  assert.equal(kernel.getActivePack()?.id, 'beta');

  assert.equal(kernel.unregisterPack('beta'), true);
  assert.equal(kernel.getActivePack()?.id, 'alpha');
});

test('pack-scoped store isolates keys, blocks smuggling, and enforces bridge grants', async () => {
  let currentMs = Date.parse('2026-12-18T12:00:00Z');
  const kernel = createKernel({ now: () => new Date(currentMs) });
  kernel.registerPack(makeMinimalManifest({ id: 'study' }));
  kernel.registerPack(makeMinimalManifest({ id: 'code' }));

  const studyStore = kernel.getPackStore('study');
  const codeStore = kernel.getPackStore('code');

  await studyStore.set('notes/algo', { topic: 'BFS' });
  await studyStore.set('private/mock-score', { score: 78 });
  await codeStore.set('notes/algo', { topic: 'Dijkstra' });

  assert.deepEqual(await studyStore.get('notes/algo'), { topic: 'BFS' });
  assert.deepEqual(await codeStore.get('notes/algo'), { topic: 'Dijkstra' });
  assert.deepEqual(await studyStore.listKeys(), ['notes/algo', 'private/mock-score']);
  assert.deepEqual(await codeStore.listKeys(), ['notes/algo']);

  // Namespace smuggling & traversal rejected
  assert.throws(() => validateScopedKey('pack:study:private/mock-score'));
  assert.throws(() => validateScopedKey('../study/private'));
  assert.equal(buildNamespacedKey('study', 'notes/algo'), 'pack:study:notes/algo');

  // Cross-pack read denied without bridge grant
  const denied = await codeStore.readFromBridge('study', 'notes/algo');
  assert.equal(denied.allowed, false);

  // Explicit prefix-scoped bridge grant permits only matching prefix
  const grant = kernel.grantBridge({
    fromPackId: 'study',
    toPackId: 'code',
    keyPrefix: 'notes/',
    reason: 'Share algorithm notes with code pack',
    grantedBy: 'user',
    expiresAt: '2026-12-18T13:00:00Z',
  });
  const allowed = await codeStore.readFromBridge<{ topic: string }>('study', 'notes/algo');
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.value?.topic, 'BFS');
  assert.equal(allowed.grantId, grant.id);

  const privateBlocked = await codeStore.readFromBridge('study', 'private/mock-score');
  assert.equal(privateBlocked.allowed, false);

  // Expired grant stops working
  currentMs = Date.parse('2026-12-18T14:00:00Z');
  const expired = await codeStore.readFromBridge('study', 'notes/algo');
  assert.equal(expired.allowed, false);

  // Revoke removes grant and logs evidence
  assert.equal(kernel.revokeBridge(grant.id), true);
  assert.equal(kernel.listBridges().length, 0);
  assert.equal(kernel.verifyEvidence().valid, true);
});

test('dispatchTool enforces allowlist, deniedTools, handler execution, and evidence hash chain', async () => {
  const kernel = createKernel();
  kernel.registerPack(
    makeMinimalManifest({
      id: 'study',
      tools: {
        allowedTools: ['echo', 'kb_search'],
        deniedTools: ['bash', 'echo_blocked'],
        allowExternalNetwork: false,
        allowProcessExec: false,
        requireEndorsementForExec: true,
        onViolation: 'deny',
      },
    })
  );
  kernel.registerToolHandler('echo', async (args, ctx) => {
    await ctx.store.set('lastEcho', args.text);
    return { echoed: args.text, pack: ctx.pack.id };
  });

  const deniedRes = await kernel.dispatchTool({
    packId: 'study',
    runId: 'run-1',
    toolName: 'bash',
    args: { cmd: 'ls' },
  });
  assert.equal(deniedRes.allowed, false);
  assert.equal(deniedRes.stage, 'allowlist');
  assert.equal(deniedRes.policy, 'kernel_pack_denied_tool');

  const outsideRes = await kernel.dispatchTool({
    packId: 'study',
    runId: 'run-1',
    toolName: 'git_push',
  });
  assert.equal(outsideRes.allowed, false);
  assert.equal(outsideRes.stage, 'allowlist');
  assert.equal(outsideRes.policy, 'kernel_pack_allowlist');

  const okRes = await kernel.dispatchTool<{ echoed: string; pack: string }>({
    packId: 'study',
    runId: 'run-1',
    toolName: 'echo',
    args: { text: 'hello-kernel' },
  });
  assert.equal(okRes.allowed, true);
  assert.deepEqual(okRes.output, { echoed: 'hello-kernel', pack: 'study' });
  assert.equal(await kernel.getPackStore('study').get('lastEcho'), 'hello-kernel');

  const check = kernel.verifyEvidence();
  assert.equal(check.valid, true);
  assert.equal(check.entryCount, 3);
});

test('routeRun returns isolated compression budgets and model cascade plan', () => {
  const kernel = createKernel();
  kernel.registerPack(
    makeMinimalManifest({
      id: 'research',
      memory: {
        namespace: 'research',
        untrustedShareRatio: 0.2,
        maxContextTokens: 50_000,
        maxContextBytes: 200_000,
        trustedPolicyTokens: 2_000,
      },
      routing: {
        primaryModel: 'gemini-4-hydrogen',
        fallbackModels: ['gemini-2.5-flash'],
        thinkingLevel: 'high',
      },
    })
  );

  const plan = kernel.routeRun({
    packId: 'research',
    keys: ['k1', 'k2'],
  });
  assert.equal(plan.packId, 'research');
  assert.equal(plan.memoryNamespace, 'research');
  assert.equal(plan.primaryModel, 'gemini-4-hydrogen');
  assert.equal(plan.thinkingLevel, 'high');
  assert.ok(plan.modelSequence.length >= 2);
  assert.equal(plan.compressionBudgets.isolated, true);
  assert.equal(plan.compressionBudgets.policyFloorProtected, true);
  assert.equal(plan.compressionBudgets.remainingTokens, 48_000);
  assert.equal(plan.compressionBudgets.untrustedMaxTokens, 9_600);
});
