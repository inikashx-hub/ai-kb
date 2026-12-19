import test from 'node:test';
import assert from 'node:assert/strict';
import { createKernelRuntime } from './kernel-runtime.js';

test('server kernel runtime syncs custom packs and preserves workspace isolation', () => {
  const runtime = createKernelRuntime();
  runtime.syncWorkspacePacks('ws-alpha', {
    activePackId: 'software-engineering',
    packs: [
      {
        id: 'custom-exam',
        name: 'UPSC Prep',
        shortLabel: 'UPSC',
        tagline: 'Civil services study pack',
        workspaceSlots: [],
      },
    ],
  });

  const alphaSummary = runtime.getWorkspaceKernelSummary('ws-alpha');
  const betaSummary = runtime.getWorkspaceKernelSummary('ws-beta');

  assert.equal(alphaSummary.activePackId, 'software-engineering');
  assert.ok(alphaSummary.packs.some(p => p.id === 'custom-exam'));
  assert.equal(betaSummary.activePackId, 'sbi-po-2027');
  assert.ok(!betaSummary.packs.some(p => p.id === 'custom-exam'));
});

test('server kernel runtime blocks pack-denied tools and allows compatible dynamic tools', async () => {
  const runtime = createKernelRuntime();

  const bashInStudy = await runtime.evaluateToolWithKernel({
    workspaceId: 'ws-test',
    packId: 'sbi-po-2027',
    runId: 'run-1',
    toolName: 'bash',
  });
  assert.equal(bashInStudy.allowed, false);
  assert.equal(bashInStudy.policy, 'kernel_pack_denied_tool');

  const flashcardsInCode = await runtime.evaluateToolWithKernel({
    workspaceId: 'ws-test',
    packId: 'software-engineering',
    runId: 'run-2',
    toolName: 'flashcard_review',
  });
  assert.equal(flashcardsInCode.allowed, false);
  assert.equal(flashcardsInCode.policy, 'kernel_pack_denied_tool');

  // Dynamic MCP/Workspace tools not explicitly denied still pass through smoothly
  const mcpTool = await runtime.evaluateToolWithKernel({
    workspaceId: 'ws-test',
    packId: 'sbi-po-2027',
    runId: 'run-1',
    toolName: 'mcp_drive_list_files',
  });
  assert.equal(mcpTool.allowed, true);
  assert.equal(mcpTool.policy, 'kernel_pack_compatible_passthrough');

  // Strict allowlist mode rejects unlisted tools
  const strictDenied = await runtime.evaluateToolWithKernel({
    workspaceId: 'ws-test',
    packId: 'sbi-po-2027',
    runId: 'run-1',
    toolName: 'mcp_drive_list_files',
    enforceStrictAllowlist: true,
  });
  assert.equal(strictDenied.allowed, false);
  assert.equal(strictDenied.policy, 'kernel_pack_allowlist');

  assert.equal(runtime.getKernelForWorkspace('ws-test').verifyEvidence().valid, true);
});
