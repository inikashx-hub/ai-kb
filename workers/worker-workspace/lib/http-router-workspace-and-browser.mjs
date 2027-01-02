import {
  randomTokenBase64Url,
} from "../../../web/lib/duet-core.mjs";
import {
  executeMorningBriefSync,
  executeWorkspaceProxyAction,
  extractTransientWorkspaceTokens,
} from "../../../web/lib/workspace-core.mjs";
import {
  validatePublicWebUrl,
} from "../../../web/lib/web-runner-core.mjs";
import {
  sanitizeAccessToken,
} from "../../../web/lib/workspace-vault-core.mjs";
import {
  listConnectItems,
  parseOnePasswordConnectConfig,
} from "../../../web/lib/credential-vault-core.mjs";
import { scrubSecretsFromText } from "../../../web/lib/security-core.mjs";
import { executeEdgeWebSearch, formatEdgeWebSearchText } from "./web-search.mjs";

export function createWorkspaceAndBrowserRouteHandler({
  fetchWorkerPublicHtml,
  jsonRes,
  callB2Vault,
}) {
  return async function handleWorkspaceAndBrowserRoutes(request, url, pathname) {
    if (pathname === "/api/edge/workspace/schedule-digest" && (request.method === "GET" || request.method === "POST")) {
      if (request.method === "GET") {
        const raw = this.getMeta("scheduleDigestJson", "");
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            return jsonRes({ ok: true, digest: parsed, updatedAt: parsed?.updatedAt || "" });
          } catch {}
        }
        const vaultResp = await callB2Vault(this.env, this.getTenantB2Key("workspace/schedule_digest.json"), { method: "GET" }).catch(() => null);
        if (vaultResp?.ok) {
          const parsed = await vaultResp.json().catch(() => null);
          return jsonRes({ ok: true, digest: parsed, updatedAt: parsed?.updatedAt || "" });
        }
        return jsonRes({ ok: true, digest: null });
      }
      const raw = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();
      const saved = await this.saveScheduleDigestPayload(raw, nowIso);
      return jsonRes({ ok: true, updatedAt: saved.updatedAt });
    }

    if (pathname === "/api/edge/domain-packs" && request.method === "GET") {
      return jsonRes({ ok: true, ...this.getDomainPacksState() });
    }

    if (pathname === "/api/edge/domain-packs/active" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.setActiveDomainPackId(String(body.packId || body.id || ""));
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname === "/api/edge/domain-packs/import" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const rawText = typeof body.rawText === "string"
        ? body.rawText
        : (typeof body.text === "string"
          ? body.text
          : (typeof body.content === "string" ? body.content : JSON.stringify(body.pack || body)));
      const out = this.importDomainPack(rawText, { activate: body.activate === true });
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname.startsWith("/api/edge/domain-packs/") && request.method === "PUT") {
      const targetId = decodeURIComponent(pathname.slice("/api/edge/domain-packs/".length)).trim();
      const body = await request.json().catch(() => ({}));
      const out = this.upsertDomainPack(body, targetId);
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname.startsWith("/api/edge/domain-packs/") && request.method === "DELETE") {
      const targetId = decodeURIComponent(pathname.slice("/api/edge/domain-packs/".length)).trim();
      const out = this.deleteOrResetDomainPack(targetId);
      return jsonRes(out, out.ok ? 200 : (out.status || 404));
    }

    if (pathname === "/api/edge/workspace/tokens/status" && request.method === "GET") {
      const reqPackId = request.headers.get("x-domain-pack-id") || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const statuses = await this.getWorkspaceVaultStatusesAsync({
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
      });
      return jsonRes({
        ok: true,
        runtime: "worker",
        packId: activePack.id,
        statuses,
        connectedCount: statuses.filter((s) => s.connected).length,
        totalSlots: statuses.length,
      });
    }

    if (pathname === "/api/edge/workspace/tokens" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.packId || body?.domainPackId || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const headerTokens = extractTransientWorkspaceTokens(request);
      const entries = [];
      if (Array.isArray(body?.slots)) {
        for (const item of body.slots) {
          if (item && typeof item === "object") entries.push(item);
        }
      } else if (body?.slot) {
        entries.push({
          slot: body.slot,
          accessToken: body.accessToken || body.token || headerTokens[String(body.slot).trim().toLowerCase()] || "",
          refreshToken: body.refreshToken || "",
          expiresAtMs: body.expiresAtMs,
          expiresInSec: body.expiresInSec,
          scopes: body.scopes,
          email: body.email,
          displayName: body.displayName,
          source: body.source || "",
          authMode: body.authMode || "",
        });
      }
      for (const [hdrSlot, hdrTok] of Object.entries(headerTokens)) {
        if (!entries.some((e) => String(e.slot || "").trim().toLowerCase() === hdrSlot && sanitizeAccessToken(e.accessToken || e.token))) {
          entries.push({ slot: hdrSlot, accessToken: hdrTok });
        }
      }
      if (!entries.length) {
        return jsonRes({ error: "No valid Google Workspace access tokens provided." }, 400);
      }
      const out = await this.upsertWorkspaceVaultTokensAsync(entries, {
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
      });
      if (!out.ok) {
        return jsonRes({ error: "No matching Workspace slot tokens were stored." }, 400);
      }
      if (body?.triggerDigestRefresh === true) {
        const bgRefresh = this.refreshScheduleDigestFromVaultAsync({ force: true, packId: activePack.id }).catch(() => null);
        if (typeof this.ctx.waitUntil === "function") this.ctx.waitUntil(bgRefresh);
      }
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/workspace/oauth/status" && request.method === "GET") {
      const hasOfflineCreds = Boolean(String(this.env?.GOOGLE_CLIENT_ID || "").trim() && String(this.env?.GOOGLE_CLIENT_SECRET || "").trim());
      return jsonRes({
        ok: true,
        runtime: "worker",
        googleOfflineConfigured: hasOfflineCreds,
        firebaseFallbackAvailable: true,
      });
    }

    const wsTokDelMatch = pathname.match(/^\/api\/edge\/workspace\/tokens\/([a-zA-Z0-9_-]{1,24})$/);
    if (wsTokDelMatch && request.method === "DELETE") {
      const slot = decodeURIComponent(wsTokDelMatch[1]);
      const reqPackId = request.headers.get("x-domain-pack-id") || url.searchParams.get("packId") || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const out = await this.deleteVaultedSlotTokenAsync({ packId: activePack.id, slot });
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/workspace/sync-digest" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.packId || body?.domainPackId || "";
      const out = await this.refreshScheduleDigestFromVaultAsync({
        force: body?.force !== false,
        packId: reqPackId,
      });
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/credentials" && request.method === "GET") {
      const targetUrl = String(url.searchParams.get("url") || "").trim();
      const entries = await this.listCredentialEntriesAsync({ targetUrl });
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      return jsonRes({
        ok: true,
        runtime: "worker",
        entries,
        onepassword: {
          configured: connectCfg.connectConfigured,
          mode: connectCfg.connectConfigured ? "connect" : "unconfigured",
          serviceAccountConfigured: false,
          connectConfigured: connectCfg.connectConfigured,
          connectHost: connectCfg.connectHost || "",
        },
      });
    }

    if (pathname === "/api/edge/credentials" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.upsertCredentialEntryAsync(body);
      if (!out.ok) return jsonRes({ error: out.error }, 400);
      return jsonRes({ ok: true, entry: out.entry, entries: out.entries }, body.id ? 200 : 201);
    }

    const credDelMatch = pathname.match(/^\/api\/edge\/credentials\/([a-zA-Z0-9_-]{4,64})$/);
    if (credDelMatch && request.method === "DELETE") {
      const out = await this.deleteCredentialEntryAsync(decodeURIComponent(credDelMatch[1]));
      return jsonRes({ ok: true, removed: out.removed, entries: out.entries });
    }

    if (pathname === "/api/edge/credentials/onepassword/status" && request.method === "GET") {
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      return jsonRes({
        ok: true,
        runtime: "worker",
        configured: connectCfg.connectConfigured,
        mode: connectCfg.connectConfigured ? "connect" : "unconfigured",
        serviceAccountConfigured: false,
        connectConfigured: connectCfg.connectConfigured,
        connectHost: connectCfg.connectHost || "",
      });
    }

    if (pathname === "/api/edge/credentials/onepassword/items" && request.method === "GET") {
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      if (!connectCfg.connectConfigured) {
        return jsonRes({
          ok: false,
          configured: false,
          items: [],
          error: "1Password Connect not configured on Worker (set OP_CONNECT_HOST & OP_CONNECT_TOKEN).",
        }, 503);
      }
      try {
        const vaultId = String(url.searchParams.get("vaultId") || "").trim();
        const items = await listConnectItems({
          host: connectCfg.connectHost,
          token: connectCfg.connectToken,
          vaultId,
        });
        return jsonRes({ ok: true, configured: true, mode: "connect", items });
      } catch (err) {
        return jsonRes({ ok: false, error: String(err?.message || "1Password Connect lookup failed.") }, 502);
      }
    }

    if ((pathname === "/api/edge/credentials/approval-challenge" || pathname === "/api/edge/approvals/challenge") && request.method === "POST") {
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      const chBody = await request.json().catch(() => ({}));
      const kind = pathname.endsWith("/approvals/challenge") ? "approval_action" : "credential_inject";
      const meta = {
        kind,
        jobId: String(chBody?.jobId || "").trim().slice(0, 64),
        approvalId: String(chBody?.approvalId || "").trim().slice(0, 80),
        toolName: String(chBody?.toolName || "").trim().slice(0, 120),
        argDigestSha256: String(chBody?.argDigestSha256 || "").trim().slice(0, 128),
        hardBlockCategory: String(chBody?.hardBlockCategory || "").trim().slice(0, 48),
        tainted: Boolean(chBody?.tainted),
      };
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec(
        "INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, ?, ?, ?)",
        challenge,
        kind,
        nowMs + 180_000,
        JSON.stringify(meta)
      );
      const creds = this.sql.exec("SELECT credential_id, transports_json, require_user_verification FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        passkeyRequired: creds.length > 0,
        challenge,
        rpId: url.hostname,
        userVerification: creds.some((c) => Boolean(c.require_user_verification)) ? "required" : "preferred",
        argDigestSha256: meta.argDigestSha256,
        allowCredentials: creds.map((c) => {
          let transports = [];
          try {
            transports = JSON.parse(c.transports_json || "[]");
          } catch (err) {
            console.warn("[worker-http] approval challenge transports parse:", err?.message || err);
          }
          return { id: c.credential_id, type: "public-key", transports };
        }),
      });
    }

    if (pathname === "/api/edge/workspace/proxy" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body.domainPackId || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const tokenHandles = await this.resolveMergedWorkspaceTokens(request, activePack);
      const tokensMap = this.resolveEnclaveWorkspaceTokens(tokenHandles);
      try {
        const out = await executeWorkspaceProxyAction({
          action: body.action || "",
          slot: body.slot || "",
          subject: body.subject || "",
          topicScope: body.topicScope || "",
          args: body.args && typeof body.args === "object" ? body.args : body,
          tokensMap,
          slotDefs: activePack?.workspaceSlots || null,
          pack: activePack || null,
          confirmed: body.confirmed === true,
        });
        return jsonRes(out);
      } catch (err) {
        if ((err?.status === 401 || /invalid credentials|expired|401/i.test(String(err?.message || ""))) && err?.slot) {
          await this.markVaultedSlotExpiredAsync({
            packId: activePack?.id || "",
            slot: err.slot,
            reason: String(err?.message || "Google Workspace access token expired (401)"),
          }).catch(() => {});
        }
        return jsonRes({ error: String(err?.message || "Workspace proxy failed"), slot: err?.slot || "", authExpired: err?.status === 401 }, err?.status || 400);
      }
    }

    if (pathname === "/api/edge/workspace/morning-brief" && (request.method === "GET" || request.method === "POST")) {
      const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.domainPackId || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const focusSlot = String(url.searchParams.get("slot") || body?.focusSlot || "all");
      const forceRefresh =
        url.searchParams.get("refresh") === "1" ||
        url.searchParams.get("refresh") === "true" ||
        url.searchParams.get("force") === "1" ||
        url.searchParams.get("force") === "true" ||
        body?.refresh === true ||
        body?.force === true ||
        body?.syncDigest === true;
      const transientTokens = extractTransientWorkspaceTokens(request);
      const hasTransientOverride = Object.keys(transientTokens || {}).length > 0;
      if (!forceRefresh && !hasTransientOverride) {
        const cached = this.getPrewarmedMorningBrief(focusSlot, { packId: activePack?.id || "" });
        if (cached?.brief) {
          this.recordPrewarmCacheHit(["morning_brief:digest"], "worker_morning_brief_route");
          return jsonRes({
            ok: true,
            runtime: "worker",
            brief: cached.brief,
            prewarmed: true,
            warmedAt: cached.warmedAtMs ? new Date(cached.warmedAtMs).toISOString() : undefined,
            ageMs: cached.ageMs,
            workspaceVault: this.getWorkspaceVaultStatusesSync({ packId: activePack?.id }),
          });
        }
      }
      const tokenHandles = await this.resolveMergedWorkspaceTokens(request, activePack);
      const tokensMap = this.resolveEnclaveWorkspaceTokens(tokenHandles);
      let weakTopics = [];
      let recentMistakes = [];
      try {
        const rOut = await this.executeWorkerKbTool("get_weak_radar_and_clusters", {}, {});
        weakTopics = rOut?.toolResult?.recurringWeakTopics || [];
        recentMistakes = rOut?.toolResult?.recentMistakes || [];
      } catch {}
      const vaultStatuses = this.getWorkspaceVaultStatusesSync({ packId: activePack?.id, slotDefs: activePack?.workspaceSlots });
      const vaultProfileMap = Object.fromEntries(
        vaultStatuses.map((s) => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }])
      );
      const brief = await executeMorningBriefSync({
        tokensMap,
        focusSlot,
        weakTopics,
        recentMistakes,
        connectedSlotProfiles: { ...vaultProfileMap, ...(body?.connectedSlotProfiles || {}) },
        slotDefs: activePack?.workspaceSlots || null,
        pack: activePack || null,
      });
      if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0) {
        for (const expSlot of brief.authExpiredSlots) {
          await this.markVaultedSlotExpiredAsync({
            packId: activePack?.id || "",
            slot: expSlot,
            reason: brief?.slotSummaries?.[expSlot]?.error || "Google Workspace access token expired (401)",
          }).catch(() => {});
        }
      } else if (!hasTransientOverride) {
        this.savePrewarmedMorningBrief({
          brief,
          focusSlot,
          packId: activePack?.id || "",
          source: "worker_live_route",
        });
        this.recordPrewarmCacheHit([], "worker_morning_brief_miss");
      }
      return jsonRes({
        ok: true,
        runtime: "worker",
        brief,
        prewarmed: false,
        workspaceVault: this.getWorkspaceVaultStatusesSync({ packId: activePack?.id }),
      });
    }

    if (pathname === "/api/edge/web/search" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const hdrTavily = String(request.headers.get("x-tavily-api-key") || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
      const hdrExa = String(request.headers.get("x-exa-api-key") || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
      const knownSecrets = this.collectKnownWorkerSecrets([hdrTavily, hdrExa]);
      const searchRes = await executeEdgeWebSearch(this.env, body && typeof body === "object" ? body : {}, {
        tavilyApiKeyOverride: hdrTavily,
        exaApiKeyOverride: hdrExa,
        signal: request.signal || null,
      });
      if (!searchRes.ok) {
        const status = searchRes.code === "INVALID_QUERY" ? 400 : searchRes.code === "MISSING_SEARCH_KEYS" ? 503 : 502;
        return jsonRes(
          {
            ok: false,
            runtime: "worker",
            code: searchRes.code || "SEARCH_PROVIDER_ERROR",
            error: scrubSecretsFromText(searchRes.error || "Web search failed.", knownSecrets),
            warnings: Array.isArray(searchRes.warnings)
              ? searchRes.warnings.map((w) => scrubSecretsFromText(String(w || ""), knownSecrets))
              : [],
            hits: [],
          },
          status
        );
      }
      const rawFormatted = scrubSecretsFromText(formatEdgeWebSearchText(searchRes), knownSecrets);
      const scan = await this.sanitizeWorkerInboundText(rawFormatted, {
        sourceKind: "web",
        sourceName: `search:${searchRes.backend || "web"}`,
        maxChars: 12000,
        signal: request.signal || null,
      });
      const scrubbedHits = (Array.isArray(searchRes.hits) ? searchRes.hits : []).map((h) => ({
        ...h,
        title: scrubSecretsFromText(String(h?.title || ""), knownSecrets),
        snippet: scrubSecretsFromText(String(h?.snippet || ""), knownSecrets),
      }));
      return jsonRes({
        ok: true,
        runtime: "worker",
        backend: searchRes.backend,
        answerSummary: scrubSecretsFromText(searchRes.answerSummary || "", knownSecrets),
        hits: scrubbedHits,
        warnings: Array.isArray(searchRes.warnings)
          ? searchRes.warnings.map((w) => scrubSecretsFromText(String(w || ""), knownSecrets))
          : [],
        textMarkdown: scrubSecretsFromText(scan.wrappedText || rawFormatted, knownSecrets),
        sanitizedText: scrubSecretsFromText(scan.text || rawFormatted, knownSecrets),
        securityFlagged: Boolean(scan.flagged || scan.blockedByAudit),
        ...((scan.flagged || scan.blockedByAudit)
          ? { securityNotice: scan.auditReason || (Array.isArray(scan.reasons) ? scan.reasons.join("; ") : "Quarantined untrusted search content") }
          : {}),
      });
    }

    if ((pathname === "/api/edge/web/extract" || pathname === "/api/browser/run") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const extractPayload = {
          url: String(body?.url || ""),
          selector: String(body?.selector || ""),
          sessionId: String(body?.sessionId || ""),
          keepSession: Boolean(body?.keepSession),
          navigate: body?.navigate,
          maxChars: Number(body?.maxChars) || 12000,
          allowHttpFallback: Boolean(body?.allowHttpFallback),
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserExtract(extractPayload).catch(() => null);
        }
        if ((!out || !out.ok) && this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/run", extractPayload).catch(() => null);
        }
        if (!out || !out.ok) {
          out = await fetchWorkerPublicHtml(String(body?.url || ""), {
            maxChars: Number(body?.maxChars) || 12000,
            allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
          });
        }
        const scan = await this.sanitizeWorkerInboundText(out.textMarkdown || "", {
          sourceKind: "web",
          sourceName: out.url,
          maxChars: Number(body?.maxChars) || 12000,
        });
        return jsonRes({
          ...out,
          textMarkdown: scan.wrappedText || out.textMarkdown,
          sanitizedText: scan.text || out.textMarkdown,
          securityFlagged: scan.flagged,
          ...(scan.flagged ? { securityNotice: scan.auditReason || scan.reasons.join("; ") } : {}),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge web extraction failed") }, err?.status || 500);
      }
    }

    if ((pathname === "/api/edge/web/step" || pathname === "/api/browser/step") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const stepPayload = {
          url: String(body?.url || ""),
          action: String(body?.action || "click"),
          selector: String(body?.selector || ""),
          somId: Number(body?.somId || 0),
          backendNodeId: Number(body?.backendNodeId || 0),
          x: body?.x ?? null,
          y: body?.y ?? null,
          key: String(body?.key || ""),
          deltaX: Number(body?.deltaX || 0),
          deltaY: Number(body?.deltaY || 0),
          sessionId: String(body?.sessionId || ""),
          navigate: body?.navigate,
          value: body?.value ?? body?.text ?? "",
          approved: body?.approved === true,
          submitConfirm: body?.submitConfirm === true,
          maxChars: Number(body?.maxChars) || 10000,
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserStep(stepPayload);
        } else if (this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/step", stepPayload);
        } else {
          return jsonRes(
            {
              ok: false,
              runner: "http-fallback",
              error: "Interactive browser steps require a connected Remote Sandbox Runner (SANDBOX / SANDBOX_URL) or Companion Node.",
            },
            422
          );
        }
        if (!out || !out.ok) {
          return jsonRes(out || { ok: false, error: "Interactive browser step failed" }, 422);
        }
        const scan = await this.sanitizeWorkerInboundText(out.textMarkdown || "", {
          sourceKind: "web",
          sourceName: out.url || stepPayload.url,
          maxChars: Number(body?.maxChars) || 10000,
        });
        return jsonRes({
          ...out,
          textMarkdown: scan.wrappedText || out.textMarkdown,
          sanitizedText: scan.text || out.textMarkdown,
          securityFlagged: scan.flagged,
          ...(scan.flagged ? { securityNotice: scan.auditReason || scan.reasons.join("; ") } : {}),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge interactive step failed") }, err?.status || 500);
      }
    }

    if ((pathname === "/api/edge/web/preview" || pathname === "/api/browser/preview") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const previewPayload = {
          url: String(body?.url || ""),
          selector: String(body?.selector || ""),
          sessionId: String(body?.sessionId || ""),
          maxChars: Number(body?.maxChars) || 4000,
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserExtract(previewPayload).catch(() => null);
        }
        if ((!out || !out.ok) && this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/preview", previewPayload).catch(() => null);
        }
        if (!out || !out.ok) {
          out = await fetchWorkerPublicHtml(String(body?.url || ""), {
            maxChars: Number(body?.maxChars) || 4000,
            allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
          });
        }
        return jsonRes({
          ok: Boolean(out?.ok),
          runner: out?.runner || "http-fallback",
          url: out?.url || String(body?.url || ""),
          title: out?.title || "",
          ...(out?.sessionId ? { sessionId: out.sessionId } : {}),
          screenshotDataUrl: out?.screenshotDataUrl || "",
          interactiveElements: Array.isArray(out?.interactiveElements) ? out.interactiveElements : [],
          ...(out?.screenshotDataUrl ? {} : { previewUnavailableReason: "Live visual rendering requires Remote Chromium Runner, Companion Node, or Express Chromium; extracted interactive DOM targets instead." }),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge web preview failed") }, err?.status || 500);
      }
    }

    if (pathname === "/api/browser/takeover" && request.method === "GET") {
      return jsonRes({ ok: true, sessions: this.listTakeoverSessions() });
    }

    if (pathname === "/api/browser/takeover/open" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.url) {
        const urlCheck = validatePublicWebUrl(String(body.url), {
          allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
        });
        if (!urlCheck.ok) return jsonRes({ error: urlCheck.error || "Invalid URL" }, 400);
      }
      const session = this.openOrParkTakeoverSession({
        ...(body && typeof body === "object" ? body : {}),
        controller: "human",
      });
      return jsonRes({ ok: true, session }, 201);
    }

    const takeoverGetMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})$/);
    if (takeoverGetMatch && request.method === "GET") {
      const session = this.getTakeoverSession(takeoverGetMatch[1]);
      if (!session) return jsonRes({ error: "Takeover session not found" }, 404);
      return jsonRes({ ok: true, session });
    }
    if (takeoverGetMatch && request.method === "DELETE") {
      const res = this.closeTakeoverSession(takeoverGetMatch[1]);
      return jsonRes(res, res.ok ? 200 : 404);
    }

    const takeoverActMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})\/action$/);
    if (takeoverActMatch && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const res = await this.performTakeoverHumanAction(takeoverActMatch[1], body || {});
      return jsonRes(res, res.ok ? 200 : 404);
    }

    const takeoverHandbackMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})\/handback$/);
    if (takeoverHandbackMatch && request.method === "POST") {
      const out = this.handBackTakeoverSession(takeoverHandbackMatch[1]);
      if (!out.ok) return jsonRes(out, 404);
      let resumedJob = null;
      if (out.session?.jobId) {
        const hbPack = this.getActiveDomainPack("");
        const resJob = await this.resumeWorkerJobById(out.session.jobId, {
          workspaceTokens: await this.resolveMergedWorkspaceTokens(request, hbPack),
        }).catch(() => null);
        if (resJob?.ok) resumedJob = resJob.job;
      }
      return jsonRes({ ok: true, session: out.session, ...(resumedJob ? { resumedJob } : {}) });
    }

    return null;
  };
}
