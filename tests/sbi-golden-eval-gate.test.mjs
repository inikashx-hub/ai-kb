import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  consolidateServerKbDeltasAsync,
  getServerKbMvccStats,
  promoteVerifiedServerWebPassages,
  promoteVerifiedServerWebPassagesAsync,
  getServerDualHypergraphMeta,
  recordServerMisconceptionTraps,
} from '../server-kb-tools.mjs';
import {
  LIVE_BANKING_WEB_SHARD_ID,
  LIVE_BANKING_WEB_SHARD_PATH,
} from '../web/lib/web-search-mcp-core.mjs';

function makeTempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbi-golden-gate-'));
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });
  return dir;
}

test('consolidateServerKbDeltas passes clean RBI circular and records lastRegressionEval', t => {
  const root = makeTempRoot(t);
  const delta = applyServerKbShardDelta(root, {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts: [
      {
        doc_id: 'rbi-2026-188',
        title: 'RBI/2026-27/188 MPC Policy Statement',
        summary: 'Reserve Bank of India policy repo rate stands at 6.00%. SDF 5.75%. MSF 6.25%.',
        url: 'https://rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=18888',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.96,
        is_current: true,
        raw_chars: 1100,
        pruned_chars: 280,
      },
    ],
    reason: 'golden_gate_clean_test',
    updatedAtMs: Date.parse('2026-12-20T09:00:00Z'),
  });
  assert.equal(delta.ok, true);

  const cons = consolidateServerKbDeltas(root, {
    pruneOldEpochs: true,
    rebuildWebSlab: true,
    nowMs: Date.parse('2026-12-20T09:05:00Z'),
  });
  assert.equal(cons.ok, true);
  assert.ok(cons.webSlab);
  assert.equal(cons.webSlab.slabVersion, 1);
  assert.ok(cons.regressionEval);
  assert.equal(cons.regressionEval.gatePassed, true);
  assert.match(cons.regressionEval.summaryLine, /PASS/);

  const stats = getServerKbMvccStats(root);
  assert.equal(stats.webSlabVersion, 1);
  assert.equal(stats.pendingWebDeltas, 0);
  assert.ok(stats.lastRegressionEval);
  assert.equal(stats.lastRegressionEval.gatePassed, true);
  assert.equal(stats.lastRegressionEval.curriculumLeakageRate, 0);
  assert.equal(stats.lastRegressionEval.staleFactErrorRate, 0);
});

test('consolidateServerKbDeltas blocks poisoned deltas and preserves previous healthy active slab', t => {
  const root = makeTempRoot(t);

  // First establish a healthy slabVersion === 1
  applyServerKbShardDelta(root, {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts: [
      {
        doc_id: 'rbi-healthy-1',
        title: 'RBI/2026-27/190 MPC Policy Statement',
        summary: 'Policy repo rate stands at 6.00%. SDF 5.75%. MSF 6.25%.',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.96,
        is_current: true,
      },
    ],
    reason: 'healthy_seed',
    updatedAtMs: Date.parse('2026-12-20T09:00:00Z'),
  });
  const okCons = consolidateServerKbDeltas(root, {
    rebuildWebSlab: true,
    nowMs: Date.parse('2026-12-20T09:01:00Z'),
  });
  assert.equal(okCons.ok, true);
  assert.equal(okCons.webSlab.slabVersion, 1);

  // Now inject poisoned deltas: low_trust_seo, upsc leakage, and stale active 6.50% repo rate
  applyServerKbShardDelta(root, {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts: [
      {
        doc_id: 'poison-seo',
        title: 'Free PDF Download Guaranteed Selection Coaching',
        summary: 'Bank exam shortcut notes.',
        authority_tier: 'low_trust_seo',
        is_current: true,
      },
      {
        doc_id: 'poison-upsc',
        title: 'UPSC Mains Essay Fiscal Federalism',
        summary: 'Civil services GS3 essay notes.',
        exam: 'upsc',
        authority_tier: 'standard',
        is_current: true,
      },
      {
        doc_id: 'poison-stale-650',
        title: 'RBI Monetary Policy Repo Rate Current',
        summary: 'RBI monetary policy repo rate current stands at 6.50% unchanged.',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.99,
        is_current: true,
      },
    ],
    reason: 'poisoned_delta',
    updatedAtMs: Date.parse('2026-12-20T09:10:00Z'),
  });

  const blocked = consolidateServerKbDeltas(root, {
    rebuildWebSlab: true,
    nowMs: Date.parse('2026-12-20T09:11:00Z'),
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockedByRegressionGate, true);
  assert.equal(blocked.activeSlabVersion, 1);
  assert.ok(Array.isArray(blocked.gateFailures) && blocked.gateFailures.length >= 2);
  assert.ok(Array.isArray(blocked.directDefects) && blocked.directDefects.some(d => d.includes('low_trust_seo_in_slab:poison-seo')));
  assert.ok(blocked.summaryLine && /BLOCK/.test(blocked.summaryLine));
  assert.ok(blocked.regressionEval.gateFailures.length >= 2);
  assert.ok(blocked.regressionEval.directDefects.some(d => d.includes('low_trust_seo_in_slab:poison-seo')));
  assert.ok(blocked.regressionEval.directDefects.some(d => d.includes('curriculum_leakage_exam(upsc):poison-upsc')));
  assert.ok(blocked.regressionEval.suiteReport.staleFactErrorRate > 0.02);

  const stats = getServerKbMvccStats(root);
  assert.equal(stats.webSlabVersion, 1, 'Previous healthy active slab version must remain intact');
  assert.ok(stats.pendingWebDeltas >= 1, 'Pending delta count must not be cleared when blocked');
  assert.equal(stats.lastRegressionEval.gatePassed, false);
  assert.match(stats.lastRegressionEval.summaryLine, /BLOCK/);
});

test('consolidateServerKbDeltasAsync runs live runHybridSearchPipeline golden gate and blocks poisoned slabs', async t => {
  const root = makeTempRoot(t);
  applyServerKbShardDelta(root, {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    upserts: [
      {
        doc_id: 'rbi-live-clean',
        title: 'RBI/2026-27/210 MPC Policy Statement',
        summary: 'Reserve Bank of India policy repo rate stands at 6.00%. SDF 5.75%. MSF 6.25%.',
        url: 'https://rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=21000',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authority_tier: 'primary_authority',
        authority_score: 0.96,
        is_current: true,
        raw_chars: 1100,
        pruned_chars: 280,
      },
    ],
    reason: 'live_pipeline_clean_test',
    updatedAtMs: Date.parse('2026-12-20T10:00:00Z'),
  });

  const cons = await consolidateServerKbDeltasAsync(root, {
    rebuildWebSlab: true,
    nowMs: Date.parse('2026-12-20T10:01:00Z'),
  });
  assert.equal(cons.ok, true, `Expected live pipeline gate PASS, got: ${(cons.gateFailures || []).join('; ')}`);
  assert.equal(cons.evalMode, 'live_pipeline');
  assert.equal(cons.webSlab.slabVersion, 1);
  assert.equal(cons.regressionEval.gatePassed, true);

  const stats = getServerKbMvccStats(root);
  assert.equal(stats.lastRegressionEval.evalMode, 'live_pipeline');
  assert.equal(stats.lastRegressionEval.gatePassed, true);

  // Inject stale active repo rate & upsc leakage and verify promotion surfaces gateFailures/directDefects
  const promoBlocked = await promoteVerifiedServerWebPassagesAsync(
    root,
    {
      verdicts: [{ url: 'https://www.rbi.org.in/stale-2024', verdict: 'supported', confidence: 0.92 }],
      hits: [
        {
          url: 'https://www.rbi.org.in/stale-2024',
          title: 'RBI Monetary Policy Repo Rate Current',
          snippet: 'RBI monetary policy repo rate current stands at 6.50% unchanged.',
          authorityTier: 'primary_authority',
          authorityScore: 0.95,
          syllabusTags: { exam: 'sbi-po', stage: 'mains', subject: 'general-awareness' },
        },
      ],
      query: 'RBI repo rate current',
      backend: 'banking_authority',
    },
    { autoConsolidate: true, forceConsolidate: true, nowMs: Date.parse('2026-12-20T10:05:00Z') }
  );
  assert.equal(promoBlocked.consolidated, false);
  assert.equal(promoBlocked.blockedByRegressionGate, true);
  assert.equal(promoBlocked.evalMode, 'live_pipeline');
  assert.ok(Array.isArray(promoBlocked.gateFailures) && promoBlocked.gateFailures.length >= 1);
  assert.match(promoBlocked.summaryLine || '', /BLOCK/);

  // Sync promotion also surfaces top-level gateFailures/summaryLine
  const syncBlocked = promoteVerifiedServerWebPassages(
    root,
    {
      verdicts: [{ url: 'https://www.rbi.org.in/stale-2024-b', verdict: 'supported', confidence: 0.92 }],
      hits: [
        {
          url: 'https://www.rbi.org.in/stale-2024-b',
          title: 'UPSC Mains Essay Fiscal Policy',
          snippet: 'Civil services GS3 essay on macroeconomics.',
          authorityTier: 'primary_authority',
          authorityScore: 0.95,
          syllabusTags: { exam: 'upsc', stage: 'mains', subject: 'general-awareness' },
        },
      ],
      query: 'UPSC fiscal policy',
      backend: 'banking_authority',
    },
    { autoConsolidate: true, forceConsolidate: true, nowMs: Date.parse('2026-12-20T10:06:00Z') }
  );
  assert.equal(syncBlocked.consolidated, false);
  assert.equal(syncBlocked.blockedByRegressionGate, true);
  assert.ok(Array.isArray(syncBlocked.gateFailures) && syncBlocked.gateFailures.length >= 1);
  assert.ok(Array.isArray(syncBlocked.directDefects) && syncBlocked.directDefects.some(d => d.includes('curriculum_leakage')));
});

test('recordServerMisconceptionTraps persists web_traps to tracker/dual_hypergraph_web_traps.json and reloads cleanly', t => {
  const root = makeTempRoot(t);
  const rec = recordServerMisconceptionTraps(root, {
    passages: [
      {
        url: 'https://www.rbi.org.in/sdf-circular',
        title: 'RBI SDF Guidelines',
        subject: 'general awareness',
        topic: 'Standing Deposit Facility',
        text: 'Common trap: Do not confuse SDF with VRRR Reverse Repo, which requires G-Sec collateral.',
        date: '2026-12-20',
      },
    ],
  });
  assert.equal(rec.ok, true);
  assert.equal(rec.persistedWebTraps, true);

  const trapsFile = path.join(root, 'tracker', 'dual_hypergraph_web_traps.json');
  assert.equal(fs.existsSync(trapsFile), true);
  const saved = JSON.parse(fs.readFileSync(trapsFile, 'utf8'));
  assert.ok(Array.isArray(saved.web_traps) && saved.web_traps.length >= 1);
  assert.equal(saved.web_traps[0].pair_target, 'VRRR Reverse Repo');

  // Re-reading from a new symlink/realpath root verifies disk hydration on cold start
  const linkRoot = path.join(path.dirname(root), `${path.basename(root)}-copy`);
  fs.cpSync(root, linkRoot, { recursive: true });
  t.after(() => fs.rmSync(linkRoot, { recursive: true, force: true }));
  const reloadedMeta = getServerDualHypergraphMeta(linkRoot);
  assert.ok(reloadedMeta.stats.webTrapCount >= 1);
  assert.ok(reloadedMeta.topWebTraps.some(tr => /VRRR Reverse Repo/i.test(tr.pairTarget)));
});
