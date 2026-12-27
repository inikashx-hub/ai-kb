import {
  normalizeRoutineEventSource,
  normalizeRoutineRecord,
  normalizeRoutineRunRecord,
  resolveRoutineTargetRole,
  normalizeAllowedConnectors,
  generateVapidKeyPair,
  buildVapidAuthHeader,
  encryptWebPushPayload,
  randomTokenBase64Url,
  createPushActionToken,
  verifyPushActionToken,
  buildApprovalPushPayload,
} from "../../../web/lib/duet-core.mjs";

export function createWorkerNotificationsRoutines({ enc, makeUid } = {}) {
  function broadcast(eventObj, excludeClientId = "") {
    const sockets = typeof this.ctx.getWebSockets === "function" ? this.ctx.getWebSockets() : [];
    const payload = JSON.stringify(eventObj);
    for (const ws of sockets) {
      try {
        const att = typeof ws.deserializeAttachment === "function" ? ws.deserializeAttachment() : null;
        if (excludeClientId && att?.clientId === excludeClientId) continue;
        ws.send(payload);
      } catch {}
    }
  }

  function addNotification({ kind = "info", threadId = "", title = "", body = "", url = "", extraPush = null }) {
    const id = makeUid("notif");
    const createdAt = new Date().toISOString();
    this.sql.exec(
      "INSERT INTO notifications (id, kind, thread_id, title, body, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)",
      id,
      String(kind).slice(0, 40),
      String(threadId).slice(0, 80),
      String(title).slice(0, 140),
      String(body).slice(0, 400),
      createdAt
    );
    // Prune older notifications beyond 50
    this.sql.exec(
      "DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 50)"
    );
    const notif = { id, kind, threadId, title, body, createdAt, read: false };
    this.broadcast({ type: "notification", notification: notif });
    if (["worker_ready", "worker_waiting", "cron_brief", "routine", "reminder", "browser_takeover", "workspace_auth_expired", "workspace_token_expiring"].includes(kind)) {
      const targetUrl =
        url ||
        (kind === "worker_waiting"
          ? "/?mode=home"
          : (kind === "workspace_auth_expired" || kind === "workspace_token_expiring")
            ? "/?mode=home&openWorkspaceAuth=1"
            : threadId
              ? `/?mode=home&thread=${encodeURIComponent(threadId)}`
              : "/?mode=home");
      const pushPromise = (async () => {
        if (kind === "worker_waiting" && extraPush && typeof extraPush === "object" && extraPush.jobId) {
          const actionToken = extraPush.actionToken || await this.issuePushActionToken({
            jobId: extraPush.jobId,
            approvalId: extraPush.approvalId || extraPush.pendingToolAction?.approvalId || "",
            runId: extraPush.runId || "",
            threadId: notif.threadId,
          });
          const pushPayload = buildApprovalPushPayload({
            title: notif.title,
            body: notif.body,
            jobId: extraPush.jobId,
            approvalId: extraPush.approvalId || extraPush.pendingToolAction?.approvalId || "",
            runId: extraPush.runId || "",
            threadId: notif.threadId,
            toolName: extraPush.toolName || "",
            summary: extraPush.summary || "",
            pendingToolAction: extraPush.pendingToolAction || null,
            approval: extraPush.approval || null,
            actionToken,
            resolveUrl: extraPush.resolveUrl || "",
            defaultUrl: url || "",
          });
          return this.dispatchWebPush(pushPayload);
        }
        return this.dispatchWebPush({
          title: notif.title,
          body: notif.body,
          kind: notif.kind,
          threadId: notif.threadId,
          url: targetUrl,
          ...(extraPush && typeof extraPush === "object" ? extraPush : {}),
        });
      })().catch(() => {});
      if (typeof this.ctx.waitUntil === "function") {
        this.ctx.waitUntil(pushPromise);
      }
    }
    return notif;
  }

  async function triggerBrowserTakeoverAlert({
    sessionId = "",
    runId = "",
    jobId = "",
    threadId = "",
    title = "Take Control Required",
    reason = "login_or_2fa_required",
    summary = "An unattended browser run paused at a login or 2FA challenge.",
    url = "",
  } = {}) {
    const cleanSession = String(sessionId || "").trim().slice(0, 80);
    const cleanRun = String(runId || "").trim().slice(0, 80);
    const deepLink = `/?takeoverSession=${encodeURIComponent(cleanSession)}&runId=${encodeURIComponent(cleanRun)}`;
    const safeSummary = String(summary || "").replace(/password\s*[:=]\s*\S+/gi, "password=[REDACTED]").slice(0, 260);
    const outboxItem = this.addOutboxItem({
      kind: "browser_takeover",
      title: String(title || "Take Control Required").slice(0, 140),
      summary: safeSummary,
      threadId: String(threadId || "").slice(0, 80),
      jobId: String(jobId || "").slice(0, 80),
      sessionId: cleanSession,
      runId: cleanRun,
      url: String(url || "").slice(0, 320),
      contentPreview: `Takeover session parked (${reason}). Open ${deepLink} to sign in with Privacy Mode active.`,
      artifacts: [
        {
          id: cleanSession || cleanRun,
          title: "Privacy Mode Takeover Session",
          type: "browser_takeover",
          kind: "browser_takeover",
          sessionId: cleanSession,
          runId: cleanRun,
          url: String(url || "").slice(0, 500),
          reason: String(reason || "login_or_2fa_required").slice(0, 80),
          deepLink,
        },
      ],
      status: "unread",
      priority: "urgent",
    });
    const notif = this.addNotification({
      kind: "browser_takeover",
      threadId: String(threadId || "").slice(0, 80),
      title: String(title || "Take Control Required").slice(0, 140),
      body: safeSummary,
      url: deepLink,
      extraPush: {
        sessionId: cleanSession,
        runId: cleanRun,
        deepLink,
      },
    });
    this.broadcast({
      type: "browser_takeover_paused",
      sessionId: cleanSession,
      runId: cleanRun,
      jobId: String(jobId || ""),
      threadId: String(threadId || ""),
      reason,
      url: deepLink,
      outboxItem,
    });
    return { ok: true, deepLink, outboxItem, notification: notif };
  }

  function getCookieSigningSecret() {
    const fromEnv = String(this.env.SESSION_SIGNING_SECRET || this.env.WORKSPACE_AUTH_SECRET || "").trim();
    if (fromEnv) return fromEnv;
    let stored = this.getMeta("internalSessionKey", "");
    if (!stored) {
      stored = randomTokenBase64Url(32);
      this.setMeta("internalSessionKey", stored);
    }
    return stored;
  }

  async function issuePushActionToken({ jobId = "", approvalId = "", runId = "", threadId = "", ttlMs = undefined } = {}) {
    return createPushActionToken(
      { jobId, approvalId, runId, threadId },
      this.getCookieSigningSecret(),
      ttlMs
    );
  }

  async function verifyAndConsumePushActionToken(token, { expectedJobId = "", expectedApprovalId = "" } = {}) {
    const ver = await verifyPushActionToken(token, this.getCookieSigningSecret(), {
      expectedJobId,
      expectedApprovalId,
    });
    if (!ver.ok) return ver;
    const nowMs = Date.now();
    this.sql.exec("DELETE FROM consumed_push_tokens WHERE expires_at_ms < ?", nowMs);
    const jti = String(ver.payload.jti || "").trim();
    const existing = this.sql.exec("SELECT jti FROM consumed_push_tokens WHERE jti = ?", jti).toArray();
    if (existing.length) {
      return { ok: false, reason: "already_used" };
    }
    this.sql.exec(
      "INSERT INTO consumed_push_tokens (jti, expires_at_ms) VALUES (?, ?)",
      jti,
      Number(ver.payload.exp || nowMs + 900_000)
    );
    return ver;
  }

  async function getOrCreateVapidKeys() {
    const pubEnv = String(this.env.VAPID_PUBLIC_KEY || "").trim();
    const privEnv = String(this.env.VAPID_PRIVATE_KEY || "").trim();
    const subject = String(this.env.VAPID_SUBJECT || "mailto:study@localhost").trim();
    if (pubEnv && privEnv) return { publicKey: pubEnv, privateKey: privEnv, subject };
    let pub = this.getMeta("vapidPublicKey", "");
    let priv = this.getMeta("vapidPrivateKey", "");
    if (!pub || !priv) {
      const kp = await generateVapidKeyPair();
      pub = kp.publicKey;
      priv = kp.privateKey;
      this.setMeta("vapidPublicKey", pub);
      this.setMeta("vapidPrivateKey", priv);
    }
    return { publicKey: pub, privateKey: priv, subject };
  }

  async function dispatchWebPush(payloadObj) {
    const subs = this.sql.exec("SELECT endpoint, p256dh, auth FROM push_subscriptions LIMIT 25").toArray();
    if (!subs.length) return { sent: 0, removed: 0 };
    const vapid = await this.getOrCreateVapidKeys();
    const fetcher = typeof this.env.__FETCH_PUSH === "function" ? this.env.__FETCH_PUSH : fetch;
    let sent = 0;
    let removed = 0;
    for (const sub of subs) {
      try {
        const authHdr = await buildVapidAuthHeader({
          endpoint: sub.endpoint,
          subject: vapid.subject,
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        });
        const bodyBytes = await encryptWebPushPayload(sub, payloadObj);
        const resp = await fetcher(sub.endpoint, {
          method: "POST",
          headers: {
            "Authorization": authHdr,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": "3600",
          },
          body: bodyBytes,
        });
        if (resp.status === 404 || resp.status === 410) {
          this.sql.exec("DELETE FROM push_subscriptions WHERE endpoint = ?", sub.endpoint);
          removed += 1;
        } else if (resp.ok) {
          sent += 1;
        }
      } catch {}
    }
    return { sent, removed };
  }

  function listRoutines() {
    return this.sql.exec("SELECT * FROM routines ORDER BY updated_at DESC").toArray().map((r) => {
      let allowedConnectors = [];
      let eventSource = {};
      try { allowedConnectors = JSON.parse(r.allowed_connectors_json || "[]"); } catch {}
      try { eventSource = JSON.parse(r.event_source_json || "{}"); } catch {}
      return {
        id: r.id,
        title: r.title,
        enabled: Boolean(r.enabled),
        scheduleKind: r.schedule_kind,
        scheduleValue: r.schedule_value,
        timezoneOffsetMin: Number(r.timezone_offset_min ?? 330),
        goalPrompt: r.goal_prompt,
        topicScope: r.topic_scope,
        targetRole: resolveRoutineTargetRole(r.target_role, { defaultRole: "coordinator" }),
        allowedConnectors: normalizeAllowedConnectors(allowedConnectors),
        eventSource: normalizeRoutineEventSource(eventSource),
        notifyMode: r.notify_mode,
        hasWebhookSecret: Boolean(r.webhook_secret),
        lastRunAt: r.last_run_at,
        nextRunMs: Number(r.next_run_ms || 0),
        lastJobId: r.last_job_id,
        lastStatus: r.last_status,
        updatedAt: r.updated_at,
      };
    });
  }

  function upsertRoutineRecord(input) {
    const nowMs = Date.now();
    const norm = normalizeRoutineRecord(input, nowMs);
    if (!norm.webhookSecret) {
      const existing = this.sql.exec("SELECT webhook_secret FROM routines WHERE id = ?", norm.id).toArray();
      norm.webhookSecret = existing[0]?.webhook_secret || randomTokenBase64Url(16);
    }
    this.sql.exec(
      `INSERT INTO routines (id, title, enabled, schedule_kind, schedule_value, timezone_offset_min, goal_prompt, topic_scope, target_role, allowed_connectors_json, event_source_json, notify_mode, webhook_secret, last_run_at, next_run_ms, last_job_id, last_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, enabled=excluded.enabled, schedule_kind=excluded.schedule_kind, schedule_value=excluded.schedule_value, timezone_offset_min=excluded.timezone_offset_min, goal_prompt=excluded.goal_prompt, topic_scope=excluded.topic_scope, target_role=excluded.target_role, allowed_connectors_json=excluded.allowed_connectors_json, event_source_json=excluded.event_source_json, notify_mode=excluded.notify_mode, webhook_secret=excluded.webhook_secret, next_run_ms=excluded.next_run_ms, updated_at=excluded.updated_at`,
      norm.id,
      norm.title,
      norm.enabled ? 1 : 0,
      norm.scheduleKind,
      norm.scheduleValue,
      norm.timezoneOffsetMin,
      norm.goalPrompt,
      norm.topicScope,
      norm.targetRole,
      JSON.stringify(norm.allowedConnectors),
      JSON.stringify(norm.eventSource || {}),
      norm.notifyMode,
      norm.webhookSecret,
      norm.lastRunAt,
      norm.nextRunMs,
      norm.lastJobId,
      norm.lastStatus,
      norm.updatedAt
    );
    return { ...this.listRoutines().find((r) => r.id === norm.id), webhookSecret: norm.webhookSecret };
  }

  function createRoutineRunEntry(rawRun = {}, nowMs = Date.now()) {
    const norm = normalizeRoutineRunRecord(rawRun, nowMs);
    this.sql.exec(
      `INSERT INTO routine_runs (
        run_id, routine_id, thread_id, target_role, job_id, trigger_source, status,
        started_at, started_at_ms, finished_at, finished_at_ms, duration_ms,
        model_used, summary, output_text, tool_calls_json, findings_hash, delivery_status, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        job_id = CASE WHEN excluded.job_id != '' THEN excluded.job_id ELSE routine_runs.job_id END,
        status = excluded.status`,
      norm.runId,
      norm.routineId,
      norm.threadId,
      norm.targetRole,
      norm.jobId,
      norm.triggerSource,
      norm.status,
      norm.startedAt,
      norm.startedAtMs,
      norm.finishedAt,
      norm.finishedAtMs,
      norm.durationMs,
      norm.modelUsed,
      norm.summary,
      norm.outputText,
      JSON.stringify(norm.toolCalls || []),
      norm.findingsHash,
      norm.deliveryStatus,
      norm.error
    );
    this.sql.exec(
      "DELETE FROM routine_runs WHERE routine_id = ? AND run_id NOT IN (SELECT run_id FROM routine_runs WHERE routine_id = ? ORDER BY started_at_ms DESC LIMIT 120)",
      norm.routineId,
      norm.routineId
    );
    return norm;
  }

  function settleRoutineRunEntry(runId, patch = {}, nowMs = Date.now()) {
    const cleanId = String(runId || "").trim();
    if (!cleanId) return null;
    const rows = this.sql.exec("SELECT * FROM routine_runs WHERE run_id = ?", cleanId).toArray();
    if (!rows.length) return null;
    const existing = rows[0];
    const finishedAtMs = Number(patch.finishedAtMs || nowMs) || nowMs;
    const startedAtMs = Number(existing.started_at_ms || finishedAtMs);
    const durationMs = Math.max(0, finishedAtMs - startedAtMs);
    const outputText = String(patch.outputText ?? existing.output_text ?? "").slice(0, 60_000);
    const summary = String(patch.summary ?? existing.summary ?? outputText.slice(0, 240))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 280);
    const status = ["completed", "failed", "abstained", "waiting_approval", "running"].includes(String(patch.status || ""))
      ? String(patch.status)
      : "completed";
    const toolCallsJson = Array.isArray(patch.toolCalls)
      ? JSON.stringify(patch.toolCalls.slice(0, 32))
      : String(patch.toolCallsJson ?? existing.tool_calls_json ?? "[]");
    this.sql.exec(
      `UPDATE routine_runs SET
        status = ?, finished_at = ?, finished_at_ms = ?, duration_ms = ?,
        model_used = ?, summary = ?, output_text = ?, tool_calls_json = ?,
        findings_hash = ?, delivery_status = ?, error = ?
       WHERE run_id = ?`,
      status,
      new Date(finishedAtMs).toISOString(),
      finishedAtMs,
      durationMs,
      String(patch.modelUsed ?? existing.model_used ?? "").slice(0, 80),
      summary,
      outputText,
      toolCallsJson,
      String(patch.findingsHash ?? existing.findings_hash ?? "").slice(0, 80),
      String(patch.deliveryStatus ?? existing.delivery_status ?? "delivered").slice(0, 32),
      String(patch.error ?? existing.error ?? "").slice(0, 400),
      cleanId
    );
    const updated = this.sql.exec("SELECT * FROM routine_runs WHERE run_id = ?", cleanId).toArray();
    return updated.length ? normalizeRoutineRunRecord(updated[0], nowMs) : null;
  }

  function listRoutineRuns(routineId = "", limit = 40) {
    const cleanId = String(routineId || "").trim();
    const capped = Math.max(1, Math.min(100, Number(limit) || 40));
    const rows = cleanId
      ? this.sql.exec("SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at_ms DESC LIMIT ?", cleanId, capped).toArray()
      : this.sql.exec("SELECT * FROM routine_runs ORDER BY started_at_ms DESC LIMIT ?", capped).toArray();
    return rows.map((r) => normalizeRoutineRunRecord(r));
  }

  function getRoutineRunEntry(routineId = "", runId = "") {
    const cleanRun = String(runId || "").trim();
    if (!cleanRun) return null;
    const rows = routineId
      ? this.sql.exec("SELECT * FROM routine_runs WHERE routine_id = ? AND run_id = ?", String(routineId).trim(), cleanRun).toArray()
      : this.sql.exec("SELECT * FROM routine_runs WHERE run_id = ?", cleanRun).toArray();
    return rows.length ? normalizeRoutineRunRecord(rows[0]) : null;
  }

  async function sha256Hex(value = "") {
    const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(value || "")));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  return {
    broadcast,
    addNotification,
    triggerBrowserTakeoverAlert,
    getCookieSigningSecret,
    issuePushActionToken,
    verifyAndConsumePushActionToken,
    getOrCreateVapidKeys,
    dispatchWebPush,
    listRoutines,
    upsertRoutineRecord,
    createRoutineRunEntry,
    settleRoutineRunEntry,
    listRoutineRuns,
    getRoutineRunEntry,
    sha256Hex,
  };
}
