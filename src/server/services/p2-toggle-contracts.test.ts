import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeProactivityCalibration } from '../../research/agents/proactivity-signals.js';
import { buildDeploymentTemplates } from '../../research/workspace/deploy.js';

test('normalizeProactivityCalibration maps UI posture values consistently', () => {
  assert.equal(normalizeProactivityCalibration({ posture: 'conservative' }).posture, 'conservative');
  assert.equal(normalizeProactivityCalibration({ posture: 'balanced' }).posture, 'balanced');
  assert.equal(normalizeProactivityCalibration({ posture: 'active' }).posture, 'proactive');
  assert.equal(normalizeProactivityCalibration({ posture: 'proactive' }).posture, 'proactive');
  assert.equal(normalizeProactivityCalibration({ posture: 'invalid' }).posture, 'balanced');
});

test('buildDeploymentTemplates exposes all four platform templates with command and content', () => {
  const templates = buildDeploymentTemplates({ appUrl: 'http://localhost:3000' }) as Record<
    string,
    { summary: string; quickCommand: string; content: string }
  >;
  for (const id of ['docker_compose', 'render', 'fly_io', 'cloudflare_workers']) {
    const tpl = templates[id];
    assert.ok(tpl, `Missing template ${id}`);
    assert.ok(tpl.summary.length > 0, `Empty summary for ${id}`);
    assert.ok(tpl.quickCommand.length > 0, `Empty quickCommand for ${id}`);
    assert.ok(tpl.content.length > 0, `Empty content for ${id}`);
  }
});
