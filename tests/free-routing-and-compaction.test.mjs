import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  resolveThinkingLevelForModel,
} from '../web/lib/browser-keys.mjs';
import {
  ROUTABLE_TEXT_MODELS,
  ROLE_ROUTING_ROLES,
  SPECIALIST_ROLE_KEYS,
  DEFAULT_ROLE_ROUTING,
  DEFAULT_SPECIALIST_ROLE_ROUTING,
  ROLE_ROUTING_PRESETS,
  normalizeRoleRouting,
  resolveRoleExecutionRoute,
} from '../web/lib/project-core.mjs';
import {
  DEFAULT_COMPACTION_TIMEOUT_MS,
  DEFAULT_MAX_CONTEXT_INPUT_TOKENS,
  FREE_COMPACTION_MODELS,
  assembleTokenBudgetedMessages,
} from '../web/lib/agent-loop-core.mjs';

const FORBIDDEN_MODEL_RE = /(claude|opus|sonnet|haiku|neon|carbon|argon)/i;

test('all routable models, presets, and defaults exclude Claude and paid Gemini models', () => {
  assert.ok(ROUTABLE_TEXT_MODELS.length >= 4);
  for (const m of ROUTABLE_TEXT_MODELS) {
    assert.equal(FORBIDDEN_MODEL_RE.test(m.id), false, `Forbidden model id found: ${m.id}`);
    assert.equal(FORBIDDEN_MODEL_RE.test(m.label), false, `Forbidden model label found: ${m.label}`);
  }
  assert.equal(FORBIDDEN_MODEL_RE.test(DEFAULT_PRIMARY_TEXT_MODEL), false);
  for (const fb of DEFAULT_FALLBACK_TEXT_MODELS) {
    assert.equal(FORBIDDEN_MODEL_RE.test(fb), false);
  }
  for (const cm of FREE_COMPACTION_MODELS) {
    assert.equal(FORBIDDEN_MODEL_RE.test(cm), false);
  }
  for (const [presetId, preset] of Object.entries(ROLE_ROUTING_PRESETS)) {
    for (const [roleId, cfg] of Object.entries(preset.routing || {})) {
      if (cfg?.model) {
        assert.equal(FORBIDDEN_MODEL_RE.test(cfg.model), false, `Preset ${presetId}.${roleId} uses forbidden model ${cfg.model}`);
      }
    }
  }
});

test('gemini-helium and gemini-4-hydrogen support XHIGH and coder specialist role is routable', () => {
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-helium'), 'XHIGH');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-helium'), 'MINIMAL');
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-4-hydrogen'), 'XHIGH');
  assert.equal(resolveThinkingLevelForModel('MINIMAL', 'gemini-4-hydrogen'), 'LOW');
  assert.equal(resolveThinkingLevelForModel('XHIGH', 'gemini-3.8-flash'), 'HIGH');
  assert.ok(SPECIALIST_ROLE_KEYS.includes('coder'));
  assert.ok(ROLE_ROUTING_ROLES.includes('coordinator'));

  const coderDefault = DEFAULT_SPECIALIST_ROLE_ROUTING.coder;
  assert.equal(coderDefault.model, 'gemini-helium');
  assert.equal(coderDefault.thinkingLevel, 'XHIGH');

  // Legacy/paid model strings must automatically sanitize back to free-tier models
  const normalized = normalizeRoleRouting({
    coordinator: { model: 'gemini-4-neon', thinkingLevel: 'XHIGH' },
    worker: { model: 'claude-opus-5.5', thinkingLevel: 'HIGH' },
    coder: { model: 'gemini-4-carbon', thinkingLevel: 'XHIGH' },
  });
  assert.equal(FORBIDDEN_MODEL_RE.test(normalized.coordinator.model), false);
  assert.equal(FORBIDDEN_MODEL_RE.test(normalized.worker.model), false);
  assert.equal(FORBIDDEN_MODEL_RE.test(normalized.coder.model), false);

  const route = resolveRoleExecutionRoute(DEFAULT_ROLE_ROUTING, 'coder');
  assert.equal(route.primaryModel, 'gemini-helium');
  assert.equal(route.thinkingLevel, 'XHIGH');
});

test('assembleTokenBudgetedMessages replaces rigid 16-message truncation and supports 48k budget', () => {
  assert.equal(DEFAULT_MAX_CONTEXT_INPUT_TOKENS, 48_000);
  assert.equal(DEFAULT_COMPACTION_TIMEOUT_MS, 50_000);

  // 24 short turns (more than legacy 16) easily fit inside the 48k token window
  const msgs24 = [];
  for (let i = 0; i < 12; i += 1) {
    msgs24.push({ role: 'user', text: `User turn ${i}: solve algebra rate step ${i}.` });
    msgs24.push({ role: 'model', text: `Assistant reply ${i}: verified intermediate calculation ${i}.` });
  }
  msgs24.push({ role: 'user', text: 'Final verification question?' });

  const fullFit = assembleTokenBudgetedMessages(msgs24, { maxTokens: DEFAULT_MAX_CONTEXT_INPUT_TOKENS });
  assert.equal(fullFit.contents.length, 25);
  assert.equal(fullFit.droppedMessages.length, 0);
  assert.equal(fullFit.stats.maxTokens, 48_000);

  // When exceeding a tight budget, preserves opening user prompt + rolling summary + tail without orphan tool responses
  const heavy = [{ role: 'user', text: 'Initial workspace goal: refactor module cleanly.' }];
  for (let i = 0; i < 10; i += 1) {
    heavy.push({ role: 'model', parts: [{ functionCall: { name: 'code_exec', args: { i, pad: 'x'.repeat(2200) } } }] });
    heavy.push({ role: 'user', parts: [{ functionResponse: { name: 'code_exec', response: { ok: true, out: 'y'.repeat(2200) } } }] });
  }
  heavy.push({ role: 'user', text: 'Please summarize final diff.' });

  const budgeted = assembleTokenBudgetedMessages(heavy, { maxTokens: 4500 });
  assert.equal(budgeted.contents[0].parts[0].text, 'Initial workspace goal: refactor module cleanly.');
  assert.ok(budgeted.droppedMessages.length > 0);
  assert.equal(budgeted.stats.hasSummaryAnchor, true);
  assert.ok(budgeted.stats.usedTokensEst <= 4500 || budgeted.contents.length <= 6);
  // First kept tail turn after summary should never start with an orphaned functionResponse
  const summaryIdx = budgeted.contents.findIndex(m =>
    Array.isArray(m.parts) && typeof m.parts[0]?.text === 'string' && m.parts[0].text.includes('<session-summary>')
  );
  assert.ok(summaryIdx >= 1);
  const afterSummary = budgeted.contents[summaryIdx + 1];
  assert.equal(Boolean(afterSummary?.parts?.some(p => p.functionResponse)), false);
});

test('all role routing model dropdowns expose gemini-helium in web/template.html and index.html', () => {
  const expectedRoles = [...ROLE_ROUTING_ROLES, ...SPECIALIST_ROLE_KEYS];
  for (const relPath of ['web/template.html', 'index.html']) {
    const html = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
    for (const role of expectedRoles) {
      const re = new RegExp(`<select[^>]*id="tutorRouteModel_${role}"[^>]*>([\\s\\S]*?)</select>`);
      const match = html.match(re);
      assert.ok(match, `Missing #tutorRouteModel_${role} in ${relPath}`);
      assert.ok(
        match[1].includes('value="gemini-helium"'),
        `Missing gemini-helium option in #tutorRouteModel_${role} (${relPath})`
      );
    }
  }
});
