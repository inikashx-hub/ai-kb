import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdaptiveMemorySnapshot,
  buildContrastArtifactId,
  buildContrastSpec,
  buildJitRecallCallouts,
  computeConceptEmbedding,
  computeConceptSemanticSimilarity,
  cosineSimilarityVectors,
  normalizeMemoryEvent,
  selectConfusableSibling,
} from './mcp-study-memory.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MCP_STUDY_TOOL_NAMES,
  STUDY_UI_ARTIFACT_TOOLS,
  createStudyArtifactStore,
  renderStudyArtifactHtml,
} from './mcp-study-ui-bridge.js';
import { createMcpRegistry } from '../../../server-mcp.mjs';

test('computeConceptEmbedding and cosineSimilarityVectors rank related concepts above unrelated ones', () => {
  const embBase = computeConceptEmbedding('Percentage markup rate applied to initial base B0');
  const embDiscount = computeConceptEmbedding('Percentage discount rate applied to raised base B1');
  const embGraph = computeConceptEmbedding('Binary search pointer halving sorted array midpoint');

  const simClose = cosineSimilarityVectors(embBase, embDiscount);
  const simFar = cosineSimilarityVectors(embBase, embGraph);
  assert.ok(simClose > simFar, `Expected close (${simClose}) > far (${simFar})`);

  const pairClose = computeConceptSemanticSimilarity(
    {
      id: 'rise',
      label: 'Markup (+r%)',
      summary: 'Multiply the reference base by (1 + r/100) for percentage gain.',
      formula: 'B1 = B0 * (1 + r/100)',
      topic: 'Successive %',
    },
    {
      id: 'drop',
      label: 'Discount (-d%)',
      summary: 'Multiply the raised reference base by (1 - d/100) for percentage drop.',
      formula: 'B2 = B1 * (1 - d/100)',
      topic: 'Successive %',
    }
  );
  const pairFar = computeConceptSemanticSimilarity(
    {
      id: 'rise',
      label: 'Markup (+r%)',
      summary: 'Multiply the reference base by (1 + r/100) for percentage gain.',
      formula: 'B1 = B0 * (1 + r/100)',
      topic: 'Successive %',
    },
    {
      id: 'bs',
      label: 'Binary Search Midpoint',
      summary: 'Split a sorted array at mid and discard the non-matching half.',
      formula: 'mid = floor((lo + hi) / 2)',
      topic: 'Algorithms',
    }
  );
  assert.ok(pairClose.similarity > pairFar.similarity);
  assert.ok(pairClose.sharedTokens.length >= 2);
});

test('buildAdaptiveMemorySnapshot scores co-mistakes and applies LECTOR interference penalty', () => {
  const nowMs = Date.parse('2026-06-01T12:00:00.000Z');
  const catalog = [
    {
      id: 'rise',
      label: 'Step 1: Markup (+r%)',
      summary: 'Apply percentage markup to initial base B0.',
      formula: 'B1 = B0 * (1 + r/100)',
      artifactId: 'seed-di-ratios',
      topic: 'Successive %',
    },
    {
      id: 'drop',
      label: 'Step 2: Discount (-d%)',
      summary: 'Apply percentage discount to enlarged base B1.',
      formula: 'B2 = B1 * (1 - d/100)',
      artifactId: 'seed-di-ratios',
      topic: 'Successive %',
    },
    {
      id: 'net',
      label: 'Net Change',
      summary: 'Combined percentage shift relative to initial base.',
      formula: 'Net % = r - d - (r*d)/100',
      artifactId: 'seed-di-ratios',
      topic: 'Successive %',
    },
  ];
  const events = [
    normalizeMemoryEvent({
      artifactId: 'seed-di-ratios',
      conceptId: 'drop',
      conceptLabel: 'Step 2: Discount (-d%)',
      topic: 'Successive %',
      correct: false,
      hintTier: 2,
      responseTimeMs: 4800,
      confusedWith: 'rise',
      misconceptionTag: 'base_shift_omission',
      ts: '2026-06-01T11:30:00.000Z',
    }),
    normalizeMemoryEvent({
      artifactId: 'seed-di-ratios',
      conceptId: 'rise',
      conceptLabel: 'Step 1: Markup (+r%)',
      topic: 'Successive %',
      correct: false,
      hintTier: 1,
      responseTimeMs: 3900,
      confusedWith: 'drop',
      misconceptionTag: 'additive_cancellation_fallacy',
      ts: '2026-06-01T11:45:00.000Z',
    }),
  ];

  const snapshot = buildAdaptiveMemorySnapshot({ events, concepts: catalog, nowMs });
  assert.equal(snapshot.summary.totalEvents, 2);
  assert.equal(snapshot.summary.wrongEvents, 2);
  assert.ok(snapshot.confusionPairs.length >= 1);

  const topPair = snapshot.confusionPairs[0];
  assert.equal(topPair.recommendedAction, 'auto_contrast');
  assert.ok(topPair.coMistakeCount >= 2);
  assert.ok(topPair.interferenceScore > 0.55);

  const dropState = snapshot.concepts.find(c => c.conceptId === 'drop');
  assert.ok(dropState);
  assert.ok(dropState.interferencePenalty > 0);
  assert.ok(
    dropState.effectiveIntervalDays < dropState.baseIntervalDays,
    'Interference penalty must shorten effective review interval'
  );
  assert.equal(dropState.dueNow, true);

  const picked = selectConfusableSibling('drop', catalog, snapshot);
  assert.ok(picked);
  assert.equal(picked.conceptB.id, 'rise');

  const contrast = buildContrastSpec({
    sourceArtifactId: 'seed-di-ratios',
    conceptA: picked.conceptA,
    conceptB: picked.conceptB,
    pair: picked.pair,
  });
  assert.equal(contrast.id, buildContrastArtifactId('drop', 'rise'));
  assert.equal(contrast.comparisonRows.length, 4);

  const callouts = buildJitRecallCallouts({
    targetConcepts: catalog,
    events,
    snapshot,
  });
  assert.ok(callouts.length >= 1);
  assert.equal(callouts[0].source, 'direct_mistake');
  assert.ok(callouts[0].socraticPrompt.length > 10);
});

test('Step 9 tools are registered and store persists events, auto-generates contrast artifact, and injects Irec callouts', () => {
  assert.ok(MCP_STUDY_TOOL_NAMES.includes('record_memory_event'));
  assert.ok(MCP_STUDY_TOOL_NAMES.includes('get_memory_state'));
  assert.ok(MCP_STUDY_TOOL_NAMES.includes('create_contrast_artifact'));

  const toolNames = STUDY_UI_ARTIFACT_TOOLS.map(t => t.name);
  assert.ok(toolNames.includes('record_memory_event'));
  assert.ok(toolNames.includes('get_memory_state'));
  assert.ok(toolNames.includes('create_contrast_artifact'));

  const store = createStudyArtifactStore();
  // Answering wrong on seed-di-ratios persists a memory event and auto-generates a contrast artifact
  const gradeWrong = store.gradeInteraction('seed-di-ratios', {
    selectedOptionId: 'a',
    responseTimeMs: 3200,
  });
  assert.equal(gradeWrong.ok, true);
  if (gradeWrong.ok) {
    assert.equal(gradeWrong.correct, false);
    assert.ok(gradeWrong.memoryEvent);
    assert.equal(gradeWrong.memoryEvent.correct, false);
    assert.equal(gradeWrong.memoryEvent.responseTimeMs, 3200);
    assert.ok(gradeWrong.contrastArtifact);
    assert.ok(gradeWrong.contrastResourceUri?.startsWith('ui://study/contrast-'));
    assert.ok(gradeWrong.contrastArtifact.contrastSpec);

    // Contrast artifact HTML renders Side-by-Side Contrast & Irec JIT Callout panels cleanly
    const contrastHtml = renderStudyArtifactHtml(gradeWrong.contrastArtifact, { bridgeNonce: 'test-nonce-9' });
    assert.ok(contrastHtml.includes('id="contrastPanel"'));
    assert.ok(contrastHtml.includes('id="jitCalloutPanel"'));
    assert.ok(contrastHtml.includes('Side-by-Side Contrast:'));
    assert.ok(contrastHtml.includes('Just-in-Time Recall Callouts'));
  }

  // Creating a new artifact covering the missed concept surfaces Irec JIT recall callouts automatically
  const newArt = store.createArtifact({
    id: 'followup-discount-lab',
    title: 'Discount Base Follow-up',
    subject: 'Quant',
    topic: 'Successive %',
    concepts: [
      { id: 'drop', label: 'Discount (-d%)', summary: 'Apply percentage drop to raised intermediate base.' },
      { id: 'base', label: 'Initial Base', summary: 'Anchor reference quantity before shifts.' },
    ],
  });
  assert.ok(Array.isArray(newArt.artifact.jitCallouts) && newArt.artifact.jitCallouts.length >= 1);
  const newHtml = renderStudyArtifactHtml(newArt.artifact, { bridgeNonce: 'test-nonce-9b' });
  assert.ok(newHtml.includes('Recall checkpoint:'));

  const memSnap = store.getMemorySnapshot('seed-di-ratios');
  assert.ok(memSnap.summary.totalEvents >= 1);
  assert.ok(memSnap.contrastArtifacts.length >= 1);
  assert.ok(memSnap.jitCallouts.length >= 1);
});

test('Step 9 bridge captures responseTimeMs/confusedWith, decays settled direct mistakes, and persists across SQLite restarts', async () => {
  const store = createStudyArtifactStore();
  const art = store.getArtifact('seed-di-ratios');
  assert.ok(art);
  const wrongOption = art.questions[0]?.options.find(o => o.id !== art.questions[0]?.correctOptionId);
  assert.ok(wrongOption);

  const bridgeRes = store.handleBridgeEvent('ui://study/seed-di-ratios', 'answer_submitted', {
    selectedOptionId: wrongOption.id,
    responseTimeMs: 4123,
    confusedWith: 'rise',
    misconceptionTag: 'base_shift_omission',
    autoContrast: true,
  });
  assert.equal(bridgeRes.ok, true);
  assert.equal(bridgeRes.grade?.correct, false);
  assert.equal(bridgeRes.memoryEvent?.responseTimeMs, 4123);
  assert.equal(bridgeRes.memoryEvent?.confusedWith, 'rise');
  assert.ok(bridgeRes.contrastResourceUri?.startsWith('ui://study/contrast-'));
  assert.ok(bridgeRes.contrastArtifact?.contrastSpec);

  // Mastery decay: 3 recent correct attempts on a settled non-due concept should suppress direct_mistake Irec warnings
  const nowMs = Date.parse('2026-06-05T12:00:00.000Z');
  const settledConcept = [
    {
      id: 'settled',
      label: 'Settled Concept',
      summary: 'Simple linear proportionality check.',
      formula: 'y = k * x',
      artifactId: 'settled-art',
      topic: 'Basics',
    },
  ];
  const settledEvents = [
    normalizeMemoryEvent({
      artifactId: 'settled-art',
      conceptId: 'settled',
      conceptLabel: 'Settled Concept',
      topic: 'Basics',
      correct: false,
      hintTier: 1,
      responseTimeMs: 3000,
      ts: '2026-06-01T10:00:00.000Z',
    }),
    normalizeMemoryEvent({
      artifactId: 'settled-art',
      conceptId: 'settled',
      conceptLabel: 'Settled Concept',
      topic: 'Basics',
      correct: true,
      hintTier: 0,
      responseTimeMs: 1200,
      ts: '2026-06-02T10:00:00.000Z',
    }),
    normalizeMemoryEvent({
      artifactId: 'settled-art',
      conceptId: 'settled',
      conceptLabel: 'Settled Concept',
      topic: 'Basics',
      correct: true,
      hintTier: 0,
      responseTimeMs: 1100,
      ts: '2026-06-05T11:00:00.000Z',
    }),
  ];
  const settledSnap = buildAdaptiveMemorySnapshot({ events: settledEvents, concepts: settledConcept, nowMs });
  const settledState = settledSnap.concepts.find(c => c.conceptId === 'settled');
  assert.ok(settledState && settledState.lastOutcome === 'correct' && !settledState.dueNow);
  const settledCallouts = buildJitRecallCallouts({
    targetConcepts: settledConcept,
    events: settledEvents,
    snapshot: settledSnap,
  });
  assert.equal(settledCallouts.filter(c => c.source === 'direct_mistake').length, 0);

  // Persistent SQLite round-trip across MCP registry restarts
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-study-persist-'));
  const approvalDbPath = path.join(tmpDir, 'approvals.db');
  try {
    const reg1 = createMcpRegistry({ workspaceRoot: tmpDir, approvalDbPath });
    let contrastUri = '';
    try {
      const rec = await reg1.executeTool('study-actions', 'record_memory_event', {
        artifactId: 'seed-di-ratios',
        conceptId: 'drop',
        conceptLabel: 'Step 2: Discount (-d%)',
        correct: false,
        hintTier: 2,
        responseTimeMs: 5310,
        confusedWith: 'rise',
        autoContrast: true,
      });
      assert.ok(!rec.isError);
      contrastUri = String(rec.contrastResourceUri || '');
      assert.ok(contrastUri.startsWith('ui://study/contrast-'));
    } finally {
      reg1.close();
    }

    const reg2 = createMcpRegistry({ workspaceRoot: tmpDir, approvalDbPath });
    try {
      const stateRes = await reg2.executeTool('study-actions', 'get_memory_state', {
        artifactId: 'seed-di-ratios',
      });
      assert.ok(!stateRes.isError);
      assert.equal(stateRes.snapshot?.summary?.totalEvents, 1);
      assert.equal(stateRes.snapshot?.recentEvents?.[0]?.responseTimeMs, 5310);
      assert.ok((stateRes.snapshot?.contrastArtifacts?.length || 0) >= 1);

      const contrastRead = await reg2.readResource('study-actions', contrastUri);
      const contrastHtml = contrastRead?.contents?.[0]?.text || '';
      assert.ok(contrastHtml.includes('id=&quot;contrastPanel&quot;'));
    } finally {
      reg2.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

