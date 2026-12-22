import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  getServerKbMvccStats,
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
