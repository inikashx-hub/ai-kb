import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createAgentRunStore } from "../server-runs.mjs";
import { createBackgroundJobStore } from "../server-jobs.mjs";
import { createOrchestrationService, createUnifiedRunLifecycle } from "../server-orchestrator.mjs";
import { POSTGRES_TENANT_DDL } from "../server-postgres.mjs";
import { createTenantObjectStore } from "../server-object-store.mjs";
import { runManagedToolLoop } from "../web/lib/managed-agent-harness.mjs";
import { buildLoopCheckpoint, hydrateCheckpointLoopContents } from "../web/lib/agent-loop-core.mjs";
import { WorkspaceDO } from "../workers/worker-workspace/worker.mjs";
import workerB2 from "../workers/worker-b2/worker.mjs";

const OFFLOAD_MARKER_RE = /\[\[OFFLOAD:([a-zA-Z0-9_-]+)(?:\s*\|[^\]]*)?\]\]/g;

function extractOffloadArtifactIds(checkpoint) {
  const raw = typeof checkpoint === "string" ? checkpoint : JSON.stringify(checkpoint || {});
  const ids = new Set();
  for (const m of raw.matchAll(OFFLOAD_MARKER_RE)) {
    ids.add(m[1]);
  }
  return Array.from(ids);
}

/**
 * Vardalith-inspired hybrid persistency-race detector (Goncalves et al., ECOOP 2026):
 * Records volatile emission events vs. durable persistence flushes across SQLite,
 * pg_sync_outbox, ObjectStore/B2, and Postgres, and flags any reorder where a
 * checkpoint referencing offloaded artifacts becomes durable before its artifacts do,
 * or where an async read/reap regresses newer committed outbox state.
 */
class VardalithPersistencyMonitor {
  constructor() {
    this.seq = 0;
    this.events = [];
    this.durableArtifactsByStore = {
      sqlite: new Set(),
      objectStore: new Set(),
      pg: new Set(),
    };
    this.violations = [];
  }

  record(kind, details = {}) {
    const entry = { seq: ++this.seq, kind, ts: Date.now(), ...details };
    this.events.push(entry);
    if (kind === "persist_artifact") {
      const store = details.store || "sqlite";
      if (this.durableArtifactsByStore[store] && details.artifactId) {
        this.durableArtifactsByStore[store].add(details.artifactId);
      }
    }
    if (kind === "persist_checkpoint") {
      const store = details.store || "sqlite";
      const refs = details.artifactIds || extractOffloadArtifactIds(details.checkpoint);
      for (const artId of refs) {
        if (store === "pg") {
          const inPg = this.durableArtifactsByStore.pg.has(artId);
          const inObj = this.durableArtifactsByStore.objectStore.has(artId);
          if (!inPg && !inObj) {
            this.violations.push(
              `Persistency-order violation: PG checkpoint (${details.runId || "?"}) persisted before artifact ${artId}`
            );
          }
        } else if (store === "sqlite") {
          if (!this.durableArtifactsByStore.sqlite.has(artId)) {
            this.violations.push(
              `Persistency-order violation: SQLite checkpoint (${details.runId || "?"}) persisted before artifact ${artId}`
            );
          }
        }
      }
    }
    if (kind === "stale_regression") {
      this.violations.push(`Stale read/write regression: ${details.reason || "unknown"}`);
    }
    return entry;
  }

  assertClean() {
    assert.deepEqual(this.violations, []);
  }
}

function makeFaultableMockPgPool({ onQuery = null } = {}) {
  const db = new DatabaseSync(":memory:");
  let failNextWrites = 0;
  let holdWriteGate = null;

  function normalizePgSqlAndParams(rawSql, rawParams = []) {
    let sql = String(rawSql || "")
      .replace(/::jsonb\b/gi, "")
      .replace(/::text\[\]/gi, "")
      .replace(/TIMESTAMPTZ/gi, "TEXT")
      .replace(/JSONB/gi, "TEXT")
      .replace(/BOOLEAN/gi, "INTEGER")
      .replace(/\bNOW\(\)/gi, "CURRENT_TIMESTAMP")
      .replace(/\bADD COLUMN IF NOT EXISTS\b/gi, "ADD COLUMN");

    const params = Array.isArray(rawParams)
      ? rawParams.map(v => {
          if (typeof v === "boolean") return v ? 1 : 0;
          if (Array.isArray(v)) return JSON.stringify(v);
          return v === undefined ? null : v;
        })
      : [];

    let out = "";
    let inSingle = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'" && sql[i - 1] !== "\\") {
        inSingle = !inSingle;
        out += ch;
        continue;
      }
      if (!inSingle && ch === "$" && /\d/.test(sql[i + 1] || "")) {
        let num = "";
        let j = i + 1;
        while (j < sql.length && /\d/.test(sql[j])) {
          num += sql[j];
          j++;
        }
        out += `?${num}`;
        i = j - 1;
        continue;
      }
      out += ch;
    }
    return { sql: out, params };
  }

  async function query(sql, params = []) {
    const trimmed = String(sql || "").trim();
    if (!trimmed || /^(BEGIN|COMMIT|ROLLBACK)$/i.test(trimmed)) {
      return { rows: [], rowCount: 0 };
    }
    const { sql: normSql, params: normParams } = normalizePgSqlAndParams(trimmed, params);
    const statements = normSql
      .split(/;\s*(?=\n|$)/)
      .map(s => s.trim())
      .filter(Boolean);
    if (statements.length > 1 && normParams.length === 0) {
      for (const s of statements) {
        if (/^\s*ALTER TABLE\b/i.test(s)) {
          try {
            db.exec(s);
          } catch (err) {
            if (!/duplicate column name/i.test(String(err?.message || ""))) throw err;
          }
        } else {
          db.exec(s);
        }
      }
      return { rows: [], rowCount: 0 };
    }
    if (/^\s*ALTER TABLE\b/i.test(normSql)) {
      try {
        db.exec(normSql);
      } catch (err) {
        if (!/duplicate column name/i.test(String(err?.message || ""))) throw err;
      }
      return { rows: [], rowCount: 0 };
    }

    const isRead = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(normSql) && !/\bRETURNING\b/i.test(normSql);
    if (!isRead && holdWriteGate) {
      await holdWriteGate;
    }
    if (!isRead && failNextWrites > 0) {
      failNextWrites -= 1;
      throw new Error("Injected PG write fault");
    }
    if (typeof onQuery === "function") {
      onQuery({ sql: normSql, params: normParams, isRead });
    }
    const stmt = db.prepare(normSql);
    if (isRead) {
      const rows = stmt.all(...normParams);
      return { rows, rowCount: rows.length };
    }
    if (/\bRETURNING\b/i.test(normSql)) {
      const rows = stmt.all(...normParams);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...normParams);
    return { rows: [], rowCount: Number(info?.changes || 0) };
  }

  return {
    db,
    setFailNextWrites(n) {
      failNextWrites = Number(n) || 0;
    },
    holdWrites() {
      let release;
      holdWriteGate = new Promise(r => {
        release = r;
      });
      return () => {
        holdWriteGate = null;
        release();
      };
    },
    query,
    connect: async () => ({ query, release: () => {} }),
    end: async () => {
      try {
        db.close();
      } catch {}
    },
  };
}

function makeFaultableDoHarness({
  geminiHandler,
  failB2PutCount = 0,
  delayB2PutMs = 0,
  delayTokenResolveMs = 0,
  trackGetAlarm = true,
  crashBeforeSetAlarm = false,
} = {}) {
  const db = new DatabaseSync(":memory:");
  const pendingWaitUntil = [];
  const wsEvents = [];
  let nextAlarmMs = null;
  let crashOnSetAlarm = Boolean(crashBeforeSetAlarm);
  let remainingB2Failures = failB2PutCount;
  const b2PutHistory = [];

  const kvStore = new Map();
  const mockKv = {
    async getWithMetadata(key) {
      const entry = kvStore.get(key);
      if (!entry) return { value: null, metadata: null };
      return { value: entry.value.slice(0), metadata: { ...entry.metadata } };
    },
    async put(key, value, opts = {}) {
      const buf = value instanceof ArrayBuffer ? value.slice(0) : new TextEncoder().encode(String(value)).buffer;
      kvStore.set(key, { value: buf, metadata: opts.metadata || {} });
    },
    async delete(key) {
      kvStore.delete(key);
    },
  };

  const b2Bucket = new Map();
  const b2Env = {
    B2_ENDPOINT: "s3.us-west-004.backblazeb2.com",
    B2_BUCKET: "ai-kb-vardalith-test",
    B2_KEY_ID: "b2-key",
    B2_APP_KEY: "b2-secret",
    VAULT_SECRET: "shared-vault-secret",
    KB_CACHE: mockKv,
    __FETCH_B2: async (url, init) => {
      if (init.method === "PUT") {
        b2PutHistory.push({ url, atMs: Date.now() });
        if (delayB2PutMs > 0) {
          await new Promise(r => setTimeout(r, delayB2PutMs));
        }
        if (remainingB2Failures > 0) {
          remainingB2Failures -= 1;
          return new Response("Transient B2 Failure", { status: 503 });
        }
        b2Bucket.set(url, {
          body: new Uint8Array(init.body),
          contentType: init.headers.get("content-type") || "application/json",
          etag: '"b2-etag"',
        });
        return new Response(null, { status: 200, headers: { ETag: '"b2-etag"' } });
      }
      if (init.method === "GET") {
        const hit = b2Bucket.get(url);
        if (!hit) return new Response("Not Found", { status: 404 });
        return new Response(hit.body, {
          status: 200,
          headers: {
            "Content-Type": hit.contentType,
            "Content-Length": String(hit.body.byteLength),
            ETag: hit.etag,
          },
        });
      }
      return new Response("Method Not Allowed", { status: 405 });
    },
  };

  function makeStorage() {
    return {
      sql: {
        exec(query, ...params) {
          if (params.length === 0 && !/^\s*SELECT\b/i.test(query)) {
            db.exec(query);
            return { toArray: () => [] };
          }
          const stmt = db.prepare(query);
          if (/^\s*SELECT\b/i.test(query)) {
            return { toArray: () => stmt.all(...params) };
          }
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      transactionSync(fn) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const out = fn();
          db.exec("COMMIT");
          return out;
        } catch (err) {
          try {
            db.exec("ROLLBACK");
          } catch {}
          throw err;
        }
      },
      async setAlarm(ms) {
        if (crashOnSetAlarm) {
          throw new Error("DO isolate crashed right before setAlarm");
        }
        nextAlarmMs = ms;
      },
      ...(trackGetAlarm
        ? {
            async getAlarm() {
              return nextAlarmMs;
            },
          }
        : {}),
    };
  }

  function createDoEnv(waitUntilBucket) {
    return {
      WORKSPACE_AUTH_SECRET: "ws-secret-vardalith",
      VAULT_SECRET: "shared-vault-secret",
      GEMINI_API_KEY: "AIzaTestKeyPrimary",
      PAGES_ORIGIN: "https://example.invalid",
      B2_VAULT: {
        fetch: req => workerB2.fetch(req, b2Env, { waitUntil: p => waitUntilBucket.push(Promise.resolve(p)) }),
      },
      __FETCH_GEMINI: geminiHandler,
    };
  }

  function instantiateDo({ withDelayTokenResolve = delayTokenResolveMs } = {}) {
    const doCtx = {
      storage: makeStorage(),
      waitUntil(p) {
        pendingWaitUntil.push(Promise.resolve(p));
      },
      blockConcurrencyWhile(fn) {
        return fn();
      },
      getWebSockets() {
        return [
          {
            send(msg) {
              try {
                wsEvents.push(JSON.parse(msg));
              } catch {}
            },
            deserializeAttachment() {
              return { clientId: "vardalith-tab" };
            },
            close() {},
          },
        ];
      },
    };
    const env = createDoEnv(pendingWaitUntil);
    const doInstance = new WorkspaceDO(doCtx, env);
    if (withDelayTokenResolve > 0) {
      const origResolve = doInstance.resolveMergedWorkspaceTokens.bind(doInstance);
      doInstance.resolveMergedWorkspaceTokens = async (...args) => {
        await new Promise(r => setTimeout(r, withDelayTokenResolve));
        return origResolve(...args);
      };
    }
    return { doInstance, env, doCtx };
  }

  const first = instantiateDo();
  return {
    db,
    b2Bucket,
    b2PutHistory,
    wsEvents,
    pendingWaitUntil,
    doInstance: first.doInstance,
    env: first.env,
    instantiateFreshDoAfterCrash(opts = {}) {
      nextAlarmMs = null;
      crashOnSetAlarm = false;
      return instantiateDo(opts);
    },
    getNextAlarmMs: () => nextAlarmMs,
    setAlarmForTest: ms => {
      nextAlarmMs = ms;
    },
    async flushWaitUntil() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

test("Vardalith hybrid detector: artifact_upsert persists to ObjectStore + PG strictly before any [[OFFLOAD:...]] checkpoint and async ops never reorder ahead of pg_sync_outbox", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-vardalith-art-"));
  const monitor = new VardalithPersistencyMonitor();

  const pgPool = makeFaultableMockPgPool({
    onQuery({ sql, params, isRead }) {
      if (isRead) return;
      if (/INSERT INTO run_artifacts/i.test(sql)) {
        monitor.record("persist_artifact", { store: "pg", artifactId: String(params[0] || "") });
      } else if (/INSERT INTO agent_runs/i.test(sql) || /UPDATE agent_runs SET/i.test(sql)) {
        const cpCandidates = params.filter(
          p => typeof p === "string" && p.includes("OFFLOAD:")
        );
        for (const cpStr of cpCandidates) {
          monitor.record("persist_checkpoint", {
            store: "pg",
            runId: "run-vard-1",
            checkpoint: cpStr,
          });
        }
      }
    },
  });

  const baseObjStore = createTenantObjectStore({ dataDir: path.join(tmpRoot, "obj"), env: {} });
  let failObjectPutCount = 1; // Fault first ObjectStore PUT so outbox blocks artifact_upsert
  const faultObjStore = {
    ...baseObjStore,
    mode: "s3_mock",
    async putObject(wsId, bucket, relKey, buf, contentType) {
      if (failObjectPutCount > 0) {
        failObjectPutCount -= 1;
        throw new Error("Simulated S3/B2 transient write fault before PG checkpoint");
      }
      const res = await baseObjStore.putObject(wsId, bucket, relKey, buf, contentType);
      const m = /\/([^/]+)\.txt$/.exec(relKey);
      if (m) monitor.record("persist_artifact", { store: "objectStore", artifactId: m[1] });
      return res;
    },
  };

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);
    const dbPath = path.join(tmpRoot, "runs.sqlite");
    const store = createAgentRunStore({
      dbPath,
      pgPool,
      objectStore: faultObjStore,
    });
    await store.init();

    const run = store.createRun({
      runId: "run-vard-1",
      jobId: "job-vard-1",
      workspaceId: "ws_vard",
      status: "running",
      maxSteps: 8,
    });
    assert.equal(run.status, "running");
    await store.flushPendingWrites();

    // Run real managed tool loop with a large (>16KB) tool output so prepareCompactedLoopContext
    // invokes saveArtifact and embeds [[OFFLOAD:<artId>]] into round checkpoint.
    const hugeToolPayload = "VARDALITH-TOOL-DATA-" + "Z".repeat(22_000) + "-END";
    let roundNum = 0;
    let savedArtifactId = "";
    let capturedCp = null;

    const loopRes = await runManagedToolLoop({
      keys: ["AIzaTestVardalithKey"],
      contents: [{ role: "user", parts: [{ text: "Analyze massive payload" }] }],
      round: 0,
      maxRounds: 4,
      sliceRounds: 1,
      runId: run.runId,
      saveArtifact: async art => {
        const res = store.saveArtifact({
          artifactId: art.artifactId,
          runId: run.runId,
          workspaceId: "ws_vard",
          toolName: art.toolName,
          round: art.round,
          content: art.content,
        });
        savedArtifactId = res.artifactId;
        monitor.record("persist_artifact", { store: "sqlite", artifactId: res.artifactId });
        return res;
      },
      generateRound: async () => {
        roundNum += 1;
        if (roundNum === 1) {
          const fc = { name: "heavy_tool", args: { q: "x" } };
          return {
            functionCalls: [fc],
            content: { role: "model", parts: [{ functionCall: fc }] },
            text: "",
          };
        }
        return { functionCalls: [], text: "Done", content: { role: "model", parts: [{ text: "Done" }] } };
      },
      executeCallBatch: async ({ calls }) => ({
        paused: false,
        responseParts: calls.map(c => ({
          functionResponse: { name: c.name, response: { text: hugeToolPayload } },
        })),
      }),
      onRoundCheckpoint: async info => {
        const cp = buildLoopCheckpoint({
          jobId: "job-vard-1",
          runId: run.runId,
          round: info.round,
          loopContents: info.activeContents,
          ropeStore: info.ropeStore,
          ropeRootHash: info.ropeRootHash,
          hashropeStats: info.hashropeStats,
          compactionSummary: info.compactionSummary,
        });
        capturedCp = cp;
        monitor.record("persist_checkpoint", {
          store: "sqlite",
          runId: run.runId,
          checkpoint: cp,
        });
        // Intentionally use updateRunStateAsync immediately (would bypass outbox before our fix!)
        await store.updateRunStateAsync(run.runId, "running", {
          currentRound: info.round,
          checkpoint: cp,
        });
      },
      onSlicePause: async () => true,
      streamFinalAnswer: async () => "Should not stream during slice pause",
    });

    assert.equal(loopRes.sliced, true);
    assert.ok(savedArtifactId, "Large tool response should have triggered artifact offload");
    const cpRefs = extractOffloadArtifactIds(capturedCp);
    assert.ok(cpRefs.includes(savedArtifactId), "Checkpoint must reference offloaded artifact ID");

    // Because first ObjectStore PUT faulted, pg_sync_outbox must have retained FIFO order:
    // neither artifact_upsert nor checkpointed run_state_update should have jumped to PG!
    const pgPreRows = await pgPool.query("SELECT checkpoint_json FROM agent_runs WHERE run_id = $1", [run.runId]);
    assert.equal(pgPreRows.rows[0]?.checkpoint_json || "", "", "PG must NOT receive checkpoint before artifact is durably flushed");

    // Calling getRunAsync & reapStaleRunsAsync while outbox has newer SQLite checkpoint must NOT regress SQLite or falsely fail the run!
    const liveDuringOutage = await store.getRunAsync(run.runId);
    if (!liveDuringOutage?.checkpoint) {
      monitor.record("stale_regression", { reason: "getRunAsync returned stale PG checkpoint during outbox backlog" });
    }
    assert.ok(liveDuringOutage?.checkpoint, "getRunAsync must preserve newer local outbox checkpoint");

    // Simulate reaper during PG/ObjectStore lag (forceOrphaned: true)
    const reapDuringOutage = await store.reapStaleRunsAsync({ forceOrphaned: true });
    assert.equal(reapDuringOutage.resumableRuns.length, 1);
    assert.equal(store.getRun(run.runId).status, "paused_resumable");

    // Now heal ObjectStore & reboot store on same SQLite DB; replay outbox and verify full recovery
    store.close();
    const storeRebooted = createAgentRunStore({
      dbPath,
      pgPool,
      objectStore: faultObjStore,
    });
    await storeRebooted.init();

    assert.equal(storeRebooted.getOutboxStats().pendingCount, 0);
    const recoveredRun = await storeRebooted.getRunAsync(run.runId);
    assert.equal(recoveredRun.status, "paused_resumable");
    assert.ok(extractOffloadArtifactIds(recoveredRun.checkpoint).includes(savedArtifactId));

    let rebuiltContent = "";
    let nextOffset = 0;
    while (true) {
      const art = await storeRebooted.getArtifactAsync(savedArtifactId, { runId: run.runId, offsetChars: nextOffset, maxChars: 20_000 });
      assert.equal(art.ok, true);
      rebuiltContent += art.content;
      if (!art.hasMore) break;
      nextOffset = art.nextOffsetChars;
    }
    assert.ok(rebuiltContent.includes(hugeToolPayload));

    const hydrated = hydrateCheckpointLoopContents(recoveredRun.checkpoint);
    assert.ok(hydrated.messages.length >= 2);
    monitor.assertClean();
    storeRebooted.close();
  } finally {
    await pgPool.end();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Vardalith dual-store crash permutation matrix: recovers paused_resumable regardless of crash between serverJobStore & serverRunStore", async () => {
  const sampleCp = buildLoopCheckpoint({
    jobId: "job-matrix-1",
    runId: "run-matrix-1",
    round: 3,
    loopContents: [
      { role: "user", parts: [{ text: "Continue deep verification" }] },
      { role: "model", parts: [{ text: "Working on round 3..." }] },
    ],
    compactionSummary: "Matrix compaction summary",
  });

  for (const crashPoint of ["after_job_before_run", "after_run_before_job"]) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `aikb-vardalith-${crashPoint}-`));
    const jobsDbPath = path.join(tmpRoot, "jobs.sqlite");
    const runsDbPath = path.join(tmpRoot, "runs.sqlite");
    let fakeNow = 1_760_000_000_000;

    try {
      // Phase 1: pre-crash process mutates one store then crashes before the second
      const jobStore1 = createBackgroundJobStore({ dbPath: jobsDbPath, nowFn: () => fakeNow });
      const runStore1 = createAgentRunStore({ dbPath: runsDbPath, nowFn: () => fakeNow });

      jobStore1.createJob({
        jobId: "job-matrix-1",
        workspaceId: "ws_matrix",
        kind: "chat",
        primaryModel: "gemini-4-hydrogen",
      });
      runStore1.createRun({
        runId: "run-matrix-1",
        jobId: "job-matrix-1",
        workspaceId: "ws_matrix",
        status: "running",
        modelUsed: "gemini-4-hydrogen",
      });

      if (crashPoint === "after_job_before_run") {
        // Checkpoint landed in jobStore ONLY; crash before runStore.updateRunState!
        jobStore1.checkpointJob("job-matrix-1", sampleCp);
      } else {
        // Checkpoint landed in runStore ONLY; crash before jobStore.checkpointJob!
        runStore1.updateRunState("run-matrix-1", "running", {
          currentRound: 3,
          checkpoint: sampleCp,
          compactionSummary: "Matrix compaction summary",
        });
      }
      jobStore1.close();
      runStore1.close();

      // Phase 2: fresh boot with orchestrator crash recovery
      fakeNow += 180_000;
      const jobStore2 = createBackgroundJobStore({ dbPath: jobsDbPath, nowFn: () => fakeNow });
      const runStore2 = createAgentRunStore({ dbPath: runsDbPath, nowFn: () => fakeNow });

      let resumedCalls = 0;
      let capturedResumedState = null;
      let releaseResumeGate = null;
      const resumeStarted = new Promise(r => {
        releaseResumeGate = r;
      });

      const orchestrator = createOrchestrationService({
        getServerJobStore: () => jobStore2,
        getServerRunStore: () => runStore2,
        getLocalEdge: () => null,
        getMcpRegistryForWorkspaceAsync: async () => null,
        getGeminiApiKeys: () => ["AIzaTestMatrixKey"],
        resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys: ["AIzaTestMatrixKey"] }),
        resolveActiveDomainPack: () => null,
        resolveMergedWorkspaceTokens: async (_req, _pack, t) => t || {},
        formatGeminiError: (e, d) => e?.message || d,
        resumeServerChatAfterApproval: async ({ pausedState, callbacks }) => {
          resumedCalls += 1;
          capturedResumedState = pausedState;
          releaseResumeGate();
          callbacks.onChunk(`Resumed cleanly from ${crashPoint}`);
          return {
            completed: true,
            meta: { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
            compactionSummary: "Done after recovery",
          };
        },
      });

      await orchestrator.reapStaleAndRecoverOnBoot();
      await resumeStarted;
      await new Promise(r => setTimeout(r, 25));

      assert.equal(resumedCalls, 1, `[${crashPoint}] Run must auto-resume exactly once`);
      assert.equal(capturedResumedState.round, 3);
      assert.equal(capturedResumedState.loopContents.length, 2);

      const finalJob = jobStore2.getJob("job-matrix-1");
      const finalRun = runStore2.getRun("run-matrix-1");
      assert.equal(finalJob.status, "done", `[${crashPoint}] job must finish as done`);
      assert.equal(finalRun.status, "completed", `[${crashPoint}] run must finish as completed`);
      assert.equal(finalRun.text, `Resumed cleanly from ${crashPoint}`);

      orchestrator.stopReaper();
      jobStore2.close();
      runStore2.close();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
});

test("Vardalith outbox-backed crash recovery: async reap & PG drain never clobber or misclassify paused_resumable under transient PG outage", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-vardalith-pg-matrix-"));
  const pgPool = makeFaultableMockPgPool();
  const jobsDbPath = path.join(tmpRoot, "jobs.sqlite");
  const runsDbPath = path.join(tmpRoot, "runs.sqlite");
  let fakeNow = 1_760_100_000_000;

  try {
    await pgPool.query(POSTGRES_TENANT_DDL);

    // Phase 1: create run + job while PG is healthy, then fault PG before round checkpoint
    const jobStore1 = createBackgroundJobStore({ dbPath: jobsDbPath, pgPool, nowFn: () => fakeNow });
    const runStore1 = createAgentRunStore({ dbPath: runsDbPath, pgPool, nowFn: () => fakeNow });
    await jobStore1.init();
    await runStore1.init();

    jobStore1.createJob({ jobId: "job-pg-race", workspaceId: "ws_pg_race", kind: "chat" });
    runStore1.createRun({ runId: "run-pg-race", jobId: "job-pg-race", workspaceId: "ws_pg_race", status: "running" });
    await jobStore1.flushPendingWrites();
    await runStore1.flushPendingWrites();

    // PG goes down right before checkpoint commits!
    pgPool.setFailNextWrites(10);
    const cp = buildLoopCheckpoint({
      jobId: "job-pg-race",
      runId: "run-pg-race",
      round: 2,
      loopContents: [{ role: "user", parts: [{ text: "Persist through PG outage" }] }],
    });
    runStore1.updateRunState("run-pg-race", "running", { currentRound: 2, checkpoint: cp });
    await runStore1.flushPendingWrites();
    assert.ok(runStore1.getOutboxStats().pendingCount >= 1);

    jobStore1.close();
    runStore1.close();

    // Phase 2: crash reboot while PG is STILL rejecting writes — reapStaleRunsAsync must NOT inspect stale PG checkpoint='' and mark failed!
    fakeNow += 120_000;
    const jobStore2 = createBackgroundJobStore({ dbPath: jobsDbPath, pgPool, nowFn: () => fakeNow });
    const runStore2 = createAgentRunStore({ dbPath: runsDbPath, pgPool, nowFn: () => fakeNow });
    await jobStore2.init();
    await runStore2.init();

    const reapOutage = await runStore2.reapStaleRunsAsync({ forceOrphaned: true });
    assert.equal(reapOutage.resumableRuns.length, 1);
    assert.equal(runStore2.getRun("run-pg-race").status, "paused_resumable");

    // Phase 3: PG recovers -> replay outbox immediately even if a concurrent non-retry drain (retryFailed: false) just started ->
    // paused_resumable + checkpoint reach PG intact -> claimRunAsync + resume succeed!
    pgPool.setFailNextWrites(0);
    const nonRetryDrain = runStore2.replayPgOutbox({ retryFailed: false });
    await runStore2.replayPgOutbox({ retryFailed: true });
    await nonRetryDrain;
    assert.equal(runStore2.getOutboxStats().pendingCount, 0);

    const pgRun = await runStore2.getRunAsync("run-pg-race");
    assert.equal(pgRun.status, "paused_resumable");
    assert.equal(pgRun.currentRound, 2);

    const claimed = await runStore2.claimRunAsync("run-pg-race", ["paused_resumable"]);
    assert.equal(claimed.status, "running");

    jobStore2.close();
    runStore2.close();
  } finally {
    await pgPool.end();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Vardalith DO persistency races: lost setAlarm recovery, B2 waitUntil tracking, and concurrent alarm() + fetch() zero double-launch", async () => {
  // Part A: Crash right before setAlarm after writing paused_slice_json
  let roundCalls = 0;
  const harnessCrash = makeFaultableDoHarness({
    crashBeforeSetAlarm: true,
    trackGetAlarm: true,
    failB2PutCount: 0,
    geminiHandler: async (_url, init) => {
      roundCalls += 1;
      const bodyStr = typeof init?.body === "string" ? init.body : "";
      if (bodyStr.includes("streamGenerateContent")) {
        return new Response(
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Recovered after lost alarm" }] } }] })}\n\ndata: [DONE]\n\n`,
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Recovered after lost alarm" }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });

  // 1) Simulate a DO run that saved >64KB artifact (verifying waitUntil tracks B2 offload) and paused slice,
  //    but isolate died BEFORE setAlarm succeeded (so nextAlarmMs / getAlarm() === null).
  harnessCrash.doInstance.ensureSchema();
  const seededArt = await harnessCrash.doInstance.saveRunArtifact({
    artifactId: "art-vard-do-1",
    runId: "run-vard-do-1",
    toolName: "vm_exec",
    content: "B2-WAITUNTIL-" + "K".repeat(70_000),
  });
  assert.ok(seededArt.artifactId);
  assert.ok(harnessCrash.pendingWaitUntil.length >= 1, "saveRunArtifact >64KB must register B2 PUT with ctx.waitUntil");
  await harnessCrash.flushWaitUntil();
  assert.equal(harnessCrash.b2Bucket.size, 1, "B2 PUT must complete before waitUntil resolves");

  const seededRunId = harnessCrash.doInstance.ensureDurableRunForJob({
    jobId: "job-vard-do-1",
    threadId: "th-vard-1",
    status: "running",
  });
  const sliceCp = buildLoopCheckpoint({
    jobId: "job-vard-do-1",
    runId: seededRunId,
    round: 1,
    loopContents: [{ role: "user", parts: [{ text: "Finish after lost alarm" }] }],
  });
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  harnessCrash.doInstance.sql.exec(
    `INSERT INTO jobs (
      job_id, thread_id, kind, status, text, model_used, effective_thinking_level, fallback_from,
      requested_thinking_level, tool_calls_json, added_sources_json, error, checkpoint_json, created_at, updated_at, updated_at_ms
    ) VALUES (?, ?, 'chat', 'running', '', 'gemini-4-hydrogen', 'HIGH', '', 'HIGH', '[]', '[]', '', ?, ?, ?, ?)`,
    "job-vard-do-1",
    "th-vard-1",
    JSON.stringify(sliceCp),
    nowIso,
    nowIso,
    now
  );
  harnessCrash.doInstance.updateDurableRun(seededRunId, "running", {
    currentRound: 1,
    checkpoint: sliceCp,
    pausedSlice: { ...sliceCp, jobId: "job-vard-do-1", runId: seededRunId, threadId: "th-vard-1", loopContents: { messages: sliceCp.loopContents, threadRole: "worker" } },
  });
  // Reboot fresh DO with NO alarm scheduled (getAlarm() returns null)
  const rebooted = harnessCrash.instantiateFreshDoAfterCrash({ withDelayTokenResolve: 0 });
  rebooted.doInstance.ensureSchema();
  await rebooted.doInstance.reapOrphanedRunsAndDrainQueue({ onBoot: true, launchDrained: true });
  await harnessCrash.flushWaitUntil();

  const recoveredRun = rebooted.doInstance.getDurableRun(seededRunId);
  assert.equal(recoveredRun.status, "completed", "Lost-alarm sliced run must recover on boot instead of stranding forever");

  // Part B: Concurrent alarm() + fetch('/api/edge/runs') while resolveMergedWorkspaceTokens yields
  let modelInvocations = 0;
  const harnessRace = makeFaultableDoHarness({
    delayTokenResolveMs: 45,
    geminiHandler: async () => {
      modelInvocations += 1;
      return new Response(
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Single execution ok" }] } }] })}\n\ndata: [DONE]\n\n`,
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    },
  });
  harnessRace.doInstance.ensureSchema();
  const raceRunId = harnessRace.doInstance.ensureDurableRunForJob({
    jobId: "job-vard-race",
    threadId: "th-vard-race",
    status: "running",
  });
  const raceCp = buildLoopCheckpoint({
    jobId: "job-vard-race",
    runId: raceRunId,
    round: 1,
    loopContents: [{ role: "user", parts: [{ text: "Avoid double execution" }] }],
  });
  const tNow = Date.now();
  const tIso = new Date(tNow).toISOString();
  harnessRace.doInstance.sql.exec(
    `INSERT INTO jobs (
      job_id, thread_id, kind, status, text, model_used, effective_thinking_level, fallback_from,
      requested_thinking_level, tool_calls_json, added_sources_json, error, checkpoint_json, created_at, updated_at, updated_at_ms
    ) VALUES (?, ?, 'chat', 'running', '', 'gemini-4-hydrogen', 'HIGH', '', 'HIGH', '[]', '[]', '', ?, ?, ?, ?)`,
    "job-vard-race",
    "th-vard-race",
    JSON.stringify(raceCp),
    tIso,
    tIso,
    tNow
  );
  harnessRace.doInstance.updateDurableRun(raceRunId, "running", {
    currentRound: 1,
    checkpoint: raceCp,
    pausedSlice: { ...raceCp, jobId: "job-vard-race", runId: raceRunId, threadId: "th-vard-race", loopContents: { messages: raceCp.loopContents, threadRole: "worker" } },
  });
  harnessRace.setAlarmForTest(tNow + 50);

  // Fire alarm() AND concurrent reapOrphanedRunsAndDrainQueue({ onBoot: false }) at the same instant!
  await Promise.all([
    harnessRace.doInstance.alarm(),
    harnessRace.doInstance.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }),
    harnessRace.doInstance.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }),
  ]);
  await harnessRace.flushWaitUntil();

  assert.equal(modelInvocations, 1, "alarm() + concurrent reapOrphanedRunsAndDrainQueue must NEVER double-launch a sliced run");
  assert.equal(harnessRace.doInstance.getDurableRun(raceRunId).status, "completed");
});
