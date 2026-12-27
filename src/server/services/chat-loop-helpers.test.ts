import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTutorSystemPromptCore } from '../../research/agents/agent-runtime.js';
import {
  buildSynthesizeSystemInstruction,
  extractSubagentJsonSummary,
  filterAllowedMcpConnectors,
  pickSubagentModelForTier,
} from './chat-loop-helpers.js';

test('filterAllowedMcpConnectors respects wildcards and explicit mcp:id allowlists', () => {
  const connectors = [{ id: 'github' }, { id: 'linear' }, { id: 'slack' }];
  assert.deepEqual(filterAllowedMcpConnectors(connectors, []), connectors);
  assert.deepEqual(filterAllowedMcpConnectors(connectors, ['mcp:*']), connectors);
  assert.deepEqual(
    filterAllowedMcpConnectors(connectors, ['mcp:github', 'slack']).map((c) => c.id),
    ['github', 'slack']
  );
});

test('pickSubagentModelForTier selects matching tier from primary/fallbacks', () => {
  assert.equal(pickSubagentModelForTier('fast', 'gemini-pro', ['gemini-2.5-flash']), 'gemini-2.5-flash');
  assert.equal(pickSubagentModelForTier('fast', 'gemini-pro', ['gpt-4o-mini']), 'gpt-4o-mini');
  assert.equal(pickSubagentModelForTier('frontier', 'gemini-2.5-flash', ['gemini-2.5-pro']), 'gemini-2.5-pro');
  assert.equal(pickSubagentModelForTier('standard', 'custom-model', ['other']), 'custom-model');
});

test('extractSubagentJsonSummary parses fenced or raw JSON objects and rejects arrays/invalid JSON', () => {
  assert.deepEqual(extractSubagentJsonSummary('```json\n{"status":"ok"}\n```'), { status: 'ok' });
  assert.deepEqual(extractSubagentJsonSummary('{"count":2}'), { count: 2 });
  assert.equal(extractSubagentJsonSummary('[1,2,3]'), null);
  assert.equal(extractSubagentJsonSummary('{bad'), null);
});

test('buildSynthesizeSystemInstruction includes role, artifact guidance, instructions, and memory', () => {
  const prompt = buildSynthesizeSystemInstruction({
    activePack: { name: 'Engineering', persona: { coordinatorRoleLabel: 'Tech Lead' } },
    preferArtifact: true,
    enableTools: false,
    instructions: 'Be brief.',
    projectMemory: '- Ship weekly.',
  });
  assert.match(prompt, /Tech Lead/);
  assert.match(prompt, /Engineering workspace/);
  assert.match(prompt, /Consolidated Study Brief/);
  assert.match(prompt, /Be brief\./);
  assert.match(prompt, /Ship weekly\./);
  assert.doesNotMatch(prompt, /Visual Synthesis Map/);

  const visualSynth = buildSynthesizeSystemInstruction({
    activePack: { name: 'Quant', persona: { coordinatorRoleLabel: 'Coordinator' } },
    visualArtifacts: true,
  });
  assert.match(visualSynth, /Visually Interactive Artifacts mode is ON/);
  assert.match(visualSynth, /Visual Synthesis Map/);
});

test('buildTutorSystemPromptCore toggles Visually Interactive Study Artifacts guidance and MCP study tool visibility', () => {
  const sampleMcp = [
    {
      id: 'study-actions',
      name: 'Study Actions',
      transport: 'builtin',
      enabled: true,
      tools: [{ name: 'create_study_artifact' }, { name: 'list_study_backlog' }],
    },
  ];
  const offPrompt = buildTutorSystemPromptCore({
    visualArtifacts: false,
    toolsEnabled: true,
    mcpConnectors: sampleMcp,
  });
  assert.doesNotMatch(offPrompt, /Visually Interactive Study Artifacts \(Enabled\)/);
  assert.doesNotMatch(offPrompt, /create_study_artifact/);
  assert.match(offPrompt, /list_study_backlog/);

  const onToolsPrompt = buildTutorSystemPromptCore({
    visualArtifacts: true,
    toolsEnabled: true,
    mcpConnectors: sampleMcp,
  });
  assert.match(onToolsPrompt, /Visually Interactive Study Artifacts \(Enabled\)/);
  assert.match(onToolsPrompt, /create_study_artifact/);

  const onNoToolsPrompt = buildTutorSystemPromptCore({
    visualArtifacts: true,
    toolsEnabled: false,
    mcpConnectors: sampleMcp,
  });
  assert.match(onNoToolsPrompt, /Visually Interactive Study Artifacts \(Enabled\)/);
  assert.match(onNoToolsPrompt, /type="html"/);
});

