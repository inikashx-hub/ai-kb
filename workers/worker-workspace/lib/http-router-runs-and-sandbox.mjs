import {
  RUN_EVENT_TYPES,
  isTerminalRunState,
} from "../../../web/lib/run-state-core.mjs";
import {
  normalizeProgentPolicy,
} from "../../../web/lib/progent-policy-core.mjs";
import {
  DEFAULT_CLOUD_JOB_TTL_MS,
  DEFAULT_CLOUD_MAX_JOBS,
  buildPhoneOffCatchupDigest,
  computeNextScheduledWakeMs,
  parseSinceTimestampMs,
} from "../../../web/lib/phone-off-cloud-core.mjs";

export function createRunsAndSandboxRouteHandler({
  VALID_RUN_ID_RE,
  enc,
  collectGeminiKeys,
  jsonRes,
}) {
  return async function handleRunsAndSandboxRoutes(request, url, pathname) {
    const buildWorkerPhoneOffDigest = async (sinceRaw = "") => {
      const nowMs = Date.now();
      const jobRows = this.sql
        .exec("SELECT job_id, thread_id, kind, status, model_used, error, updated_at, updated_at_ms FROM jobs ORDER BY updated_at_ms DESC LIMIT ?", DEFAULT_CLOUD_MAX_JOBS)
        .toArray();
      const jobs = jobRows.map((row) => ({
        jobId: String(row.job_id || ""),
        threadId: String(row.thread_id || ""),
        kind: String(row.kind || "chat"),
        status: String(row.status || ""),
        modelUsed: String(row.model_used || ""),
        error: String(row.error || ""),
        updatedAt: String(row.updated_at || ""),
        updatedAtMs: Number(row.updated_at_ms || 0),
      }));
      const runs = this.listDurableRuns({ limit: 64 });
      const remRows = this.sql
        .exec("SELECT id, fire_at_ms, status FROM reminders WHERE status IN ('pending', 'scheduled') ORDER BY fire_at_ms ASC LIMIT 16")
        .toArray();
      const rtRows = this.sql
        .exec("SELECT id, enabled, next_run_ms FROM routines WHERE enabled = 1 ORDER BY next_run_ms ASC LIMIT 24")
        .toArray();
      const pushRow = this.sql.exec("SELECT COUNT(*) AS cnt FROM push_subscriptions").toArray()[0];
      const pushSubscriptionCount = Math.max(0, Number(pushRow?.cnt || 0));
      let alarmAtMs = 0;
      try {
        alarmAtMs = Number(await this.ctx?.storage?.getAlarm?.()) || 0;
      } catch (err) {
        console.warn("[worker-continuity] getAlarm failed:", err);
      }
      const nextWakeAtMs = computeNextScheduledWakeMs({
        reminders: remRows,
        routines: rtRows.map((r) => ({ enabled: Number(r.enabled) === 1, nextRunAtMs: Number(r.next_run_ms || 0) })),
        alarmAtMs,
        fallbackIntervalMs: 60_000,
        nowMs,
      });
      const fallbackKeyCount = typeof collectGeminiKeys === "function" ? collectGeminiKeys(this.env).length : 0;
      const sinceMs = parseSinceTimestampMs(sinceRaw, 0);
      return buildPhoneOffCatchupDigest({
        jobs,
        runs,
        sinceMs,
        nowMs,
        uptimeSec: this.lastAlarmAtMs ? Math.max(0, Math.round((nowMs - Number(this.bootedAtMs || this.lastAlarmAtMs)) / 1000)) : 0,
        schedulerActive: true,
        retentionMs: DEFAULT_CLOUD_JOB_TTL_MS,
        maxJobs: DEFAULT_CLOUD_MAX_JOBS,
        lastBootAtMs: Number(this.bootedAtMs || 0),
        reaperStats: this.lastReaperStats || null,
        runtime: "worker",
        nextWakeAtMs,
        pushSubscriptionCount,
        fallbackKeyCount,
        checkpointing: true,
      });
    };

    if ((pathname === "/api/edge/runs/phone-off-digest" || pathname === "/api/runs/phone-off-digest") && request.method === "GET") {
      const digest = await buildWorkerPhoneOffDigest(url.searchParams.get("since") || "");
      return jsonRes({ workspaceId: this.workspaceId || "default-workspace", ...digest });
    }

    if ((pathname === "/api/edge/runs/wake-recovery" || pathname === "/api/runs/wake-recovery") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const recovery = await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => null);
      await this.scheduleNextAlarm().catch(() => {});
      const digest = await buildWorkerPhoneOffDigest(body?.since || url.searchParams.get("since") || "");
      return jsonRes({ workspaceId: this.workspaceId || "default-workspace", recovery, ...digest });
    }

    if (pathname === "/api/edge/runs" && request.method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 24));
      const status = String(url.searchParams.get("status") || "").trim();
      return jsonRes({ ok: true, runtime: "worker", runs: this.listDurableRuns({ limit, status }) });
    }

    const runEventsMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/events$/);
    if (runEventsMatch && request.method === "GET") {
      const runId = runEventsMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const afterSeq = Math.max(0, Number(url.searchParams.get("afterSeq") || request.headers.get("Last-Event-ID")) || 0);
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit")) || 200));
      const run = this.getDurableRun(runId, { includeSteps: true, afterSeq, limit });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const steps = Array.isArray(run.steps) ? run.steps : [];
      const events = this.listDurableRunEvents(runId, { afterSeq, limit });
      if (url.searchParams.get("format") === "json") {
        return jsonRes({ ok: true, run, steps, events });
      }
      const formatEventSse = (ev) => `id: ${ev.seq || 0}\nevent: ${ev.type || RUN_EVENT_TYPES.STEP}\ndata: ${JSON.stringify(ev)}\n\n`;
      if (url.searchParams.get("stream") === "1" && !isTerminalRunState(run.status)) {
        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        let closed = false;
        const writeFrame = (text) => {
          if (closed) return;
          void writer.write(enc.encode(text)).catch(() => { closed = true; });
        };
        writeFrame(`event: run\ndata: ${JSON.stringify({ run })}\n\n`);
        for (const ev of events) writeFrame(formatEventSse(ev));
        const unsub = this.subscribeDurableRunEvents(runId, (ev) => {
          writeFrame(formatEventSse(ev));
          if (ev?.type === RUN_EVENT_TYPES.SETTLED || isTerminalRunState(ev?.status)) {
            writeFrame(`event: done\ndata: ${JSON.stringify({ status: ev?.status || run.status, run: ev?.run || run })}\n\n`);
            unsub();
            if (!closed) {
              closed = true;
              void writer.close().catch(() => {});
            }
          }
        });
        request.signal?.addEventListener?.("abort", () => {
          unsub();
          if (!closed) {
            closed = true;
            void writer.close().catch(() => {});
          }
        }, { once: true });
        return new Response(readable, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
          },
        });
      }
      const chunks = [
        `event: run\ndata: ${JSON.stringify({ run })}\n\n`,
        ...(events.length > 0 ? events.map(formatEventSse) : steps.map((step) => `id: ${step.seq}\nevent: step\ndata: ${JSON.stringify({ step })}\n\n`)),
        `event: done\ndata: ${JSON.stringify({ status: run.status, run })}\n\n`,
      ];
      return new Response(chunks.join(""), {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    const runArtifactGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/artifacts\/([a-zA-Z0-9._-]{4,80})$/);
    if (runArtifactGetMatch && request.method === "GET") {
      const [, runId, artifactId] = runArtifactGetMatch;
      const art = this.getRunArtifact(artifactId, {
        runId,
        offsetChars: Number(url.searchParams.get("offsetChars")) || 0,
        maxChars: Number(url.searchParams.get("maxChars")) || 8000,
      });
      return jsonRes(art, art.ok ? 200 : 404);
    }

    const runArtifactsListMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/artifacts$/);
    if (runArtifactsListMatch && request.method === "GET") {
      const runId = runArtifactsListMatch[1];
      return jsonRes({ ok: true, runId, artifacts: this.listRunArtifacts(runId) });
    }

    const runCancelMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/cancel$/);
    if (runCancelMatch && request.method === "POST") {
      const runId = runCancelMatch[1];
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      if (run.jobId) {
        const ctrl = this.activeJobControllers.get(run.jobId);
        if (ctrl) {
          try { ctrl.abort(new Error("Cancelled by user")); } catch {}
        }
        this.sql.exec("UPDATE jobs SET status = 'cancelled', pending_tool_json = '', paused_state_json = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?", new Date().toISOString(), Date.now(), run.jobId);
      }
      const cancelled = this.cancelDurableRun(runId);
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
      await this.scheduleNextAlarm().catch(() => {});
      return jsonRes({ ok: true, run: cancelled });
    }

    const runPolicyNarrowMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/policy\/narrow$/);
    if (runPolicyNarrowMatch && request.method === "POST") {
      const runId = runPolicyNarrowMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const body = await request.json().catch(() => ({}));
      if (body.widen === true || body.approveWiden === true || body.allowWiden === true) {
        return jsonRes({
          ok: false,
          widenedAttempted: true,
          error: "Progent policies can only be monotonically narrowed via /policy/narrow. Widening requires Passkey re-authorization.",
        }, 409);
      }
      const delta = body.delta && typeof body.delta === "object" ? body.delta : body;
      const reason = String(body.reason || "Edge HTTP API monotonic confinement").slice(0, 220);
      const out = this.narrowDurableRunProgentPolicy(runId, delta, {
        actor: "user_api",
        reason,
        round: run.currentRound || 0,
      });
      if (!out?.ok) {
        return jsonRes({
          ok: false,
          widenedAttempted: Boolean(out?.widenedAttempted),
          rejectedWidenings: out?.rejectedWidenings || [],
          error: out?.error || "Unable to narrow Progent policy.",
          policy: out?.policy || run.progentPolicy || null,
        }, out?.widenedAttempted ? 409 : 400);
      }
      return jsonRes({
        ok: true,
        runId,
        policy: out.policy,
        run: out.run,
      });
    }

    const runPolicyGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/policy$/);
    if (runPolicyGetMatch && request.method === "GET") {
      const runId = runPolicyGetMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes({
        ok: true,
        runId,
        policy: run.progentPolicy || normalizeProgentPolicy({ runId }, runId),
      });
    }

    const runEvidenceMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/evidence$/);
    if (runEvidenceMatch && request.method === "GET") {
      const runId = runEvidenceMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const chain = this.getDurableRunEvidenceChain(runId);
      return jsonRes(chain);
    }

    const runContextGraphMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/context-graph$/);
    if (runContextGraphMatch && request.method === "GET") {
      const runId = runContextGraphMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const ctxGraph = this.getDurableRunContextGraph(runId);
      if (!ctxGraph) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(ctxGraph);
    }

    const runFocusMemMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/focus-memory$/);
    if (runFocusMemMatch && request.method === "GET") {
      const runId = runFocusMemMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const focusMem = this.getDurableRunFocusMemory(runId);
      if (!focusMem) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(focusMem);
    }

    const runDtocMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/dtoc-placeholders$/);
    if (runDtocMatch && request.method === "GET") {
      const runId = runDtocMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const dtocData = this.getDurableRunDtocPlaceholders(runId);
      if (!dtocData) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(dtocData);
    }

    const runContextPilotMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/context-pilot$/);
    if (runContextPilotMatch && request.method === "GET") {
      const runId = runContextPilotMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const ctxPilot = this.getDurableRunContextPilot(runId);
      if (!ctxPilot) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(ctxPilot);
    }

    const runRacLineageMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/rac-lineage$/);
    if (runRacLineageMatch && request.method === "GET") {
      const runId = runRacLineageMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const racData = this.getDurableRunRacLineage(runId);
      if (!racData) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(racData);
    }

    const runGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})$/);
    if (runGetMatch && request.method === "GET") {
      const run = this.getDurableRun(runGetMatch[1], { includeSteps: true });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes({ ok: true, ...run });
    }

    if (pathname === "/api/edge/workspace/files" && request.method === "GET") {
      const dirPath = String(url.searchParams.get("path") || ".");
      const out = await this.listWorkspaceFiles(dirPath);
      return jsonRes(out, out.ok ? 200 : 400);
    }

    if (pathname === "/api/edge/workspace/file" && request.method === "GET") {
      const filePath = String(url.searchParams.get("path") || "").trim();
      if (!filePath) return jsonRes({ error: "path is required" }, 400);
      const out = await this.readWorkspaceFile(filePath, Number(url.searchParams.get("maxChars")) || 32000);
      return jsonRes(out, out.ok ? 200 : 404);
    }

    if (pathname === "/api/edge/workspace/write" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.writeWorkspaceFile(body?.path || "", body?.content ?? "");
      return jsonRes(out, out.ok ? 200 : 400);
    }

    if (pathname === "/api/edge/workspace/snapshot" && request.method === "POST") {
      const out = await this.snapshotWorkspaceToVault();
      return jsonRes(out, 200);
    }

    if (pathname === "/api/edge/workspace/taint" && request.method === "GET") {
      const wsId = String(url.searchParams.get("workspaceId") || "default").trim() || "default";
      return jsonRes(this.getWorkspaceTaintStatusSync(wsId));
    }

    if (pathname === "/api/edge/workspace/taint/clear" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const targetPath = String(body?.path || "").trim();
      return jsonRes(this.clearWorkspaceTaintSync(wsId, targetPath));
    }

    if (pathname === "/api/edge/workspace/provenance" && request.method === "GET") {
      const manifest = this.getWorkspaceProvenanceManifestSync();
      return jsonRes(manifest);
    }

    if (pathname === "/api/edge/workspace/endorse" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const targetPath = String(body?.path || "").trim();
      if (!targetPath) return jsonRes({ error: "path is required" }, 400);
      const out = this.endorseWorkspaceArtifactSync(targetPath, {
        endorsementId: String(body?.endorsementId || `manual_${Date.now()}`),
        endorsedBy: String(body?.endorsedBy || "passkey_hitl"),
      });
      if (!out.ok) return jsonRes(out, out.tampered ? 409 : 404);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/workspace/run" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const toolName = body?.language === "javascript" ? "wasm_run_js" : "wasm_run_python";
      const out = await this.executeWorkerSandboxTool(toolName, body || {});
      return jsonRes(out.sanitized, out.sanitized?.ok ? 200 : 400);
    }

    if (pathname === "/internal/cron-brief" && request.method === "POST") {
      const res = await this.runCronDailyBrief();
      return jsonRes(res);
    }

    return null;
  };
}
