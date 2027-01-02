import {
  extractTrackTags,
  parseMemoryNotes,
  parseWaitTag,
} from "./content-parsers.mjs";
import {
  FINAL_FILTER_LEVEL,
  FINAL_FILTER_MODEL,
  ballCarving,
  buildDualOrderFilterPayloads,
  buildMuveraProjectionTables,
  centerQueryVecs,
  decomposeQueryClauses,
  decomposeQueryClausesDetailed,
  detectCrossSourceContradictions,
  fuseDualOrderFilterVerdicts,
  hydrateFdeRouterBinarySlab,
  selectCandidatesForFinalFilter,
  shouldRunDualOrderFilter,
} from "../../../web/lib/search-core.mjs";
import {
  KB_TOOL_NAMES,
  buildToolInstructionsSection,
  getKbToolDeclarations,
  recordMemoryNotesWithProvenance,
} from "../../../web/lib/project-core.mjs";
import {
  executeKbToolCore,
  extractRelPathFromUrl,
  extractWeakRadarFromHotCore,
} from "../../../web/lib/kb-tools-core.mjs";
import {
  resolveRoutineTargetRole,
  shouldDeliverRoutineResult,
  filterToolDeclarationsByScope,
  normalizeAllowedConnectors,
  resolveQuotaAdaptiveThinking,
} from "../../../web/lib/duet-core.mjs";
import {
  getWorkspaceToolDeclarations,
} from "../../../web/lib/workspace-core.mjs";
import {
  getWebRunnerToolDeclarations,
} from "../../../web/lib/web-runner-core.mjs";
import {
  getSandboxToolDeclarations,
} from "../../../web/lib/sandbox-core.mjs";
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  clampMaxRunSteps,
  clampSliceRounds,
  normalizeSandboxMode,
} from "../../../web/lib/run-state-core.mjs";
import {
  DEFAULT_COMPACTION_MODEL,
  COMPACTION_FALLBACK_MODEL,
  assembleTokenBudgetedMessages,
  hydrateCheckpointLoopContents,
} from "../../../web/lib/agent-loop-core.mjs";
import {
  sanitizeCheckpointTokens,
} from "../../../web/lib/agent-runtime-core.mjs";
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  findNextCascadeIndex,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  normalizeContextPilotIndex,
} from "../../../web/lib/contextpilot-core.mjs";
import {
  normalizeRunIfcState,
} from "../../../web/lib/fides-ifc-core.mjs";
import {
  deriveInitialProgentPolicy,
  normalizeProgentPolicy,
} from "../../../web/lib/progent-policy-core.mjs";
import {
  createInitialRacState,
} from "../../../web/lib/rac-lineage-core.mjs";
import {
  executeWithAsyncTaskPolling,
} from "../../../web/lib/mcp-protocol-core.mjs";
import {
  getStudyRuntimeFeatureDefaults,
} from "../../../web/lib/domain-packs-core.mjs";
import {
  createDecisionHash,
  evaluateProactiveIntervention,
} from "../../../web/lib/proactivity-core.mjs";
import {
  extractGraphUpdatesFromChatTurn,
  extractGraphUpdatesFromTrackerState,
} from "../../../web/lib/knowledge-graph-core.mjs";
import {
  normalizeCapabilityVarMap,
} from "../../../web/lib/capability-isolation-core.mjs";
import { logSwallowed } from './error-log.mjs';
import { executeEdgeWebSearch, formatEdgeWebSearchText } from './web-search.mjs';
import { scrubSecretsFromText } from '../../../web/lib/security-core.mjs';

export function createWorkerJobExecution({
  DEFAULT_PAGES_ORIGIN,
  MAX_JOB_TEXT_CHARS,
  makeUid,
  collectGeminiKeys,
  buildModelAttemptList,
  buildGeminiUrl,
  jsonRes,
  callB2Vault,
  buildTutorSystemInstruction,
  streamGeminiJob,
}) {
  return {
    trackWorkerAsyncTask(record, controller = null, connectorRow = null) {
      if (!record || !record.taskId) return;
      this.activeMcpTasks.set(record.taskId, record);
      if (controller && !this.mcpTaskControllers.has(record.taskId)) {
        this.mcpTaskControllers.set(record.taskId, { controller, connectorRow });
      }
      if (record.status === "completed" || record.status === "failed" || record.status === "cancelled") {
        this.mcpTaskControllers.delete(record.taskId);
      }
      if (this.activeMcpTasks.size > 32) {
        const firstKey = this.activeMcpTasks.keys().next().value;
        if (firstKey) this.activeMcpTasks.delete(firstKey);
      }
    },

    async executeWorkerMcpTool(connectorRow, rawToolName, args = {}, execOpts = {}) {
      if (connectorRow.transport === "builtin") {
        const nowIso = new Date().toISOString();
        if (rawToolName === "search_workspace_threads") {
          const q = String(args?.query || "").trim();
          const subject = String(args?.subject || "").trim();
          const folder = String(args?.folder || "").trim();
          const archivedFilter = args?.includeArchived === false ? "active" : "all";
          const mem = this.getMeta("projectMemory", "");
          const searchOut = await this.searchStudyChatsWithPipeline({
            query: q,
            subject,
            folder,
            archivedFilter,
            topK: 10,
            rerank: false,
            signal: execOpts?.signal || null,
          });
          const hits = (searchOut.hits || []).map((h) => {
            const tagsStr = h.tags?.length ? ` · tags: ${h.tags.join(", ")}` : "";
            const statusTag = h.archived ? " [Archived]" : h.pinned ? " [Pinned]" : "";
            return `[Chat: ${h.title}${statusTag} | ${h.subject} / ${h.folder}${tagsStr} | via ${h.retrievalLayer}]\n${h.matchedSnippet || ""}`;
          });
          const qLow = q.toLowerCase();
          if (mem && (!qLow || mem.toLowerCase().includes(qLow))) {
            hits.unshift(`[Shared Memory]\n${mem.slice(0, 1200)}`);
          }
          return { content: [{ type: "text", text: hits.join("\n\n") || "No matching workspace entries found." }] };
        }
        if (rawToolName === "read_vault_tracks") {
          const limit = Math.max(1, Math.min(25, Number(args?.limit) || 12));
          const resp = await callB2Vault(this.env, this.getTenantB2Key("workspace/tracks.json"), { method: "GET" });
          let tracks = [];
          if (resp?.ok) {
            const parsed = await resp.json().catch(() => null);
            if (Array.isArray(parsed?.tracks)) tracks = parsed.tracks;
          }
          return { content: [{ type: "text", text: tracks.slice(0, limit).map((t) => `${t.recordedAt?.slice(0, 10) || ""} ${t.tag}`).join("\n") || "No synced [TRACK] logs found in Vault." }] };
        }
        if (rawToolName === "save_vault_study_note") {
          const title = String(args?.title || "Study Note").trim().slice(0, 120);
          const subject = String(args?.subject || "General").trim().slice(0, 48);
          const content = String(args?.content || "").trim().slice(0, 8000);
          if (!content) return { isError: true, content: [{ type: "text", text: "Note content is required." }] };
          let notes = [];
          try { notes = JSON.parse(this.getMeta("customNotes", "[]")); } catch (_err) { logSwallowed('job-execution:L175', _err); }
          if (!Array.isArray(notes)) notes = [];
          const note = { id: makeUid("note"), title, subject, content, updatedAt: nowIso };
          notes.unshift(note);
          notes = notes.slice(0, 40);
          this.setMeta("customNotes", JSON.stringify(notes), nowIso);
          await callB2Vault(this.env, this.getTenantB2Key("workspace/notes.json"), {
            method: "PUT",
            body: JSON.stringify({ updatedAt: nowIso, notes }),
            contentType: "application/json; charset=utf-8",
          }).catch(() => {});
          this.bumpRevision(nowIso);
          return { content: [{ type: "text", text: `Saved note "${title}" (${subject}) to Edge Vault.` }] };
        }
        if (rawToolName === "schedule_duet_checkin") {
          const message = String(args?.message || "").trim().slice(0, 240);
          if (!message) return { isError: true, content: [{ type: "text", text: "Reminder message is required." }] };
          const delayMinutes = Math.max(1, Math.min(43200, Number.parseInt(args?.delayMinutes ?? 60, 10) || 60));
          const threadId = String(args?.threadId || "thread-coordinator").trim().slice(0, 80);
          const id = makeUid("rem");
          const fireAtMs = Date.now() + delayMinutes * 60_000;
          this.sql.exec(
            "INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
            id,
            threadId,
            message,
            fireAtMs,
            nowIso
          );
          await this.scheduleNextAlarm();
          return { content: [{ type: "text", text: `Scheduled proactive Duet check-in "${message}" in ${delayMinutes} min (id: ${id}).` }] };
        }
        if (rawToolName === "upsert_study_routine") {
          const title = String(args?.title || "").trim().slice(0, 120);
          const goalPrompt = String(args?.goalPrompt || "").trim().slice(0, 4000);
          if (!title || !goalPrompt) {
            return { isError: true, content: [{ type: "text", text: "Both title and goalPrompt are required." }] };
          }
          const saved = this.upsertRoutineRecord({
            title,
            scheduleKind: String(args?.scheduleKind || "daily"),
            scheduleValue: String(args?.scheduleValue || "08:00"),
            goalPrompt,
            topicScope: String(args?.topicScope || "SBI PO 2027"),
            enabled: true,
          });
          await this.scheduleNextAlarm();
          return { content: [{ type: "text", text: `Saved autonomous routine "${saved.title}" (${saved.scheduleKind} ${saved.scheduleValue}).` }] };
        }
        if (rawToolName === "schedule_duet_followup") {
          const prompt = String(args?.prompt || "").trim().slice(0, 2000);
          if (!prompt) {
            return { isError: true, content: [{ type: "text", text: "Followup prompt is required." }] };
          }
          const delayMinutes = Math.max(1, Math.min(10080, Number.parseInt(args?.delayMinutes ?? 60, 10) || 60));
          const reason = String(args?.reason || "Scheduled proactive agent check-in").trim().slice(0, 200);
          const threadId = String(args?.threadId || "thread-coordinator").trim().slice(0, 80);
          const targetRole = String(args?.targetRole || "coordinator").trim().slice(0, 24);
          const fu = this.addFollowup({
            threadId,
            targetRole,
            delayMinutes,
            prompt,
            reason,
          });
          return {
            content: [{ type: "text", text: `Scheduled autonomous agent follow-up "${reason}" in ${delayMinutes} min (id: ${fu?.id || "ok"}).` }],
          };
        }
        if (rawToolName === "web_search_realtime") {
          const searchRes = await executeEdgeWebSearch(this.env, args, {
            signal: execOpts?.signal || null,
            tavilyApiKeyOverride: execOpts?.tavilyApiKey || "",
            exaApiKeyOverride: execOpts?.exaApiKey || "",
          });
          const knownSecrets = this.collectKnownWorkerSecrets([execOpts?.tavilyApiKey, execOpts?.exaApiKey]);
          if (!searchRes.ok) {
            return {
              isError: true,
              content: [{ type: "text", text: scrubSecretsFromText(searchRes.error || "Web search failed.", knownSecrets) }],
            };
          }
          const formatted = scrubSecretsFromText(formatEdgeWebSearchText(searchRes), knownSecrets);
          return {
            content: [{ type: "text", text: formatted }],
          };
        }
        return { isError: true, content: [{ type: "text", text: `Unknown built-in Edge tool: ${rawToolName}` }] };
      }
  
      const taskController = new AbortController();
      const externalSignal = execOpts?.signal || null;
      const onExternalAbort = () => taskController.abort();
      externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
  
      try {
        const { result } = await executeWithAsyncTaskPolling({
          connectorId: connectorRow.id,
          connectorName: connectorRow.name,
          toolName: rawToolName,
          signal: taskController.signal,
          maxPolls: Number(execOpts?.maxTaskPolls) || 16,
          maxWallMs: Number(execOpts?.maxTaskWallMs) || 30_000,
          defaultIntervalMs: 120,
          onTaskUpdate: (rec) => {
            this.trackWorkerAsyncTask(rec, taskController, connectorRow);
          },
          invokeInitial: async () => {
            const callResp = await this.callWorkerWithPooledSession(
              connectorRow,
              {
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: { name: rawToolName, arguments: args && typeof args === "object" ? args : {} },
              },
              { signal: taskController.signal }
            );
            return callResp.result || { content: [{ type: "text", text: "Completed." }] };
          },
          pollTask: async (taskId) => {
            const pollResp = await this.callWorkerWithPooledSession(
              connectorRow,
              { jsonrpc: "2.0", id: 3, method: "tasks/get", params: { taskId } },
              { signal: taskController.signal }
            );
            return pollResp.result || {};
          },
          cancelTask: async (taskId) => {
            await this.callWorkerWithPooledSession(
              connectorRow,
              { jsonrpc: "2.0", id: 4, method: "tasks/cancel", params: { taskId } },
              {}
            );
          },
        });
        return result;
      } finally {
        externalSignal?.removeEventListener?.("abort", onExternalAbort);
      }
    },

    async readWorkerMcpResource(serverId, uri) {
      const row = this.getMcpConnectorRow(serverId);
      if (!row) throw new Error(`Connector "${serverId}" not found.`);
      if (row.transport === "builtin") {
        if (uri === "edge://study-memory") {
          const mem = this.getMeta("projectMemory", "") || "No shared project memory recorded yet.";
          return { contents: [{ uri, mimeType: "text/markdown", text: `# Synced Shared Project Memory\n\n${mem}` }] };
        }
        if (uri === "edge://track-radar") {
          const tr = await this.executeWorkerMcpTool(row, "read_vault_tracks", { limit: 20 });
          return { contents: [{ uri, mimeType: "text/markdown", text: tr?.content?.[0]?.text || "" }] };
        }
        return { contents: [] };
      }
      const resResp = await this.callWorkerWithPooledSession(
        row,
        { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri } },
        {}
      );
      return resResp.result || { contents: [] };
    },

    async fetchWorkerKbText(rawUrlOrRel, signal = null) {
      const rawInput = String(rawUrlOrRel || "").trim();
      if (!rawInput) return "";
      const cache = this.kbRuntimeCache;
      if (cache.packs.has(rawInput)) {
        const hit = cache.packs.get(rawInput);
        cache.packs.delete(rawInput);
        cache.packs.set(rawInput, hit);
        return hit;
      }

      const b2BaseUrl = String(this.env.B2_PUBLIC_URL || "").trim().replace(/\/+$/, "");
      const cleanRel = extractRelPathFromUrl(rawInput, b2BaseUrl);
      const pagesBase = String(this.env.PAGES_ORIGIN || DEFAULT_PAGES_ORIGIN).replace(/\/+$/, "");
      const pagesFetcher = typeof this.env.__FETCH_PAGES === "function" ? this.env.__FETCH_PAGES : fetch;

      const MAX_KB_PACKS_ENTRIES = 24;
      const MAX_KB_PACKS_CHARS = 4 * 1024 * 1024;
      const saveCache = (txt) => {
        if (!txt || txt.length > MAX_KB_PACKS_CHARS) return txt;
        let totalChars = 0;
        for (const v of cache.packs.values()) totalChars += String(v || "").length;
        while (cache.packs.size > 0 && (cache.packs.size >= MAX_KB_PACKS_ENTRIES || totalChars + txt.length > MAX_KB_PACKS_CHARS)) {
          const firstKey = cache.packs.keys().next().value;
          if (firstKey === undefined) break;
          totalChars -= String(cache.packs.get(firstKey) || "").length;
          cache.packs.delete(firstKey);
        }
        cache.packs.set(rawInput, txt);
        return txt;
      };
  
      if (cleanRel) {
        if (this.env.ASSETS && typeof this.env.ASSETS.fetch === "function") {
          try {
            const reqInit = signal ? { signal } : undefined;
            const resp = await this.env.ASSETS.fetch(new Request(`https://assets.internal/${cleanRel}`, reqInit));
            if (resp?.ok) {
              const txt = await resp.text();
              if (txt) return saveCache(txt);
            }
          } catch (_err) { logSwallowed('job-execution:L349', _err); }
        }
        const isVaultPublicKey =
          cleanRel.startsWith("_ai_bundles/") ||
          cleanRel.startsWith("core/") ||
          cleanRel.startsWith("distilled/");
        if (isVaultPublicKey && (this.env.B2_VAULT || this.env.B2_VAULT_URL || this.env.__FETCH_VAULT)) {
          try {
            const resp = await callB2Vault(this.env, cleanRel, { method: "GET" });
            if (resp?.ok) {
              const txt = await resp.text();
              if (txt) return saveCache(txt);
            }
          } catch (_err) { logSwallowed('job-execution:L369', _err); }
        }
        if (pagesBase) {
          try {
            const resp = await pagesFetcher(`${pagesBase}/${cleanRel}`, signal ? { signal } : undefined);
            if (resp?.ok) {
              const txt = await resp.text();
              if (txt) return saveCache(txt);
            }
          } catch (err) {
            if (err?.name === "AbortError" || signal?.aborted) throw err;
          }
        }
      }
  
      if (/^https?:\/\//i.test(rawInput)) {
        const allowedHost =
          (pagesBase && rawInput.startsWith(pagesBase)) ||
          (b2BaseUrl && rawInput.startsWith(b2BaseUrl)) ||
          rawInput.startsWith("https://raw.githubusercontent.com/") ||
          typeof this.env.__FETCH_PAGES === "function";
        if (allowedHost) {
          try {
            const resp = await pagesFetcher(rawInput, signal ? { signal } : undefined);
            if (resp?.ok) {
              const txt = await resp.text();
              if (txt) return saveCache(txt);
            }
          } catch (err) {
            if (err?.name === "AbortError" || signal?.aborted) throw err;
          }
        }
      }
      return "";
    },

    async fetchWorkerKbJson(relPath, signal = null) {
      const raw = await this.fetchWorkerKbText(relPath, signal);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch (_err) { logSwallowed('job-execution:L399', _err); return null; }
    },

    async fetchWorkerKbBytesRange(rawUrlOrRel, startByte, endByteExclusive, signal = null) {
      const start = Math.max(0, Math.floor(Number(startByte) || 0));
      const end = Math.max(start, Math.floor(Number(endByteExclusive) || 0));
      const expectedLen = end - start;
      if (expectedLen <= 0) return null;
  
      const rawInput = String(rawUrlOrRel || "").trim();
      if (!rawInput) return null;
      const cache = this.kbRuntimeCache;
      if (!cache.slabFullBuffers) cache.slabFullBuffers = new Map();
  
      const b2BaseUrl = String(this.env.B2_PUBLIC_URL || "").trim().replace(/\/+$/, "");
      const cleanRel = extractRelPathFromUrl(rawInput, b2BaseUrl);
      if (!cleanRel || !cleanRel.startsWith("_ai_bundles/vecs/") || !cleanRel.endsWith(".bin")) {
        return null;
      }
  
      const MAX_SLAB_BUFFERS = 4;
      const MAX_SLAB_TOTAL_BYTES = 12 * 1024 * 1024;
      if (cache.slabFullBuffers.has(cleanRel)) {
        const full = cache.slabFullBuffers.get(cleanRel);
        cache.slabFullBuffers.delete(cleanRel);
        cache.slabFullBuffers.set(cleanRel, full);
        return { start, end, bytes: full.subarray(start, end), bytesTransferred: 0 };
      }

      const pagesBase = String(this.env.PAGES_ORIGIN || DEFAULT_PAGES_ORIGIN).replace(/\/+$/, "");
      const pagesFetcher = typeof this.env.__FETCH_PAGES === "function" ? this.env.__FETCH_PAGES : fetch;
      const rangeHdr = `bytes=${start}-${end - 1}`;

      const handleResp = async (resp) => {
        if (!resp) return null;
        if (resp.status === 206) {
          const bytes = new Uint8Array(await resp.arrayBuffer());
          return {
            start,
            end,
            bytes: bytes.byteLength > expectedLen ? bytes.subarray(0, expectedLen) : bytes,
            bytesTransferred: bytes.byteLength,
          };
        }
        if (resp.status === 200) {
          const full = new Uint8Array(await resp.arrayBuffer());
          if (full.byteLength <= MAX_SLAB_TOTAL_BYTES) {
            let totalBytes = 0;
            for (const buf of cache.slabFullBuffers.values()) totalBytes += buf.byteLength;
            while (
              cache.slabFullBuffers.size > 0 &&
              (cache.slabFullBuffers.size >= MAX_SLAB_BUFFERS || totalBytes + full.byteLength > MAX_SLAB_TOTAL_BYTES)
            ) {
              const oldest = cache.slabFullBuffers.keys().next().value;
              if (oldest === undefined) break;
              totalBytes -= cache.slabFullBuffers.get(oldest)?.byteLength || 0;
              cache.slabFullBuffers.delete(oldest);
            }
            cache.slabFullBuffers.set(cleanRel, full);
          }
          return {
            start,
            end,
            bytes: full.subarray(start, end),
            bytesTransferred: full.byteLength,
          };
        }
        return null;
      };
  
      if (this.env.ASSETS && typeof this.env.ASSETS.fetch === "function") {
        try {
          const reqInit = { headers: { Range: rangeHdr }, ...(signal ? { signal } : {}) };
          const resp = await this.env.ASSETS.fetch(new Request(`https://assets.internal/${cleanRel}`, reqInit));
          const out = await handleResp(resp);
          if (out) return out;
        } catch (err) {
          if (err?.name === "AbortError" || signal?.aborted) throw err;
        }
      }
  
      if (this.env.B2_VAULT || this.env.B2_VAULT_URL || this.env.__FETCH_VAULT) {
        try {
          const resp = await callB2Vault(this.env, cleanRel, {
            method: "GET",
            headers: { Range: rangeHdr },
          });
          const out = await handleResp(resp);
          if (out) return out;
        } catch (err) {
          if (err?.name === "AbortError" || signal?.aborted) throw err;
        }
      }

      if (pagesBase) {
        try {
          const init = { headers: { Range: rangeHdr } };
          if (signal) init.signal = signal;
          const resp = await pagesFetcher(`${pagesBase}/${cleanRel}`, init);
          const out = await handleResp(resp);
          if (out) return out;
        } catch (err) {
          if (err?.name === "AbortError" || signal?.aborted) throw err;
        }
      }
  
      return null;
    },

    async embedWorkerQueryClauses(clauses = [], signal = null) {
      const keys = collectGeminiKeys(this.env);
      if (!keys.length || !Array.isArray(clauses) || !clauses.length) return null;
      const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
      const orderedClauses = clauses.slice(0, 6);
  
      for (const apiKey of keys.slice(0, 3)) {
        const invokeEmbed = async (clause, useVertex) => {
          const url = buildGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
          const resp = await fetcher(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
              content: { parts: [{ text: `task: search result | query: ${clause}` }] },
              outputDimensionality: 256,
            }),
          });
          if (!resp?.ok) {
            const err = new Error(`Embed HTTP ${resp?.status || 500}`);
            err.status = resp?.status;
            throw err;
          }
          const data = await resp.json().catch(() => null);
          return Array.isArray(data?.embedding?.values) ? data.embedding.values : [];
        };
  
        try {
          const vecs = await Promise.all(
            orderedClauses.map(async (clause) => {
              try {
                return await invokeEmbed(clause, false);
              } catch (primaryErr) {
                if (signal?.aborted) throw primaryErr;
                if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
                  return invokeEmbed(clause, true);
                }
                throw primaryErr;
              }
            })
          );
          const valid = vecs.filter((v) => Array.isArray(v) && v.length === 256);
          if (valid.length > 0) return valid;
        } catch (err) {
          if (signal?.aborted || err?.name === "AbortError") throw err;
        }
      }
      return null;
    },

    async callWorkerGeminiJson({ prompt, systemInstruction = "", responseSchema, model = FINAL_FILTER_MODEL, thinkingLevel = FINAL_FILTER_LEVEL, signal = null }) {
      const keys = collectGeminiKeys(this.env);
      if (!keys.length) return null;
      this.cooldownTracker.syncKeys(keys);
      const attempts = buildModelAttemptList(
        keys,
        model,
        [model, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
        0,
        this.cooldownTracker
      );
      const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
      const requestDisabledKeys = new Set();
      let pos = 0;
  
      while (pos >= 0 && pos < attempts.length) {
        if (signal?.aborted) throw new Error("Cancelled by user");
        const step = attempts[pos];
        if (requestDisabledKeys.has(step.idx)) {
          pos += 1;
          continue;
        }
        if (step.delayMs > 0) {
          await new Promise((r) => setTimeout(r, step.delayMs));
          if (signal?.aborted) throw new Error("Cancelled by user");
        }
        const effLevel = resolveThinkingLevelForModel(thinkingLevel, step.model);
        const genConfig = {
          thinkingConfig: { thinkingLevel: effLevel },
          responseMimeType: "application/json",
        };
        if (responseSchema) genConfig.responseSchema = responseSchema;
        const bodyObj = {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: genConfig,
        };
        if (typeof systemInstruction === "string" && systemInstruction.trim()) {
          bodyObj.systemInstruction = { parts: [{ text: systemInstruction }] };
        }
        const invoke = (useVertex) =>
          fetcher(buildGeminiUrl(step.model, "generateContent", step.apiKey, { useVertex }), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify(bodyObj),
          });
        try {
          let resp = await invoke(false);
          if (!resp?.ok && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(resp?.status))) {
            resp = await invoke(true);
          }
          if (!resp?.ok) {
            const errText = await resp?.text?.().catch(() => "") || "";
            const err = new Error(errText.slice(0, 300) || `Gemini HTTP ${resp?.status || 500}`);
            err.status = Number(resp?.status || 500);
            throw err;
          }
          const data = await resp.json().catch(() => null);
          const rawText = (data?.candidates?.[0]?.content?.parts || [])
            .filter((p) => !p?.thought && typeof p?.text === "string")
            .map((p) => p.text)
            .join("")
            .trim();
          if (!rawText) {
            const err = new Error("Empty Gemini JSON output");
            err.status = 502;
            throw err;
          }
          const parsed = JSON.parse(rawText);
          this.cooldownTracker.markSuccess(step.idx);
          return { parsed, model: step.model, thinkingLevel: effLevel };
        } catch (err) {
          if (signal?.aborted || err?.name === "AbortError") throw err;
          this.cooldownTracker.recordFailure(step, err, attempts.slice(pos + 1), requestDisabledKeys);
          const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
          if (nextPos === -1) break;
          pos = nextPos;
        }
      }
      return null;
    },

    async executeWorkerKbTool(name, args = {}, toolCtx = {}) {
      const cache = this.kbRuntimeCache;
      const b2BaseUrl = String(this.env.B2_PUBLIC_URL || "").trim();
      const mvccSnap = cache.mvccRegistry.beginSnapshot(toolCtx?.snapshotVersion ?? args?.snapshotVersion ?? null);
  
      const loadCatalog = async (sig) => {
        if (cache.catalog) return cache.catalog;
        const cat = await this.fetchWorkerKbJson("_ai_bundles/idx/catalog.json", sig);
        cache.catalog = cat || { topics: [], general_shards: [], global_df: {}, total_units: 0 };
        return cache.catalog;
      };
  
      const MAX_KB_SHARDS = 32;
      const MAX_KB_VEC_SHARDS = 24;
      const setLruMap = (map, key, val, maxEntries) => {
        if (map.has(key)) map.delete(key);
        while (map.size >= maxEntries) {
          const oldest = map.keys().next().value;
          if (oldest === undefined) break;
          map.delete(oldest);
        }
        map.set(key, val);
      };

      const loadShard = async (relPath, sig) => {
        const clean = String(relPath || "").replace(/^\/+/, "");
        if (!clean) return null;
        if (cache.shards.has(clean)) {
          const hit = cache.shards.get(clean);
          cache.shards.delete(clean);
          cache.shards.set(clean, hit);
          return hit;
        }
        const parsed = await this.fetchWorkerKbJson(clean, sig);
        if (parsed) setLruMap(cache.shards, clean, parsed, MAX_KB_SHARDS);
        return parsed;
      };

      const loadVecShard = async (relPath, sig) => {
        const clean = String(relPath || "").replace(/^\/+/, "");
        if (!clean) return null;
        if (cache.vecShards.has(clean)) {
          const hit = cache.vecShards.get(clean);
          cache.vecShards.delete(clean);
          cache.vecShards.set(clean, hit);
          return hit;
        }
        const parsed = await this.fetchWorkerKbJson(clean, sig);
        if (parsed) setLruMap(cache.vecShards, clean, parsed, MAX_KB_VEC_SHARDS);
        return parsed;
      };
  
      const ensureFdeTables = async (cat, sig) => {
        if (cache.fdeTables) return cache.fdeTables;
        const fdePath = cat?.fde_router || "_ai_bundles/vecs/fde-router.json";
        const slabPath = cat?.fde_router_slab || "";
        const slabMaxBytes = Number(cat?.fde_router_slab_bytes || 0);
        let parsed = null;
        let slabChunk = null;
        if (slabPath && slabMaxBytes > 0) {
          const [jsonRes, slabRes] = await Promise.all([
            this.fetchWorkerKbJson(fdePath, sig),
            this.fetchWorkerKbBytesRange(slabPath, 0, slabMaxBytes, sig).catch(() => null),
          ]);
          parsed = jsonRes;
          slabChunk = slabRes;
        } else {
          parsed = await this.fetchWorkerKbJson(fdePath, sig);
        }
        if (parsed?.fde_slab && !slabChunk && Number(parsed.fde_slab_bytes || 0) > 0) {
          slabChunk = await this.fetchWorkerKbBytesRange(
            parsed.fde_slab,
            0,
            Number(parsed.fde_slab_bytes),
            sig
          ).catch(() => null);
        }
        if (parsed && slabChunk?.bytes) {
          hydrateFdeRouterBinarySlab(parsed, slabChunk.bytes);
        }
        cache.fdeRouter = parsed || { entries: [] };
        cache.fdeTables = buildMuveraProjectionTables(cache.fdeRouter);
        return cache.fdeTables;
      };
  
      const pipelineAdapters = {
        isAborted: () => Boolean(toolCtx?.abortSignal?.aborted),
        beginSearchSnapshot: () => ({
          version: mvccSnap.version,
          root: mvccSnap.root,
          release() {},
        }),
        getShardAtSnapshot: (p, snap) => {
          const clean = String(p || "").replace(/^\/+/, "");
          return cache.mvccRegistry.materializeShardSnapshot(clean, cache.shards.get(clean) || null, snap || mvccSnap);
        },
        loadBootstrap: async ({ signal } = {}) => {
          const sig = signal || toolCtx?.abortSignal || null;
          const catalog = await loadCatalog(sig);
          const fdeTables = await ensureFdeTables(catalog, sig);
          return {
            catalog,
            fdeRouter: cache.fdeRouter,
            fdeTables,
            sessions: catalog?.sessions || [],
          };
        },
        loadShards: async (descriptors = [], { loadVecs = false, signal = null } = {}) => {
          const sig = signal || toolCtx?.abortSignal || null;
          await Promise.all(
            (descriptors || []).map(async (d) => {
              if (d?.idx_path) await loadShard(d.idx_path, sig);
              if (loadVecs && d?.vecs_path) await loadVecShard(d.vecs_path, sig);
            })
          );
        },
        getShard: (p) => {
          const clean = String(p || "").replace(/^\/+/, "");
          return cache.mvccRegistry.materializeShardSnapshot(clean, cache.shards.get(clean) || null, mvccSnap);
        },
        getVecShard: (p) => cache.vecShards.get(String(p || "").replace(/^\/+/, "")) || null,
        loadVecSlabRanges: async (slabPath, ranges = [], { signal = null } = {}) => {
          const sig = signal || toolCtx?.abortSignal || null;
          return Promise.all(
            (ranges || []).map((r) => this.fetchWorkerKbBytesRange(slabPath, r.start, r.end, sig))
          );
        },
        embedQuery: async ({ query, signal }) => {
          const clean = String(query || "").trim();
          if (!clean || clean.length < 6) return null;
          const cKey = clean.toLowerCase();
          if (cache.queryVecs.has(cKey)) return cache.queryVecs.get(cKey);
          const decomp = decomposeQueryClausesDetailed(clean);
          const clauses = decomp.clauses.length ? decomp.clauses : decomposeQueryClauses(clean);
          const raw = await this.embedWorkerQueryClauses(clauses, signal);
          if (!raw || !raw.length) return null;
          const cat = await loadCatalog(signal);
          const tables = await ensureFdeTables(cat, signal);
          const centered = centerQueryVecs(raw, tables?.meanVec || null);
          const weights = centered.length === decomp.weights?.length ? decomp.weights : null;
          const carved = ballCarving(centered, 0.85, weights);
          if (cache.queryVecs.size >= 32) {
            const firstKey = cache.queryVecs.keys().next().value;
            if (firstKey !== undefined) cache.queryVecs.delete(firstKey);
          }
          cache.queryVecs.set(cKey, carved);
          return carved;
        },
        filterCandidates: async ({ query, candidates, decision, useVectors, signal }) => {
          const sel = decision || selectCandidatesForFinalFilter(candidates, { query, useVectors, maxPool: 6 });
          if (!sel?.required) {
            return { candidates, used: false, reason: sel?.reason || "not_required", model: FINAL_FILTER_MODEL };
          }
          const dualGate = shouldRunDualOrderFilter(sel.borderline || candidates, { useVectors, forceDualOrder: false });
          if (!dualGate.runFilter) {
            return { candidates, used: false, reason: dualGate.reason, model: FINAL_FILTER_MODEL, thinkingLevel: dualGate.thinkingLevel };
          }
          try {
            const dual = buildDualOrderFilterPayloads(query, sel.borderline, { intent: "tutor" });
            let fwdParsed = null;
            let revParsed = null;
            let usedInfo = null;
            if (!dualGate.dualOrder) {
              const fwdRes = await this.callWorkerGeminiJson({
                prompt: dual.forward.prompt,
                responseSchema: dual.forward.responseSchema,
                thinkingLevel: dualGate.thinkingLevel,
                signal,
              }).catch(() => null);
              fwdParsed = fwdRes?.parsed || null;
              usedInfo = fwdRes;
            } else {
              const [fwdRes, revRes] = await Promise.allSettled([
                this.callWorkerGeminiJson({
                  prompt: dual.forward.prompt,
                  responseSchema: dual.forward.responseSchema,
                  thinkingLevel: dualGate.thinkingLevel,
                  signal,
                }),
                this.callWorkerGeminiJson({
                  prompt: dual.reverse.prompt,
                  responseSchema: dual.reverse.responseSchema,
                  thinkingLevel: dualGate.thinkingLevel,
                  signal,
                }),
              ]);
              fwdParsed = fwdRes.status === "fulfilled" ? fwdRes.value?.parsed : null;
              revParsed = revRes.status === "fulfilled" ? revRes.value?.parsed : null;
              usedInfo = fwdRes.status === "fulfilled" && fwdRes.value ? fwdRes.value : revRes.value;
            }
            if (!fwdParsed && !revParsed) {
              return { candidates, used: false, reason: "filter_fallback", model: FINAL_FILTER_MODEL };
            }
            const reranked = fuseDualOrderFilterVerdicts(candidates, fwdParsed, revParsed);
            return {
              candidates: reranked,
              used: true,
              debiasedConsensus: Boolean(fwdParsed && revParsed),
              reason: reranked[0]?.filterReason || fwdParsed?.reason || revParsed?.reason || dualGate.reason || sel.reason,
              model: usedInfo?.model || FINAL_FILTER_MODEL,
              thinkingLevel: usedInfo?.thinkingLevel || dualGate.thinkingLevel,
            };
          } catch (err) {
            if (signal?.aborted || err?.name === "AbortError") throw err;
            return { candidates, used: false, reason: "filter_fallback", model: FINAL_FILTER_MODEL };
          }
        },
      };
  
      const adapters = {
        b2BaseUrl,
        pipelineAdapters,
        getTopics: async (sig) => {
          const cat = await loadCatalog(sig);
          return cat?.topics || [];
        },
        loadPackText: async (urlOrRel, opts = {}) => this.fetchWorkerKbText(urlOrRel, opts?.signal || null),
        getLoadedShards: () =>
          Array.from(cache.shards.snapshotEntries(), ([p, sh]) =>
            cache.mvccRegistry.materializeShardSnapshot(p, sh, mvccSnap)
          ),
        loadShardsForLookup: async (_urlOrDocId, { signal } = {}) => {
          const cat = await loadCatalog(signal);
          const paths = [
            ...(cat?.topics || []).map((t) => t.idx_path),
            ...(cat?.general_shards || []).map((s) => s.idx_path),
          ].filter(Boolean);
          const loaded = [];
          for (const p of paths) {
            const clean = String(p).replace(/^\/+/, "");
            if (cache.shards.has(clean)) continue;
            const sh = await loadShard(clean, signal);
            if (sh) loaded.push(cache.mvccRegistry.materializeShardSnapshot(clean, sh, mvccSnap));
          }
          return loaded;
        },
        getRadarData: async ({ subjectFilter, signal } = {}) => {
          const [hotCoreMd, tracksResp, coreShard] = await Promise.all([
            this.fetchWorkerKbText("_ai_bundles/hot-core.md", signal).catch(() => ""),
            callB2Vault(this.env, this.getTenantB2Key("workspace/tracks.json"), { method: "GET" })
              .then((r) => (r?.ok ? r.json().catch(() => null) : null))
              .catch(() => null),
            loadShard("_ai_bundles/idx/general/core.json", signal).catch(() => null),
          ]);
          const vaultTracks = Array.isArray(tracksResp?.tracks) ? tracksResp.tracks : [];
          const extracted = extractWeakRadarFromHotCore(hotCoreMd, vaultTracks, subjectFilter);
          const semItems = (coreShard?.items || [])
            .filter((it) => it?.kind === "semantic")
            .filter((it) => !subjectFilter || `${it.title || ""} ${it.subject || ""} ${(it.keywords || []).join(" ")}`.toLowerCase().includes(subjectFilter))
            .slice(0, 6)
            .map((it) => ({
              label: String(it.title || "Cluster").replace(/^Cluster:\s*/i, ""),
              subjects: it.subject ? [it.subject] : [],
              concepts: Array.isArray(it.keywords) ? it.keywords.slice(0, 6) : [],
              url: it.url || "",
            }));
          return {
            topTopics: extracted.topTopics,
            mistakes: extracted.mistakes,
            semanticClusters: semItems,
          };
        },
      };
  
      try {
        return await executeKbToolCore(name, args, toolCtx, adapters);
      } finally {
        mvccSnap.release();
      }
    },

    async executeWorkerGeminiModelStep({ env, step, effectiveLevel, contents, systemInstruction, toolDeclarations, primaryModel, signal }) {
      const fetcher = typeof env?.__FETCH_GEMINI === "function" ? env.__FETCH_GEMINI : fetch;
      const bodyObj = {
        contents,
        generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
      };
      if (systemInstruction) bodyObj.systemInstruction = { parts: [{ text: systemInstruction }] };
      if (Array.isArray(toolDeclarations) && toolDeclarations.length) {
        bodyObj.tools = [{ functionDeclarations: toolDeclarations }];
      }
      const invoke = (useVertex) =>
        fetcher(buildGeminiUrl(step.model, "generateContent", step.apiKey, { useVertex }), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify(bodyObj),
        });
      let resp = await invoke(false);
      if (!resp.ok && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(resp.status)) {
        resp = await invoke(true);
      }
      if (!resp.ok) {
        const t = await resp.text().catch(() => "");
        const err = new Error(t.slice(0, 300) || `Gemini HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      const rawBody = await resp.text();
      let candidateContent = null;
      let usageMetadata = null;
      const functionCalls = [];
      const texts = [];
      if (ct.includes("text/event-stream") || rawBody.trim().startsWith("data:")) {
        const allParts = [];
        for (const line of rawBody.split(/\r?\n/)) {
          const clean = line.trim();
          if (!clean.startsWith("data:")) continue;
          const payload = clean.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const obj = JSON.parse(payload);
            if (obj?.usageMetadata && typeof obj.usageMetadata === "object") {
              usageMetadata = obj.usageMetadata;
            }
            const c = obj?.candidates?.[0]?.content;
            const pList = Array.isArray(c?.parts) ? c.parts : [];
            for (const p of pList) {
              allParts.push(p);
              if (p?.functionCall?.name) {
                functionCalls.push({
                  id: p.functionCall.id || makeUid("tc"),
                  name: String(p.functionCall.name),
                  args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {},
                });
              } else if (!p?.thought && typeof p?.text === "string" && p.text) {
                texts.push(p.text);
              }
            }
          } catch (_err) { logSwallowed('job-execution:L939', _err); }
        }
        candidateContent = allParts.length ? { role: "model", parts: allParts } : null;
      } else {
        const data = JSON.parse(rawBody);
        if (data?.usageMetadata && typeof data.usageMetadata === "object") {
          usageMetadata = data.usageMetadata;
        }
        candidateContent = data?.candidates?.[0]?.content || null;
        const parts = Array.isArray(candidateContent?.parts) ? candidateContent.parts : [];
        for (const p of parts) {
          if (p?.functionCall?.name) {
            functionCalls.push({
              id: p.functionCall.id || makeUid("tc"),
              name: String(p.functionCall.name),
              args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {},
            });
          } else if (!p?.thought && typeof p?.text === "string" && p.text) {
            texts.push(p.text);
          }
        }
      }
      return {
        model: step.model,
        fallbackFrom: step.isFallback ? primaryModel : "",
        thinkingLevel: effectiveLevel,
        content: candidateContent,
        functionCalls,
        text: texts.join(""),
        usageMetadata,
      };
    },

    async summarizeWorkerLoopHistory({ prompt, models = [DEFAULT_COMPACTION_MODEL, COMPACTION_FALLBACK_MODEL], signal = null } = {}) {
      const keys = collectGeminiKeys(this.env);
      if (!keys.length || !prompt) return null;
      const primary = models[0] || DEFAULT_COMPACTION_MODEL;
      const fallbacks = models.slice(1);
      const attempts = buildModelAttemptList(keys, primary, fallbacks, 0, this.cooldownTracker);
      const requestDisabledKeys = new Set();
      let pos = 0;
      while (pos >= 0 && pos < attempts.length) {
        if (signal?.aborted) break;
        const step = attempts[pos];
        if (requestDisabledKeys.has(step.idx)) {
          pos += 1;
          continue;
        }
        try {
          const res = await this.executeWorkerGeminiModelStep({
            env: this.env,
            step,
            effectiveLevel: resolveThinkingLevelForModel("LOW", step.model),
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            systemInstruction: "",
            toolDeclarations: [],
            primaryModel: primary,
            signal,
          });
          if (res?.text) {
            this.cooldownTracker.markSuccess(step.idx);
            return { text: res.text, model: res.model };
          }
          break;
        } catch (err) {
          if (signal?.aborted) break;
          this.cooldownTracker.recordFailure(step, err, attempts.slice(pos + 1), requestDisabledKeys);
          const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
          if (nextPos === -1) break;
          pos = nextPos;
        }
      }
      return null;
    },

    async callGeminiGenerateWithTools({ env, model, fallbackModels, requestedLevel, workerOffset = 0, contents, systemInstruction, toolDeclarations, signal }) {
      const keys = collectGeminiKeys(env);
      if (!keys.length) throw new Error("No GEMINI_API_KEY configured on Worker 1");
      this.cooldownTracker.syncKeys(keys);
      const attempts = buildModelAttemptList(keys, model, fallbackModels, workerOffset, this.cooldownTracker);
      const requestDisabledKeys = new Set();
      let lastErr = null;
      let pos = 0;
      while (pos >= 0 && pos < attempts.length) {
        const step = attempts[pos];
        if (signal?.aborted) throw new Error("Cancelled by user");
        if (requestDisabledKeys.has(step.idx)) {
          pos += 1;
          continue;
        }
        if (step.delayMs > 0) {
          await new Promise((r) => setTimeout(r, step.delayMs));
          if (signal?.aborted) throw new Error("Cancelled by user");
        }
        const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
        try {
          const out = await this.executeWorkerGeminiModelStep({
            env,
            step,
            effectiveLevel,
            contents,
            systemInstruction,
            toolDeclarations,
            primaryModel: model,
            signal,
          });
          this.cooldownTracker.markSuccess(step.idx);
          return out;
        } catch (err) {
          lastErr = err;
          if (signal?.aborted) throw err;
          this.cooldownTracker.recordFailure(step, err, attempts.slice(pos + 1), requestDisabledKeys);
          const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
          if (nextPos === -1) break;
          pos = nextPos;
        }
      }
      throw lastErr || new Error("Gemini generateContent failed");
    },

    async settleCompletedWorkerJob({ jobId, kind, threadId, targetNodeId, fullText, meta, addedSources, taintedReasons = [], racState = undefined }) {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const isTainted = (Array.isArray(taintedReasons) && taintedReasons.length > 0) || Boolean(meta?.memoryTainted);
      const taintReason = Array.from(new Set(Array.isArray(taintedReasons) ? taintedReasons : []))
        .join("; ")
        .slice(0, 180) || String(meta?.taintReason || "");
      const enrichedMeta = { ...meta, memoryTainted: isTainted, taintReason };
  
      this.sql.exec(
        "UPDATE jobs SET status = 'done', text = ?, model_used = ?, fallback_from = ?, effective_thinking_level = ?, added_sources_json = ?, pending_tool_json = '', paused_state_json = '', memory_tainted = ?, taint_reason = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ? AND status = 'running'",
        fullText,
        meta.model,
        meta.fallbackFrom || "",
        meta.thinkingLevel,
        JSON.stringify(Array.isArray(addedSources) ? addedSources : []),
        isTainted ? 1 : 0,
        taintReason,
        nowIso,
        now,
        jobId
      );
      const settledRunId = `run-${jobId}`;
      if (this.getDurableRun(settledRunId, { includeSteps: false })) {
        this.appendDurableRunStep(settledRunId, { kind: "final", toolName: "synthesize", status: "completed", summary: "Completed worker run" });
        this.updateDurableRun(settledRunId, "completed", {
          modelUsed: meta.model,
          fallbackFrom: meta.fallbackFrom || "",
          effectiveThinkingLevel: meta.thinkingLevel || "HIGH",
          partialText: fullText,
          addedSources,
          pausedSlice: "",
          pendingToolAction: null,
          ...(racState !== undefined ? { racState } : {}),
        });
      }
  
      let threadMetaTitle = threadId || "Background Worker";
      let threadMetaRole = kind === "synthesize" ? "coordinator" : "worker";
      const tRowsPre = threadId
        ? this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray()
        : [];
      if (tRowsPre.length) {
        try {
          const parsedPre = JSON.parse(tRowsPre[0].data_json);
          threadMetaTitle = parsedPre.title || threadMetaTitle;
          threadMetaRole = parsedPre.role || threadMetaRole;
        } catch (_err) { logSwallowed('job-execution:L1106', _err); }
      }
  
      const settlementRunRow = this.sql.exec("SELECT run_id, current_step FROM agent_runs WHERE job_id = ? ORDER BY updated_at_ms DESC LIMIT 1", jobId).toArray()[0] || null;
      const settlementRunId = String(settlementRunRow?.run_id || "");
      const settlementLastStep = settlementRunId
        ? (this.sql.exec("SELECT seq, evidence_hash FROM agent_run_steps WHERE run_id = ? ORDER BY seq DESC LIMIT 1", settlementRunId).toArray()[0] || null)
        : null;
      const settlementEvidenceHash = String(settlementLastStep?.evidence_hash || "");
      const settlementStepSeq = Number(settlementLastStep?.seq || settlementRunRow?.current_step || 0);
      const settlementAuthorRole = meta?.triggerSource === "schedule" || meta?.triggerSource === "webhook"
        ? "autonomous_routine"
        : (threadMetaRole || "worker");
  
      const memParsed = parseMemoryNotes(fullText);
      if (memParsed.notes.length) {
        const gov = recordMemoryNotesWithProvenance({
          existingMemory: this.getMeta("projectMemory", ""),
          existingEntries: this.getMemoryEntries(),
          notes: memParsed.notes,
          tainted: isTainted,
          taintedReason: taintReason,
          sourceThreadId: threadId || jobId,
          sourceTitle: threadMetaTitle,
          sourceRole: threadMetaRole,
          runId: settlementRunId,
          stepSeq: settlementStepSeq,
          authorRole: settlementAuthorRole,
          stepEvidenceHash: settlementEvidenceHash,
          nowIso,
        });
        this.setMeta("projectMemory", gov.projectMemory, nowIso);
        this.saveMemoryEntries(gov.memoryEntries, nowIso);
        if (gov.addedQuarantinedCount > 0) {
          this.addNotification({
            kind: "memory_quarantine",
            threadId,
            title: `Memory Quarantine · ${gov.addedQuarantinedCount} note${gov.addedQuarantinedCount === 1 ? "" : "s"}`,
            body: `Held unverified memory suggestion (${taintReason || "external content"}) for manual approval.`,
          });
        }
      }
      const waitReq = parseWaitTag(memParsed.cleanText);
      const tracks = extractTrackTags(memParsed.cleanText);
      if (tracks.length) {
        await this.appendTracksToVault(tracks, nowIso);
        try {
          const kgTrack = extractGraphUpdatesFromTrackerState({
            mistakes: tracks.map((tag) => ({ tag })),
            nowMs: now,
          });
          this.kgStore.upsertGraphUpdates({ ...kgTrack, nowMs: now });
        } catch (_err) { logSwallowed('job-execution:L1158', _err); }
      }
  
      const jobRows = this.sql.exec("SELECT routine_id, tool_calls_json FROM jobs WHERE job_id = ?", jobId).toArray();
      const routineId = jobRows[0]?.routine_id || "";
      let notifyMode = "always";
      let toolCalls = [];
      try { toolCalls = JSON.parse(jobRows[0]?.tool_calls_json || "[]"); } catch (_err) { logSwallowed('job-execution:L1165', _err); }
  
      let lastUserTurnText = "";
      let threadTopicScope = "";
      if (threadId && tRowsPre.length) {
        try {
          const th = JSON.parse(tRowsPre[0].data_json);
          const nextStatus = th.role === "coordinator" ? "idle" : waitReq ? "waiting" : "ready_review";
          th.status = nextStatus;
          th.bgJobId = "";
          th.bgJobStatus = "";
          th.updatedAt = nowIso.slice(0, 10);
          threadTopicScope = th.topicScope || "";
          const lastUserNode = [...(Array.isArray(th.nodes) ? th.nodes : [])].reverse().find((n) => n.role === "user");
          lastUserTurnText = lastUserNode?.text || "";
          if (waitReq) {
            th.clarification = { ...waitReq, modelNodeId: targetNodeId, resolvedAnswer: "" };
          } else {
            th.clarification = null;
          }
          if (Array.isArray(th.nodes)) {
            const target = (targetNodeId && th.nodes.find((n) => n.id === targetNodeId))
              || [...th.nodes].reverse().find((n) => n.role === "model" && n.bgJobId === jobId);
            if (target) {
              target.text = fullText;
              target.isStreaming = false;
              target.isError = false;
              target.modelUsed = meta.model;
              target.effectiveThinkingLevel = meta.thinkingLevel;
              target.memoryTainted = isTainted;
              target.taintReason = taintReason;
              delete target.bgJobId;
            }
          }
          if (routineId) {
            const activeRrun = this.sql.exec("SELECT run_id FROM routine_runs WHERE job_id = ? ORDER BY started_at_ms DESC LIMIT 1", jobId).toArray()[0];
            if (activeRrun?.run_id) th.latestRunId = activeRrun.run_id;
            th.routineId = routineId;
            th.runCount = this.listRoutineRuns(routineId, 100).length;
          }
          this.sql.exec(
            "UPDATE threads SET status = ?, updated_at = ?, data_json = ? WHERE id = ?",
            nextStatus,
            nowIso,
            JSON.stringify(th),
            threadId
          );
          this.syncThreadsToStudyChatIndex([th], nowIso);
        } catch (_err) { logSwallowed('job-execution:L1213', _err); }
      }
  
      if (fullText && fullText.trim()) {
        try {
          const kgChat = extractGraphUpdatesFromChatTurn({
            thread: { id: threadId || jobId, title: threadMetaTitle, topicScope: threadTopicScope },
            userText: lastUserTurnText,
            assistantText: fullText,
            runId: settlementRunId,
            stepSeq: settlementStepSeq,
            authorRole: routineId ? "autonomous_routine" : settlementAuthorRole,
            stepEvidenceHash: settlementEvidenceHash,
            tainted: isTainted,
            taintReason,
            nowMs: now,
          });
          this.kgStore.upsertGraphUpdates({ ...kgChat, nowMs: now });
        } catch (_err) { logSwallowed('job-execution:L1231', _err); }
      }
  
      if (routineId) {
        const rtnRows = this.sql.exec("SELECT title, notify_mode, topic_scope FROM routines WHERE id = ?", routineId).toArray();
        const rtnTitle = rtnRows[0]?.title || threadMetaTitle || "Routine";
        const rtnScope = rtnRows[0]?.topic_scope || threadTopicScope || routineId;
        if (rtnRows.length) notifyMode = rtnRows[0].notify_mode || "always";
        this.sql.exec("UPDATE routines SET last_status = 'done', updated_at = ? WHERE id = ?", nowIso, routineId);
  
        const cal = this.getProactiveCalibration();
        const audit = this.getProactiveAuditLog();
        const recentHashes = audit.slice(0, 10).map((a) => a.contentHash).filter(Boolean);
        const findingHash = fullText ? createDecisionHash(fullText) : "";
        const focusState = cal.dndEnabled ? "dnd" : "idle";
        const deliver = shouldDeliverRoutineResult(notifyMode, fullText, toolCalls, {
          focusState,
          recentHashes,
          findingHash,
        });
        const posdp = deliver
          ? evaluateProactiveIntervention({
              candidate: {
                id: `rtn:${routineId}`,
                title: rtnTitle,
                topicKey: rtnScope,
                expectedUtility: toolCalls.length > 0 ? 0.82 : 0.72,
                confidence: 0.9,
                cooldownHours: 4,
                deliverableToOutbox: true,
                contentHash: findingHash,
              },
              focusState,
              calibration: cal,
              recentDecisions: audit,
              nowMs: now,
            })
          : {
              decision: "ABSTAIN",
              netValue: -0.1,
              expectedUtility: 0.2,
              interruptionCost: 0,
              optionValueOfWaiting: 0,
              staleReason: /^abstain/i.test(String(fullText || "").trim()) ? "strategic_inaction" : "empty_or_duplicate",
              rationale: "Routine abstained from interrupting user (no new actionable findings).",
            };
  
        const activeRrun = this.sql.exec("SELECT run_id FROM routine_runs WHERE job_id = ? ORDER BY started_at_ms DESC LIMIT 1", jobId).toArray()[0];
        if (activeRrun?.run_id) {
          this.settleRoutineRunEntry(activeRrun.run_id, {
            status: deliver ? "completed" : "abstained",
            finishedAtMs: now,
            modelUsed: String(meta?.model || ""),
            summary: fullText ? fullText.slice(0, 240).replace(/\s+/g, " ") : posdp.rationale,
            outputText: String(fullText || ""),
            toolCalls,
            findingsHash: findingHash,
            deliveryStatus: deliver ? (posdp.decision === "INTERVENE_NOW" ? "delivered" : "outbox_only") : "abstained",
          }, now);
        }
  
        this.appendProactiveAudit({
          candidateId: `rtn:${routineId}`,
          title: `Routine: ${rtnTitle}`,
          source: "routine",
          focusState,
          decision: posdp.decision,
          netValue: posdp.netValue,
          expectedUtility: posdp.expectedUtility,
          interruptionCost: posdp.interruptionCost,
          optionValueOfWaiting: posdp.optionValueOfWaiting,
          staleReason: posdp.staleReason,
          rationale: posdp.rationale,
          contentHash: findingHash,
          targetRole: threadMetaRole,
          createdAt: nowIso,
          createdAtMs: now,
        }, nowIso);
  
        const revision = this.bumpRevision(nowIso);
        this.broadcast({ type: "job_done", jobId, threadId, status: "done", revision, meta: enrichedMeta, text: fullText });
        if (activeRrun?.run_id) {
          this.broadcast({ type: "routine_run_settled", routineId, runId: activeRrun.run_id });
        }
        this.broadcast({ type: "proactive_updated" });
  
        if (deliver && fullText && fullText.trim()) {
          this.addOutboxItem({
            kind: "routine",
            title: `Routine: ${rtnTitle}`,
            summary: fullText.slice(0, 240).replace(/\s+/g, " ") || "Autonomous run finished.",
            threadId: threadId || "",
            jobId,
            routineId,
            contentPreview: fullText.slice(0, 360),
            status: "unread",
            priority: "normal",
          });
        }
        if (deliver && posdp.decision === "INTERVENE_NOW") {
          this.addNotification({
            kind: waitReq ? "worker_waiting" : "routine",
            threadId,
            title: waitReq ? "Worker Waiting on You" : `Routine Ready · ${rtnTitle}`,
            body: waitReq ? waitReq.question : (fullText.slice(0, 120).replace(/\s+/g, " ") || "Output ready for review."),
          });
        }
        await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
        return;
      }
  
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "job_done", jobId, threadId, status: "done", revision, meta: enrichedMeta, text: fullText });
      if (fullText && fullText.trim()) {
        const outboxKind = kind === "synthesize" ? "synthesize" : "study";
        this.addOutboxItem({
          kind: outboxKind,
          title: threadMetaTitle ? `${threadMetaTitle} Deliverable` : "Study Deliverable",
          summary: fullText.slice(0, 240).replace(/\s+/g, " ") || "Study deliverable finished.",
          threadId: threadId || "",
          jobId,
          routineId: "",
          contentPreview: fullText.slice(0, 360),
          status: "unread",
          priority: "normal",
        });
      }
      this.addNotification({
        kind: waitReq ? "worker_waiting" : "worker_ready",
        threadId,
        title: waitReq
          ? "Worker Waiting on You"
          : kind === "synthesize"
          ? "Coordinator Synthesis Ready"
          : "Background Worker Settled",
        body: waitReq ? waitReq.question : (fullText.slice(0, 120).replace(/\s+/g, " ") || "Output ready for review."),
      });
      if (!isTainted && fullText && fullText.trim() && meta?.model !== "sleep-time-compute") {
        const turns = [
          ...(lastUserTurnText ? [{ role: "user", text: lastUserTurnText }] : []),
          { role: "assistant", text: fullText },
        ];
        this.lastSettledSleepContext = {
          threadId: String(threadId || ""),
          topicScope: String(threadTopicScope || ""),
          messages: turns,
        };
        this.sleepCompute.scheduleDebouncedPass({
          triggerKind: "idle_gap",
          runner: () =>
            this.runWorkerSleepComputePassAsync({
              triggerKind: "idle_gap",
              ignoreIdleGapCheck: true,
              threadId: String(threadId || ""),
              topicScope: String(threadTopicScope || ""),
              recentMessages: turns,
            }),
        });
      }
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
    },

    async pauseWorkerJobForApproval({ jobId, threadId, targetNodeId, meta, toolCalls, addedSources, pendingAction, pausedState }) {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const safePausedState = sanitizeCheckpointTokens(pausedState);
      const safePendingAction = sanitizeCheckpointTokens(pendingAction);
      const serializedPausedState = JSON.stringify(safePausedState);
      this.sql.exec(
        `UPDATE jobs SET status = 'waiting_approval', model_used = ?, fallback_from = ?, effective_thinking_level = ?,
         tool_calls_json = ?, added_sources_json = ?, pending_tool_json = ?, paused_state_json = ?, checkpoint_json = ?, updated_at = ?, updated_at_ms = ?
         WHERE job_id = ?`,
        meta.model || "",
        meta.fallbackFrom || "",
        meta.thinkingLevel || "",
        JSON.stringify(toolCalls || []),
        JSON.stringify(addedSources || []),
        JSON.stringify(safePendingAction),
        serializedPausedState,
        serializedPausedState,
        nowIso,
        now,
        jobId
      );
      const pausedRunId = pausedState?.runId || `run-${jobId}`;
      if (this.getDurableRun(pausedRunId, { includeSteps: false })) {
        this.appendDurableRunStep(pausedRunId, {
          round: Number(pausedState?.round || 0),
          kind: "approval",
          toolName: safePendingAction.rawToolName || safePendingAction.toolName || "approval",
          status: "paused_approval",
          summary: safePendingAction.summary || "Waiting for human approval",
        });
        this.updateDurableRun(pausedRunId, "paused_approval", {
          modelUsed: meta.model || "",
          fallbackFrom: meta.fallbackFrom || "",
          effectiveThinkingLevel: meta.thinkingLevel || "HIGH",
          partialText: pausedState?.partialText || "",
          compactionSummary: pausedState?.compactionSummary || "",
          checkpoint: safePausedState,
          toolCalls,
          addedSources,
          pendingToolAction: safePendingAction,
          pausedSlice: "",
        });
      }
  
      const clarRequiresInput = Boolean(
        safePendingAction?.requiresInput ||
        safePendingAction?.hardBlocked ||
        safePendingAction?.tainted ||
        safePendingAction?.requiresPasskey ||
        safePendingAction?.dlpWarning ||
        safePendingAction?.kind === "credential_injection"
      );
      const isPreferenceChoice = safePendingAction?.kind === "preference_choice" || (Array.isArray(safePendingAction?.choiceOptions) && safePendingAction.choiceOptions.length >= 2);
      const clarification = {
        kind: isPreferenceChoice
          ? "preference_choice"
          : safePendingAction?.kind === "credential_injection"
            ? "credential_injection"
            : "mcp_write_approval",
        question: isPreferenceChoice
          ? String(safePendingAction.choiceQuestion || safePendingAction.summary || `Choose an option for "${safePendingAction.rawToolName}"`)
          : `Approve external action "${safePendingAction.rawToolName}" on ${safePendingAction.serverName}?`,
        detail: safePendingAction.summary || "Review arguments before running this action.",
        options: isPreferenceChoice && Array.isArray(safePendingAction.choiceOptions)
          ? [...safePendingAction.choiceOptions.map((o) => String(o?.label || "Choose")), "Deny"]
          : ["Approve & Run", "Deny"],
        ...(isPreferenceChoice && Array.isArray(safePendingAction.choiceOptions) ? { choiceOptions: safePendingAction.choiceOptions } : {}),
        ...(safePendingAction.previewReceipt ? { previewReceipt: safePendingAction.previewReceipt } : {}),
        requiresInput: clarRequiresInput,
        modelNodeId: targetNodeId || "",
        resolvedAnswer: "",
        pendingToolAction: safePendingAction,
      };
  
      if (threadId) {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (tRows.length) {
          try {
            const th = JSON.parse(tRows[0].data_json);
            th.status = "waiting";
            th.bgJobId = jobId;
            th.bgJobStatus = "waiting_approval";
            th.updatedAt = nowIso.slice(0, 10);
            th.clarification = clarification;
            this.sql.exec(
              "UPDATE threads SET status = 'waiting', updated_at = ?, data_json = ? WHERE id = ?",
              nowIso,
              JSON.stringify(th),
              threadId
            );
          } catch (_err) { logSwallowed('job-execution:L1484', _err); }
        }
      }
  
      const revision = this.getRevision();
      this.broadcast({
        type: "job_waiting_approval",
        jobId,
        threadId,
        status: "waiting_approval",
        revision,
        pendingToolAction: safePendingAction,
        clarification,
      });
      const originPrefix = String(this.lastPublicOrigin || this.getMeta("lastPublicOrigin", "") || "").replace(/\/+$/, "");
      const resolvePath = `/api/edge/jobs/${encodeURIComponent(jobId)}/resolve-tool`;
      this.addNotification({
        kind: isPreferenceChoice ? "preference_choice" : "worker_waiting",
        threadId,
        title: isPreferenceChoice
          ? String(clarification.question).slice(0, 120)
          : `Approval Required: ${safePendingAction.rawToolName}`,
        body: safePendingAction?.previewReceipt?.diffSummary || safePendingAction.summary || "Action waiting for confirmation.",
        extraPush: {
          jobId,
          approvalId: safePendingAction.approvalId || "",
          runId: pausedRunId,
          toolName: safePendingAction.rawToolName || safePendingAction.toolName || "",
          summary: safePendingAction.summary || "",
          requiresInput: clarRequiresInput,
          pendingToolAction: safePendingAction,
          approval: clarification,
          resolveUrl: originPrefix ? `${originPrefix}${resolvePath}` : resolvePath,
        },
      });
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
    },

    async pauseWorkerJobForBrowserTakeover({ jobId, threadId = "", meta = {}, toolCalls = [], addedSources = [], pausedState = {}, takeover = {} }) {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      this.sql.exec(
        `UPDATE jobs SET status = 'paused_browser_takeover', model_used = ?, fallback_from = ?, effective_thinking_level = ?,
         tool_calls_json = ?, added_sources_json = ?, pending_tool_json = '', paused_state_json = ?, checkpoint_json = ?, updated_at = ?, updated_at_ms = ?
         WHERE job_id = ?`,
        meta.model || "",
        meta.fallbackFrom || "",
        meta.thinkingLevel || "",
        JSON.stringify(toolCalls || []),
        JSON.stringify(addedSources || []),
        JSON.stringify(pausedState || {}),
        JSON.stringify(pausedState || {}),
        nowIso,
        now,
        jobId
      );
      const pausedRunId = pausedState?.runId || `run-${jobId}`;
      if (this.getDurableRun(pausedRunId, { includeSteps: false })) {
        this.appendDurableRunStep(pausedRunId, {
          round: Number(pausedState?.round || 0),
          kind: "browser_takeover",
          toolName: "take_control",
          status: "paused_takeover",
          summary: `Paused at login/2FA wall (${takeover?.url || takeover?.session?.url || "browser"})`,
        });
        this.updateDurableRun(pausedRunId, "paused_browser_takeover", {
          modelUsed: meta.model || "",
          fallbackFrom: meta.fallbackFrom || "",
          effectiveThinkingLevel: meta.thinkingLevel || "HIGH",
          partialText: pausedState?.partialText || "",
          compactionSummary: pausedState?.compactionSummary || "",
          checkpoint: pausedState,
          toolCalls,
          addedSources,
          pausedSlice: "",
        });
      }
      if (threadId) {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (tRows.length) {
          try {
            const th = JSON.parse(tRows[0].data_json);
            th.status = "waiting";
            th.bgJobId = jobId;
            th.bgJobStatus = "paused_browser_takeover";
            th.updatedAt = nowIso.slice(0, 10);
            th.browserTakeover = {
              sessionId: takeover?.session?.sessionId || "",
              runId: pausedRunId,
              url: takeover?.url || takeover?.session?.url || "",
              reason: takeover?.loginWall?.reason || "login_or_2fa_wall",
            };
            this.sql.exec(
              "UPDATE threads SET status = 'waiting', updated_at = ?, data_json = ? WHERE id = ?",
              nowIso,
              JSON.stringify(th),
              threadId
            );
          } catch (_err) { logSwallowed('job-execution:L1582', _err); }
        }
      }
      const sessId = takeover?.session?.sessionId || "";
      if (sessId) {
        await this.triggerBrowserTakeoverAlert({
          sessionId: sessId,
          runId: pausedRunId,
          jobId,
          threadId,
          title: `Take Control Required${takeover?.title ? ` · ${String(takeover.title).slice(0, 48)}` : ""}`,
          reason: takeover?.loginWall?.reason || "login_or_2fa_wall",
          summary: `Automation paused at ${takeover?.url || "protected page"} for Privacy Mode sign-in.`,
          url: takeover?.url || takeover?.session?.url || "",
        });
      }
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
    },

    async resumeWorkerJobById(jobId, { overrides = {}, workspaceTokens = {} } = {}) {
      const rows = this.sql.exec("SELECT * FROM jobs WHERE job_id = ?", String(jobId || "")).toArray();
      if (!rows.length) return { ok: false, status: 404, error: "Background job not found" };
      const r = rows[0];
      const resumeRunIdPre = `run-${jobId}`;
      const existingRun = this.getDurableRun(resumeRunIdPre, { includeSteps: false });
      let state = null;
      try {
        const runCpRows = this.sql.exec("SELECT checkpoint_json, queued_payload_json FROM agent_runs WHERE run_id = ?", resumeRunIdPre).toArray();
        const raw = r.checkpoint_json || r.paused_state_json || runCpRows[0]?.checkpoint_json || "";
        state = raw ? JSON.parse(raw) : null;
        if (!state && runCpRows[0]?.queued_payload_json) {
          const qp = JSON.parse(runCpRows[0].queued_payload_json);
          if (qp?.body) {
            const ctrl = new AbortController();
            this.activeJobControllers.set(jobId, ctrl);
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            this.sql.exec("UPDATE jobs SET status = 'running', error = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?", nowIso, nowMs, jobId);
            this.updateDurableRun(resumeRunIdPre, "running", { pausedSlice: "", error: "" });
            const pack = this.getActiveDomainPack(qp.domainPackId || qp.body?.domainPackId || "");
            const mergedWs = await this.resolveMergedWorkspaceTokens(null, pack, { ...(qp.workspaceTokens || {}), ...workspaceTokens });
            const p = this.runBackgroundGeminiJob(jobId, qp.body, ctrl.signal, mergedWs);
            if (typeof this.ctx.waitUntil === "function") this.ctx.waitUntil(p);
            return { ok: true, job: this.getJob(jobId) };
          }
        }
      } catch {
        state = null;
      }
      if (!state) {
        return { ok: false, status: 400, error: "Job has no resumable checkpoint state" };
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      this.sql.exec(
        "UPDATE jobs SET status = 'running', pending_tool_json = '', paused_state_json = '', error = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
        nowIso,
        nowMs,
        jobId
      );
      const threadId = state.threadId || r.thread_id || "";
      if (threadId) {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (tRows.length) {
          try {
            const th = JSON.parse(tRows[0].data_json);
            th.status = "running";
            th.bgJobStatus = "running";
            th.clarification = null;
            th.browserTakeover = null;
            this.sql.exec("UPDATE threads SET status = 'running', updated_at = ?, data_json = ? WHERE id = ?", nowIso, JSON.stringify(th), threadId);
          } catch (_err) { logSwallowed('job-execution:L1653', _err); }
        }
      }
      const resumeRunId = state.runId || resumeRunIdPre;
      if (existingRun) {
        this.appendDurableRunStep(resumeRunId, {
          round: Number(state.round || 0),
          kind: "resume",
          toolName: "checkpoint",
          status: "running",
          summary: `Resumed from round ${Number(state.round || 0)}`,
        });
        this.updateDurableRun(resumeRunId, "running", { pausedSlice: "", error: "" });
      }
      const ctrl = new AbortController();
      this.activeJobControllers.set(jobId, ctrl);
      let loopMessages = [];
      let mergedWorkspaceTokens = workspaceTokens;
      let hydratedCapabilityVars = normalizeCapabilityVarMap(state.capabilityVars || {});
      let hydratedIfcState = normalizeRunIfcState(state.ifcState || null);
      try {
        const hydratedLoop = (state.ropeRootHash || state.loopContents)
          ? hydrateCheckpointLoopContents(state)
          : { messages: [], capabilityVars: hydratedCapabilityVars, ifcState: hydratedIfcState };
        loopMessages = hydratedLoop.messages;
        hydratedCapabilityVars = hydratedLoop.capabilityVars || hydratedCapabilityVars;
        hydratedIfcState = normalizeRunIfcState(state.ifcState || hydratedLoop.ifcState || null);
        mergedWorkspaceTokens = await this.resolveMergedWorkspaceTokens(
          null,
          this.getActiveDomainPack(state.domainPackId || ""),
          workspaceTokens
        );
      } catch (err) {
        this.activeJobControllers.delete(jobId);
        throw err;
      }
      const resumePromise = this.continueWorkerToolLoop({
        jobId,
        runId: resumeRunId,
        kind: state.kind || r.kind || "chat",
        threadId,
        targetNodeId: state.targetNodeId || "",
        primaryModel: state.requestedPrimaryModel || state.primaryModel || state.model || DEFAULT_PRIMARY_TEXT_MODEL,
        fallbackModels: state.fallbackModels || DEFAULT_FALLBACK_TEXT_MODELS,
        requestedLevel: state.requestedLevel || state.thinkingLevel || "HIGH",
        workerOffset: state.workerOffset || 0,
        systemInstruction: state.systemInstruction || "",
        loopContents: { messages: loopMessages, threadRole: state.threadRole || "worker" },
        compactionSummary: state.compactionSummary || existingRun?.compactionSummary || "",
        partialText: state.partialText || r.text || existingRun?.text || "",
        toolCalls: state.toolCalls || JSON.parse(r.tool_calls_json || "[]"),
        traceSteps: state.traceSteps || JSON.parse(r.trace_steps_json || "[]"),
        addedSources: state.addedSources || JSON.parse(r.added_sources_json || "[]"),
        round: Number(state.round || 0),
        maxRounds: clampMaxRunSteps(state.maxRounds || DEFAULT_MAX_RUN_STEPS),
        sliceRounds: clampSliceRounds(state.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS),
        sandboxMode: state.sandboxMode || "cloud_vm",
        sandboxAutoRun: Boolean(overrides.sandboxAutoRun ?? state.sandboxAutoRun),
        sandboxHasOpenTab: Boolean(overrides.sandboxHasOpenTab ?? state.sandboxHasOpenTab),
        preferredRuntime: String(overrides.preferredRuntime ?? state.preferredRuntime ?? ""),
        isAutonomous: Boolean(state.isAutonomous),
        signal: ctrl.signal,
        topicScope: state.topicScope || "",
        filterEnabled: state.filterEnabled !== false,
        enableTools: state.enableTools !== false,
        allowedConnectors: state.allowedConnectors || [],
        taintedReasons: state.taintedReasons || [],
        capabilityVars: hydratedCapabilityVars,
        ifcState: hydratedIfcState,
        progentPolicy: state.progentPolicy || existingRun?.progentPolicy || null,
        recapGraph: state.recapGraph || existingRun?.recapGraph || null,
        focusState: state.focusState || existingRun?.focusState || null,
        dtocState: state.dtocState || existingRun?.dtocState || null,
        contextIndex: state.contextIndex || existingRun?.contextIndex || null,
        racState: state.racState || existingRun?.racState || null,
        selfHealingState: state.selfHealingState || existingRun?.selfHealingState || null,
        citedSources: state.citedSources || null,
        recentCallSignatures: Array.isArray(state.recentCallSignatures) ? state.recentCallSignatures : [],
        loopGuardState: state.loopGuardState || null,
        sharedBudgetStats: state.sharedBudgetStats || null,
        domainPackId: state.domainPackId || "",
        workspaceTokens: mergedWorkspaceTokens,
      }).catch((err) => {
        const errIso = new Date().toISOString();
        const msg = String(err?.message || "Job resume failed").slice(0, 1200);
        this.sql.exec("UPDATE jobs SET status = 'error', error = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?", msg, errIso, Date.now(), jobId);
        this.updateDurableRun(resumeRunId, "failed", { error: msg, pausedSlice: "" });
        this.broadcast({ type: "job_error", jobId, threadId, error: msg });
      }).finally(async () => {
        this.activeJobControllers.delete(jobId);
        await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
      });
      if (typeof this.ctx.waitUntil === "function") {
        this.ctx.waitUntil(resumePromise);
      }
      this.broadcast({ type: "job_resumed", jobId, threadId, round: Number(state.round || 0) });
      return { ok: true, job: this.getJob(jobId) };
    },

    async runBackgroundGeminiJob(jobId, body, signal, workspaceTokens = {}) {
      const kind = body.kind === "synthesize" ? "synthesize" : "chat";
      const threadId = String(body.threadId || "").trim();
      const targetNodeId = String(body.targetNodeId || "").trim();
      const primaryModel = String(body.primaryModel || body.model || DEFAULT_PRIMARY_TEXT_MODEL).trim();
      const isAutonomous = Boolean(body.isAutonomous || body.routineId);
      const quotaSummary = this.getQuotaSummary();
      const adaptive = resolveQuotaAdaptiveThinking(
        String(body.thinkingLevel || "HIGH").trim().toUpperCase(),
        quotaSummary,
        { isAutonomous }
      );
      const requestedLevel = adaptive.effectiveRequestedLevel;
      const allowedConnectors = normalizeAllowedConnectors(body.allowedConnectors);
      const fallbackModels = Array.isArray(body.fallbackModels) ? body.fallbackModels : DEFAULT_FALLBACK_TEXT_MODELS;
      const threadRole = resolveRoutineTargetRole(body.threadRole, { defaultRole: "worker", allowSide: true });
      const topicScope = String(body.topicScope || "").trim().slice(0, 120);
      const filterEnabled = body.filterEnabled !== false;
      const initialSources = Array.isArray(body.sources) ? body.sources : [];
      const enableTools = kind === "synthesize"
        ? body.enableTools === true
        : (body.enableTools !== false && threadRole !== "side");
  
      try {
        this.recordQuotaUsage({
          kind: isAutonomous ? "autonomous" : "interactive",
          model: primaryModel,
          routineId: String(body.routineId || ""),
          role: threadRole,
        });
      } catch (_err) { logSwallowed('job-execution:L1782', _err); }
  
      const activePack = this.getActiveDomainPack(body.domainPackId || "");
      let knowledgeGraphContext = "";
      let contents;
      let systemInstruction = "";
      let initialContextIndex = normalizeContextPilotIndex(body.contextIndex || null);
      let workerSleepMatch = null;
      if (body.bypassSleepCache !== true && !isAutonomous && this.sleepCompute?.cancelScheduled) {
        try { this.sleepCompute.cancelScheduled(); } catch (_err) { logSwallowed('job-execution:L1791', _err); }
      }
      if (kind === "synthesize") {
        const promptText = String(body.promptText || "").trim().slice(0, 40000);
        contents = [{ role: "user", parts: [{ text: promptText }] }];
        try {
          const kgCtx = this.kgStore.queryRelevantGraphContext({ query: promptText.slice(0, 300), topicScope, limitEntities: 8, limitEpisodes: 5 });
          knowledgeGraphContext = kgCtx?.contextText || "";
        } catch (_err) { logSwallowed('job-execution:L1799', _err); }
        try {
          const pw = this.selectPrewarmedEvidence({ queryText: promptText.slice(0, 300), topicScope, maxItems: 4 });
          if (pw?.summaryText) {
            knowledgeGraphContext = [knowledgeGraphContext, `### ProAct Pre-Warmed & Verified Evidence\n${pw.summaryText}`]
              .filter(Boolean)
              .join("\n\n");
            this.recordPrewarmCacheHit(pw.matchedKeys || [], "worker_synth_job");
          }
        } catch (_err) { logSwallowed('job-execution:L1808', _err); }
        try {
          if (body.bypassSleepCache !== true && this.sleepCompute) {
            workerSleepMatch = this.sleepCompute.lookupForLiveQuery({
              threadId,
              topicScope,
              queryText: promptText.slice(0, 300),
            });
            if (workerSleepMatch?.promptContextBlock) {
              knowledgeGraphContext = [
                knowledgeGraphContext,
                `### Sleep-Time Pre-Computed Workspace Synthesis & Drafts (arXiv:2504.13171)\n${workerSleepMatch.promptContextBlock}`,
              ]
                .filter(Boolean)
                .join("\n\n");
            }
          }
        } catch (_err) { logSwallowed('job-execution:L1825', _err); }
        systemInstruction = [
          `You are the ${activePack.persona?.coordinatorRoleLabel || "Chief-of-Staff Project Coordinator"} for a ${activePack.name || "curated knowledge"} workspace.`,
          "Synthesize worker outputs into one structured executive brief with prioritized next actions.",
          enableTools ? `\n${buildToolInstructionsSection("coordinator", { activePack })}` : "",
          body.instructions ? `\n### Project Instructions\n${String(body.instructions).slice(0, 8000)}` : "",
          body.projectMemory ? `\n### Shared Project Memory\n${String(body.projectMemory).slice(0, 6000)}` : "",
          knowledgeGraphContext ? `\n### Unified Cross-Session Knowledge Graph\n${knowledgeGraphContext.slice(0, 3200)}` : "",
        ].filter(Boolean).join("\n");
      } else {
        const rawMessages = Array.isArray(body.messages) ? body.messages : (Array.isArray(body.contents) ? body.contents : []);
        const rawLastUserText = [...rawMessages]
          .reverse()
          .find((m) => m && (m.role === "user" || (!m.role && m.text)))
          ?.text
          || [...rawMessages].reverse().find((m) => m?.role === "user")?.parts?.[0]?.text
          || "";
        const budgeted = assembleTokenBudgetedMessages(rawMessages, {
          maxTokens: Number(body.maxContextTokens) || undefined,
          summaryText: String(body.compactionSummary || ""),
          taskQuery: String(rawLastUserText || ""),
          contextIndex: initialContextIndex,
        });
        contents = budgeted.contents;
        initialContextIndex = budgeted.contextIndex || initialContextIndex;
        const lastUserText = [...contents].reverse().find((m) => m.role === "user")?.parts?.[0]?.text || "";
        try {
          const kgCtx = this.kgStore.queryRelevantGraphContext({ query: lastUserText || topicScope, topicScope, limitEntities: 6, limitEpisodes: 5 });
          knowledgeGraphContext = kgCtx?.contextText || "";
        } catch (_err) { logSwallowed('job-execution:L1854', _err); }
        try {
          const pw = this.selectPrewarmedEvidence({ queryText: lastUserText || topicScope, topicScope, maxItems: 4 });
          if (pw?.summaryText) {
            knowledgeGraphContext = [knowledgeGraphContext, `### ProAct Pre-Warmed & Verified Evidence\n${pw.summaryText}`]
              .filter(Boolean)
              .join("\n\n");
            this.recordPrewarmCacheHit(pw.matchedKeys || [], "worker_chat_job");
          }
        } catch (_err) { logSwallowed('job-execution:L1863', _err); }
        try {
          if (body.bypassSleepCache !== true && this.sleepCompute) {
            workerSleepMatch = this.sleepCompute.lookupForLiveQuery({
              threadId,
              topicScope,
              queryText: lastUserText || topicScope,
            });
            if (workerSleepMatch?.promptContextBlock) {
              knowledgeGraphContext = [
                knowledgeGraphContext,
                `### Sleep-Time Pre-Computed Workspace Synthesis & Drafts (arXiv:2504.13171)\n${workerSleepMatch.promptContextBlock}`,
              ]
                .filter(Boolean)
                .join("\n\n");
            }
          }
        } catch (_err) { logSwallowed('job-execution:L1880', _err); }
        if (
          body.bypassSleepCache !== true &&
          !isAutonomous &&
          workerSleepMatch?.canDirectServe &&
          workerSleepMatch?.bestFollowupDraft?.draftAnswer &&
          (body.allowSleepDirectServe === true || workerSleepMatch.bestFollowupDraft.sourceModel !== "deterministic")
        ) {
          try {
            const draft = workerSleepMatch.bestFollowupDraft;
            await this.settleCompletedWorkerJob({
              jobId,
              kind,
              threadId,
              targetNodeId,
              fullText: draft.draftAnswer,
              meta: {
                model: "sleep-time-compute",
                fallbackFrom: "",
                thinkingLevel: "MINIMAL",
                sleepComputeHit: true,
                sleepComputeDirectServe: true,
                sleepComputeSourceModel: String(draft.sourceModel || ""),
                draftId: String(draft.id || ""),
              },
              addedSources: initialSources,
              taintedReasons: [],
            });
            return;
          } finally {
            this.activeJobControllers.delete(jobId);
            await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
          }
        }
        const conflicts = initialSources.length
          ? detectCrossSourceContradictions(initialSources, lastUserText, { ignoreQueryFilter: !lastUserText, maxConflicts: 4 })
          : [];
        systemInstruction = buildTutorSystemInstruction({
          instructions: body.instructions || this.getMeta("instructions", ""),
          projectMemory: body.projectMemory || this.getMeta("projectMemory", ""),
          knowledgeGraphContext,
          sources: initialSources,
          conflicts,
          threadRole,
          preferArtifact: Boolean(body.preferArtifact),
          toolsEnabled: enableTools,
          activePack,
        });
      }
  
      const lastUserIntent = kind === "synthesize"
        ? String(body.promptText || "").trim().slice(0, 1000)
        : (() => {
            const lastU = [...contents].reverse().find((m) => m.role === "user");
            return lastU?.parts?.[0]?.text ? String(lastU.parts[0].text).slice(0, 1000) : "";
          })();
      const rawMcpBundle = enableTools
        ? await this.buildWorkerMcpToolBundleAsync(threadRole, { userIntentText: lastUserIntent, signal })
        : { declarations: [], toolLookup: new Map() };
      const scopedInit = filterToolDeclarationsByScope({
        allowedConnectors,
        kbDeclarations: enableTools ? getKbToolDeclarations() : [],
        workspaceDeclarations: enableTools ? getWorkspaceToolDeclarations({ slotDefs: activePack.workspaceSlots }) : [],
        webDeclarations: enableTools ? getWebRunnerToolDeclarations() : [],
        sandboxDeclarations: enableTools ? getSandboxToolDeclarations() : [],
        mcpBundle: rawMcpBundle,
      });
  
      const maxRounds = clampMaxRunSteps(body.maxRounds ?? (isAutonomous ? 16 : 12));
      const sliceRounds = clampSliceRounds(body.sliceRounds ?? DEFAULT_RUN_SLICE_ROUNDS);
      const sandboxMode = isAutonomous ? "cloud_vm" : normalizeSandboxMode(body.sandboxMode);
      const initialBgProgent = body.progentPolicy && typeof body.progentPolicy === "object"
        ? normalizeProgentPolicy(body.progentPolicy, `run-${jobId}`)
        : deriveInitialProgentPolicy({
            runId: `run-${jobId}`,
            userIntentText: lastUserIntent,
            initialPolicy: body.progentPolicy || null,
            allowedConnectors,
            onViolation: body.progentOnViolation || "",
          });
      const initialBgRac = createInitialRacState({
        runId: `run-${jobId}`,
        sessionId: threadId,
        workspaceId: "default",
        isAutonomous,
      });
      const runId = this.ensureDurableRunForJob({
        jobId,
        threadId,
        kind,
        sandboxMode,
        primaryModel,
        requestedLevel,
        maxSteps: maxRounds,
        sliceRounds,
        progentPolicy: initialBgProgent,
        contextIndex: initialContextIndex,
        racState: initialBgRac,
      });
  
      if (enableTools || scopedInit.allDeclarations.length > 0) {
        try {
          await this.continueWorkerToolLoop({
            jobId,
            runId,
            kind,
            threadId,
            targetNodeId,
            primaryModel,
            fallbackModels,
            requestedLevel,
            workerOffset: Number(body.workerIndex || 0),
            systemInstruction,
            loopContents: { messages: contents, threadRole },
            toolCalls: [],
            traceSteps: [],
            addedSources: [],
            round: 0,
            maxRounds,
            sliceRounds,
            sandboxMode,
            sandboxAutoRun: Boolean(body.sandboxAutoRun),
            sandboxHasOpenTab: Boolean(body.sandboxHasOpenTab),
            preferredRuntime: String(body.preferredRuntime || ""),
            isAutonomous,
            signal,
            topicScope,
            routineId: String(body.routineId || ""),
            enablePlanCache: body.enablePlanCache === true ? true : body.enablePlanCache === false ? false : getStudyRuntimeFeatureDefaults(activePack).enablePlanCache,
            enableFocusTools: body.enableFocusTools === true ? true : body.enableFocusTools === false ? false : body.enableFocusTools === "auto" ? "auto" : getStudyRuntimeFeatureDefaults(activePack).enableFocusTools,
            enableSpeculativeCache: body.enableSpeculativeCache === true ? true : body.enableSpeculativeCache === false ? false : getStudyRuntimeFeatureDefaults(activePack).enableSpeculativeToolCache,
            enableCheckpointElision: body.enableCheckpointElision === true ? true : body.enableCheckpointElision === false ? false : getStudyRuntimeFeatureDefaults(activePack).enableCheckpointElision,
            filterEnabled,
            enableTools,
            allowedConnectors: scopedInit.scope,
            taintedReasons: [],
            progentPolicy: initialBgProgent,
            contextIndex: initialContextIndex,
            racState: initialBgRac,
            compactionMode: String(body.compactionMode || "recap_hybrid"),
            citedSources: initialSources.map((s) => ({ ...s })),
            recentCallSignatures: [],
            domainPackId: activePack.id,
            workspaceTokens,
          });
        } catch (err) {
          const now = Date.now();
          const nowIso = new Date(now).toISOString();
          const rows = this.sql.exec("SELECT status FROM jobs WHERE job_id = ?", jobId).toArray();
          const isCancelled = rows[0]?.status === "cancelled" || signal?.aborted;
          if (!isCancelled) {
            const msg = String(err?.message || "Background Gemini tool job failed").slice(0, 1200);
            this.sql.exec("UPDATE jobs SET status = 'error', error = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?", msg, nowIso, now, jobId);
            this.appendDurableRunStep(runId, { kind: "error", toolName: "run", status: "failed", summary: msg.slice(0, 200) });
            this.updateDurableRun(runId, "failed", { error: msg, pausedSlice: "" });
            const activeRrun = this.sql.exec("SELECT run_id, routine_id FROM routine_runs WHERE job_id = ? ORDER BY started_at_ms DESC LIMIT 1", jobId).toArray()[0];
            if (activeRrun?.run_id) {
              this.settleRoutineRunEntry(activeRrun.run_id, {
                status: "failed",
                finishedAtMs: now,
                summary: msg.slice(0, 200),
                deliveryStatus: "failed",
                error: msg.slice(0, 400),
              }, now);
              this.sql.exec("UPDATE routines SET last_status = 'error', updated_at = ? WHERE id = ?", nowIso, activeRrun.routine_id);
              this.broadcast({ type: "routine_run_settled", routineId: activeRrun.routine_id, runId: activeRrun.run_id });
            }
            this.broadcast({ type: "job_error", jobId, threadId, error: msg });
          } else {
            this.cancelDurableRun(runId);
          }
        } finally {
          this.activeJobControllers.delete(jobId);
          await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
        }
        return;
      }
  
      let fullText = "";
      let lastFlushMs = 0;
      const flushText = (force = false) => {
        const now = Date.now();
        if (!force && now - lastFlushMs < 350) return;
        lastFlushMs = now;
        this.sql.exec(
          "UPDATE jobs SET text = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ? AND status = 'running'",
          fullText.slice(0, MAX_JOB_TEXT_CHARS),
          new Date(now).toISOString(),
          now,
          jobId
        );
        this.touchRunHeartbeat(runId);
      };
  
      try {
        const meta = await streamGeminiJob({
          env: this.env,
          contents,
          systemInstruction,
          primaryModel,
          fallbackModels,
          requestedThinkingLevel: requestedLevel,
          workerOffset: Number(body.workerIndex || 0),
          cooldownTracker: this.cooldownTracker,
          signal,
          onMeta: (m) => {
            const now = Date.now();
            this.sql.exec(
              "UPDATE jobs SET model_used = ?, fallback_from = ?, effective_thinking_level = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
              String(m.model || ""),
              String(m.fallbackFrom || ""),
              String(m.thinkingLevel || ""),
              new Date(now).toISOString(),
              now,
              jobId
            );
            this.updateDurableRun(runId, "running", {
              modelUsed: m.model,
              fallbackFrom: m.fallbackFrom || "",
              effectiveThinkingLevel: m.thinkingLevel || "HIGH",
            });
            this.broadcast({ type: "job_meta", jobId, threadId, meta: m });
          },
          onChunk: (chunk) => {
            if (fullText.length < MAX_JOB_TEXT_CHARS) {
              fullText += chunk.slice(0, MAX_JOB_TEXT_CHARS - fullText.length);
            }
            flushText(false);
            this.broadcast({ type: "job_chunk", jobId, threadId, chunk });
          },
        });
  
        await this.settleCompletedWorkerJob({ jobId, kind, threadId, targetNodeId, fullText, meta, addedSources: [] });
      } catch (err) {
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const rows = this.sql.exec("SELECT status FROM jobs WHERE job_id = ?", jobId).toArray();
        const isCancelled = rows[0]?.status === "cancelled" || signal?.aborted;
        if (!isCancelled) {
          const msg = String(err?.message || "Background Gemini job failed").slice(0, 1200);
          this.sql.exec(
            "UPDATE jobs SET status = 'error', error = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
            msg,
            nowIso,
            now,
            jobId
          );
          this.appendDurableRunStep(runId, { kind: "error", toolName: "run", status: "failed", summary: msg.slice(0, 200) });
          this.updateDurableRun(runId, "failed", { error: msg, pausedSlice: "" });
          const activeRrun = this.sql.exec("SELECT run_id, routine_id FROM routine_runs WHERE job_id = ? ORDER BY started_at_ms DESC LIMIT 1", jobId).toArray()[0];
          if (activeRrun?.run_id) {
            this.settleRoutineRunEntry(activeRrun.run_id, {
              status: "failed",
              finishedAtMs: now,
              summary: msg.slice(0, 200),
              deliveryStatus: "failed",
              error: msg.slice(0, 400),
            }, now);
            this.sql.exec("UPDATE routines SET last_status = 'error', updated_at = ? WHERE id = ?", nowIso, activeRrun.routine_id);
            this.broadcast({ type: "routine_run_settled", routineId: activeRrun.routine_id, runId: activeRrun.run_id });
          }
          this.broadcast({ type: "job_error", jobId, threadId, error: msg });
          this.addNotification({
            kind: "worker_error",
            threadId,
            title: "Background Job Failed",
            body: msg.slice(0, 160),
          });
        } else {
          this.cancelDurableRun(runId);
        }
      } finally {
        this.activeJobControllers.delete(jobId);
        await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
      }
    },

    async appendTracksToVault(newTags, nowIso) {
      if (!newTags?.length) return;
      try {
        const tracksKey = this.getTenantB2Key("workspace/tracks.json");
        const curResp = await callB2Vault(this.env, tracksKey, { method: "GET" });
        let existing = [];
        if (curResp && curResp.ok) {
          const parsed = await curResp.json().catch(() => null);
          if (Array.isArray(parsed?.tracks)) existing = parsed.tracks;
        }
        const seen = new Set(existing.map((e) => e.tag));
        for (const tag of newTags) {
          if (!seen.has(tag)) {
            seen.add(tag);
            existing.unshift({ tag, recordedAt: nowIso });
          }
        }
        const payload = JSON.stringify({ updatedAt: nowIso, tracks: existing.slice(0, 500) });
        await callB2Vault(this.env, tracksKey, {
          method: "PUT",
          body: payload,
          contentType: "application/json; charset=utf-8",
        });
      } catch (_err) { logSwallowed('job-execution:L2180', _err); }
    },

    async runCronDailyBrief() {
      const today = new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
  
      let tracksSummary = "";
      let notesSummary = "";
      let hotCoreExcerpt = "";
  
      try {
        const trResp = await callB2Vault(this.env, this.getTenantB2Key("workspace/tracks.json"), { method: "GET" });
        if (trResp?.ok) {
          const data = await trResp.json().catch(() => null);
          if (Array.isArray(data?.tracks) && data.tracks.length) {
            tracksSummary = data.tracks.slice(0, 12).map((t) => t.tag).join("\n");
          }
        }
      } catch (_err) { logSwallowed('job-execution:L2199', _err); }
  
      try {
        const ntResp = await callB2Vault(this.env, this.getTenantB2Key("workspace/notes.json"), { method: "GET" });
        if (ntResp?.ok) {
          const data = await ntResp.json().catch(() => null);
          if (Array.isArray(data?.notes) && data.notes.length) {
            notesSummary = data.notes
              .slice(0, 8)
              .map((n) => `- [${n.subject || "Study"}] ${n.title}: ${String(n.content || "").slice(0, 240)}`)
              .join("\n");
          }
        }
      } catch (_err) { logSwallowed('job-execution:L2212', _err); }
  
      const warmCronBrief = this.getPrewarmedMorningBrief("all");
      if (!warmCronBrief?.brief) {
        await this.refreshScheduleDigestFromVaultAsync().catch(() => null);
      } else {
        this.recordPrewarmCacheHit(["morning_brief:digest"], "cron_daily_brief");
      }
      let scheduleDigestSummary = "";
      try {
        const sdResp = await callB2Vault(this.env, this.getTenantB2Key("workspace/schedule_digest.json"), { method: "GET" });
        if (sdResp?.ok) {
          const sd = await sdResp.json().catch(() => null);
          if (sd && typeof sd === "object") {
            scheduleDigestSummary = JSON.stringify(sd).slice(0, 2400);
          }
        }
      } catch (_err) { logSwallowed('job-execution:L2229', _err); }
      if (!scheduleDigestSummary) {
        const metaDigest = this.getMeta("scheduleDigestJson", "");
        if (metaDigest) scheduleDigestSummary = metaDigest.slice(0, 2400);
      }
      let prewarmEvidenceBlock = "";
      try {
        const pwSel = this.selectPrewarmedEvidence({ queryText: `morning brief schedule ${today}`, maxItems: 5 });
        if (pwSel?.summaryText) {
          prewarmEvidenceBlock = pwSel.summaryText;
          this.recordPrewarmCacheHit(pwSel.matchedKeys || [], "cron_daily_brief");
        }
      } catch (_err) { logSwallowed('job-execution:L2241', _err); }
  
      try {
        const hcText = await this.fetchWorkerKbText("_ai_bundles/hot-core.md");
        if (hcText) {
          hotCoreExcerpt = hcText.slice(0, 8000);
        }
      } catch (_err) { logSwallowed('job-execution:L2250', _err); }
  
      const promptText = [
        `Generate a concise Scheduled Daily Study Brief for ${today} (SBI PO 2027).`,
        "Focus on recurring traps from recent [TRACK] logs, custom notes, Shared Project Memory, and today's calendar/tasks schedule digest, plus 3 crisp warm-up drills.",
        tracksSummary ? `\n### Recent [TRACK] Mistake Logs\n${tracksSummary}` : "",
        notesSummary ? `\n### Custom Notes\n${notesSummary}` : "",
        scheduleDigestSummary ? `\n### Study Schedule Digest (Google Calendar & Tasks)\n${scheduleDigestSummary}` : "",
        prewarmEvidenceBlock ? `\n### Pre-Warmed & Verified Evidence (ProAct)\n${prewarmEvidenceBlock}` : "",
        hotCoreExcerpt ? `\n### Hot Core Study Context\n${hotCoreExcerpt}` : "",
      ].filter(Boolean).join("\n");
  
      const cronSystem = buildTutorSystemInstruction({
        instructions: this.getMeta("instructions", ""),
        projectMemory: this.getMeta("projectMemory", ""),
        sources: [],
        threadRole: "coordinator",
        preferArtifact: true,
        toolsEnabled: true,
      });
  
      const cronMcp = await this.buildWorkerMcpToolBundleAsync("coordinator", {
        userIntentText: promptText.slice(0, 600),
        includeDiscoveryMetaTool: false,
      });
      const cronReadDecls = [
        ...getKbToolDeclarations(),
        ...cronMcp.declarations.filter((d) => cronMcp.toolLookup.get(d.name)?.accessLevel === "read"),
      ];
      const cronContents = [{ role: "user", parts: [{ text: promptText }] }];
  
      let briefText = "";
      let meta = { model: DEFAULT_PRIMARY_TEXT_MODEL, fallbackFrom: "", thinkingLevel: "HIGH" };
      for (let step = 0; step < 3; step++) {
        const gen = await this.callGeminiGenerateWithTools({
          env: this.env,
          model: DEFAULT_PRIMARY_TEXT_MODEL,
          fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
          requestedLevel: "HIGH",
          contents: cronContents,
          systemInstruction: cronSystem,
          toolDeclarations: cronReadDecls,
        });
        meta = { model: gen.model, fallbackFrom: gen.fallbackFrom, thinkingLevel: gen.thinkingLevel };
        if (gen.functionCalls?.length && step < 2) {
          if (gen.content) cronContents.push(gen.content);
          const respParts = [];
          for (const fc of gen.functionCalls) {
            if (KB_TOOL_NAMES.includes(fc.name)) {
              const out = await this.executeWorkerKbTool(fc.name, fc.args, { defaultIntent: "synth_verify", filterEnabled: true });
              respParts.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: out.toolResult } } });
            } else {
              const entry = cronMcp.toolLookup.get(fc.name);
              if (entry && entry.accessLevel === "read") {
                const out = await this.executeWorkerMcpTool(entry.connectorRow, entry.tool.name, fc.args).catch((e) => ({ isError: true, content: [{ type: "text", text: e.message }] }));
                respParts.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: out } } });
              }
            }
          }
          cronContents.push({ role: "user", parts: respParts });
          continue;
        }
        if (gen.text) {
          briefText = gen.text;
          break;
        }
      }
      if (!briefText) {
        meta = await streamGeminiJob({
          env: this.env,
          contents: cronContents,
          systemInstruction: cronSystem,
          primaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
          fallbackModels: DEFAULT_FALLBACK_TEXT_MODELS,
          requestedThinkingLevel: "HIGH",
          onChunk: (c) => { briefText += c; },
        });
      }
  
      const threadId = `cron-brief-${today}`;
      const uId = makeUid("u");
      const mId = makeUid("m");
      const threadObj = {
        id: threadId,
        title: `Daily Cron Brief (${today})`,
        role: "worker",
        status: "ready_review",
        pinned: true,
        parentId: "thread-coordinator",
        topicScope: "",
        unread: true,
        updatedAt: today,
        activeRootId: uId,
        nodes: [
          { id: uId, parentId: null, role: "user", text: `Scheduled daily brief for ${today}`, activeChildId: mId },
          { id: mId, parentId: uId, role: "model", text: briefText, modelUsed: meta.model, effectiveThinkingLevel: meta.thinkingLevel, activeChildId: "" },
        ],
        sideMessages: [],
      };
  
      this.sql.exec(
        "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, 'worker', 'ready_review', 1, -1, ?, ?) ON CONFLICT(id) DO UPDATE SET status='ready_review', pinned=1, updated_at=excluded.updated_at, data_json=excluded.data_json",
        threadId,
        nowIso,
        JSON.stringify(threadObj)
      );
      this.syncThreadsToStudyChatIndex([threadObj], nowIso);
  
      const revision = this.bumpRevision(nowIso);
      const briefDoc = JSON.stringify({ date: today, generatedAt: nowIso, model: meta.model, briefText });
      await callB2Vault(this.env, this.getTenantB2Key(`workspace/briefs/${today}.json`), {
        method: "PUT",
        body: briefDoc,
        contentType: "application/json; charset=utf-8",
      });
  
      // Also store a daily workspace snapshot in B2
      const snapshotJson = JSON.stringify(this.getFullState());
      await callB2Vault(this.env, this.getTenantB2Key(`workspace/snapshots/${today}.json`), {
        method: "PUT",
        body: snapshotJson,
        contentType: "application/json; charset=utf-8",
      });
  
      this.broadcast({ type: "cron_brief_ready", date: today, threadId, revision });
      this.addNotification({
        kind: "cron_brief",
        threadId,
        title: `Daily Study Brief Ready (${today})`,
        body: "Scheduled Coordinator synthesis finished and saved to workspace & B2.",
      });
  
      return { ok: true, date: today, threadId, revision };
    },

  };
}
