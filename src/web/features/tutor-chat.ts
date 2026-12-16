import {
  appState,
  DATA,
  getActiveDomainPack,
  tutorThreadAbortMap,
} from "../core/state.js";
import { domEl, resolveSiteUrl } from "../core/helpers.js";
import {
  appendTurnPairToThread,
  makeThreadUid,
  parseArtifactsFromResponse,
  parseSlashCommand,
} from "../../lib/project-core.mjs";
import { getOrderedBrowserKeyEntries, loadBrowserKeyPool } from "./keys.js";
import { handleApprovalResolvedEvent } from "./navigation.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getAllWorkspaceArtifacts,
  getRunningThreadIdSet,
  getUnifiedEdgeEndpoints,
  loadCustomArtifacts,
  loadPinnedSourceIds,
  loadProjectInstructions,
  loadProjectMemory,
  loadProjectThreads,
  loadRoleRouting,
  replaceThreadInCache,
  renderTutorHashropeMeta,
  renderTutorRoutingPopover,
  resolveBackgroundJobEndpointBase,
  saveCustomArtifacts,
  saveProjectThreads,
} from "./tutor-storage.js";
import {
  getTutorThreadsState,
  initCodingWorkbenchBindings,
  renderArtifactWorkspace,
  renderTutorAlertsUi,
  renderTutorBatchProgressBar,
  renderTutorConversation,
  renderTutorLibraryHub,
  renderTutorRemindPopover,
  renderTutorSharePopover,
  renderTutorSidebar,
  renderTutorSplitPane,
} from "./tutor-coding.js";

export async function callBrowserGeminiGenerate(opts: {
  keys?: string[];
  requestedLevel?: string;
  contents: any[];
  systemInstruction?: string;
  primaryModel?: string;
}): Promise<{ text: string; model: string; thinkingLevel: string }> {
  const keys = Array.isArray(opts.keys) && opts.keys.length ? opts.keys : loadBrowserKeyPool();
  const entries = getOrderedBrowserKeyEntries(keys);
  const model = opts.primaryModel || "gemini-3.5-flash-lite";
  const level = opts.requestedLevel || "HIGH";
  if (!entries.length) {
    throw new Error("No browser Gemini API keys configured.");
  }
  let lastErr: any = null;
  for (const entry of entries) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(entry.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: opts.contents,
            ...(opts.systemInstruction
              ? { systemInstruction: { parts: [{ text: opts.systemInstruction }] } }
              : {}),
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p?.text || "")
          .join("") || "";
      return { text, model, thinkingLevel: level };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Browser Gemini request failed");
}

export async function streamBrowserGeminiChat(opts: {
  keys?: string[];
  contents: any[];
  systemInstruction?: string;
  requestedLevel?: string;
  primaryModel?: string;
  fallbackModels?: string[];
  onMeta?: (meta: { model?: string; thinkingLevel?: string }) => void;
  onChunk?: (text: string) => void;
}): Promise<{ text: string; model: string; thinkingLevel: string }> {
  const keys = Array.isArray(opts.keys) && opts.keys.length ? opts.keys : loadBrowserKeyPool();
  const res = await callBrowserGeminiGenerate({
    keys,
    contents: opts.contents,
    systemInstruction: opts.systemInstruction,
    requestedLevel: opts.requestedLevel,
    primaryModel: opts.primaryModel || opts.fallbackModels?.[0] || "gemini-3.5-flash-lite",
  });
  opts.onMeta?.({ model: res.model, thinkingLevel: res.thinkingLevel });
  if (res.text) opts.onChunk?.(res.text);
  return res;
}

export async function executeBrowserKbTool(
  toolName: string,
  args: any = {},
  options: any = {}
): Promise<{ toolResult: any; citedSources: any[] }> {
  try {
    let endpoint = "api/project/search";
    let body: any = args;
    if (toolName === "read_pack_section") {
      endpoint = "api/project/pack";
      body = { mode: "pack", ...args };
    } else if (toolName === "read_topic_mastery") {
      endpoint = "api/project/pack";
      body = { mode: "mastery", ...args };
    } else if (toolName === "grep_kb_corpus") {
      endpoint = "api/project/grep";
      body = { ...args };
    } else {
      body = {
        query: args?.query || "",
        topicKey: args?.topicKey || options?.topicScope || "",
        subject: args?.subject || "",
        intent: args?.intent || options?.defaultIntent || "tutor",
        outcomeFilter: args?.outcomeFilter || "",
        topK: args?.topK || 5,
        useVectors: Boolean(options?.useVectors),
        filterEnabled: options?.filterEnabled !== false,
      };
    }
    const resp = await fetch(resolveSiteUrl(endpoint), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      return {
        toolResult: data,
        citedSources: Array.isArray(data?.citedSources) ? data.citedSources : [],
      };
    }
  } catch {}
  return { toolResult: { results: [], ok: false }, citedSources: [] };
}

export function ingestModelOutputs(
  thread: any,
  modelNode: any,
  opts: { finalizeStatus?: boolean } = {}
): void {
  if (!thread || !modelNode) return;
  const parsedArts = parseArtifactsFromResponse(modelNode.text || "", makeThreadUid("art"));
  if (Array.isArray(parsedArts) && parsedArts.length) {
    const existing = loadCustomArtifacts();
    const byId = new Map<string, any>(existing.map((a: any) => [a.id, a]));
    const attachedIds: string[] = Array.isArray(modelNode.artifactIds) ? [...modelNode.artifactIds] : [];
    for (const art of parsedArts) {
      const entry = {
        ...art,
        threadId: thread.id,
        isCustom: true,
        updatedAt: new Date().toISOString(),
      };
      byId.set(entry.id, entry);
      if (!attachedIds.includes(entry.id)) attachedIds.push(entry.id);
    }
    saveCustomArtifacts(Array.from(byId.values()));
    modelNode.artifactIds = attachedIds;
    renderArtifactWorkspace(attachedIds[0]);
  }
  if (opts.finalizeStatus) {
    modelNode.isStreaming = false;
    thread.isStreaming = false;
    thread.updatedAt = new Date().toISOString();
  }
}

export function renderTutorAll(): void {
  renderTutorSidebar();
  renderTutorConversation();
  renderArtifactWorkspace();
  renderTutorBatchProgressBar();
  renderTutorAlertsUi();
  renderTutorHashropeMeta();
  renderTutorRoutingPopover();
  renderTutorSplitPane();
}

export async function pollBackgroundJob(
  threadId: string,
  nodeId: string,
  jobId: string,
  _endpointBase = ""
): Promise<void> {
  if (!jobId) return;
  const base = resolveBackgroundJobEndpointBase(_endpointBase);
  const url = base ? `${base.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}` : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}`);
  try {
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (!resp.ok) return;
    const data = await resp.json().catch(() => ({}));
    const job = data?.job || data;
    const threads = loadProjectThreads();
    const th = threads.find((t: any) => t.id === threadId);
    if (!th) return;
    const node = (th.nodes || []).find((n: any) => n.id === nodeId) || th.nodes?.[th.nodes.length - 1];
    if (node && job?.text) node.text = job.text;
    if (job?.pendingApproval) {
      th.pendingApproval = job.pendingApproval;
      handleApprovalResolvedEvent({ threadId, jobId, pendingApproval: job.pendingApproval });
    }
    if (job?.status === "completed" || job?.status === "failed" || job?.status === "cancelled") {
      if (node) ingestModelOutputs(th, node, { finalizeStatus: true });
    }
    replaceThreadInCache(th);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === th.id) renderTutorConversation();
  } catch {}
}

export async function cancelBackgroundJob(jobId: string, base = ""): Promise<void> {
  if (!jobId) return;
  const endpointBase = resolveBackgroundJobEndpointBase(base);
  const url = endpointBase
    ? `${endpointBase.replace(/\/+$/, "")}/api/project/jobs/${encodeURIComponent(jobId)}/cancel`
    : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}/cancel`);
  await edgeRelayAwareFetch(url, { method: "POST", headers: edgeAuthHeaders() }).catch(() => {});
}

export async function resumePendingBackgroundJobs(opts: { forcePollNow?: boolean } = {}): Promise<void> {
  const threads = loadProjectThreads();
  for (const th of threads) {
    if (th.pendingJobId && opts.forcePollNow) {
      await pollBackgroundJob(th.id, th.pendingNodeId || "", th.pendingJobId, th.bgJobEndpoint || "");
    }
  }
}

export function maybeTriggerDeferredBatchSynthesis(_batchId?: string): void {
  // No-op unless an active synthesis batch finished all workers.
}

export async function executeThreadTurn(
  threadId: string,
  opts: {
    prompt?: string;
    userText?: string;
    mode?: string;
    topicScope?: string;
    topicScopeOverride?: string;
    titleOverride?: string;
    preferArtifact?: boolean;
    preferArtifactOverride?: boolean;
    enableToolsOverride?: boolean;
    backgroundOverride?: boolean;
    role?: string;
  } = {}
): Promise<void> {
  const { threads } = getTutorThreadsState();
  const thread = threads.find((t: any) => t.id === threadId) || threads[0];
  if (!thread) return;
  const userText = String(opts.userText || opts.prompt || "").trim();
  if (!userText) return;
  if (opts.titleOverride) thread.title = String(opts.titleOverride);

  const pair = appendTurnPairToThread(thread, {
    userText,
    modelText: "",
    isStreaming: true,
  });
  const modelNode = pair.modelNode || pair;
  thread.isStreaming = true;
  replaceThreadInCache(thread);
  renderTutorSidebar();
  if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();

  const sendBtn = domEl("tutorSendBtn");
  const stopBtn = domEl("tutorStopBtn");
  sendBtn?.classList.add("hidden");
  stopBtn?.classList.remove("hidden");

  const ctrl = new AbortController();
  tutorThreadAbortMap.set(thread.id, ctrl);

  try {
    const pack = getActiveDomainPack();
    const role = opts.role || thread.role || (thread.role === "coordinator" || thread.isCoordinator ? "coordinator" : "worker");
    const routing = loadRoleRouting();
    const routeCfg = routing?.[role] || routing?.coordinator || {};
    const body = {
      threadId: thread.id,
      threadTitle: thread.title,
      role,
      mode: opts.mode || "append",
      topicScope: opts.topicScopeOverride ?? opts.topicScope ?? thread.topicScope ?? "",
      preferArtifact: Boolean(
        opts.preferArtifactOverride ?? opts.preferArtifact ?? (domEl("tutorArtifactModeCheck") as HTMLInputElement | null)?.checked
      ),
      enableTools: Boolean(
        opts.enableToolsOverride ?? ((domEl("tutorToolsCheck") as HTMLInputElement | null)?.checked !== false)
      ),
      background: Boolean(opts.backgroundOverride),
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      pinnedIds: Array.from(loadPinnedSourceIds()),
      primaryModel: routeCfg.model || "gemini-4-hydrogen",
      thinkingLevel: routeCfg.thinkingLevel || (domEl("tutorDepthSelect") as HTMLSelectElement | null)?.value || "HIGH",
      domainPackId: pack?.id || "",
      contents: [{ role: "user", parts: [{ text: userText }] }],
    };

    const resp = await fetch(resolveSiteUrl("api/project/chat"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    if (!resp.ok || !resp.body) {
      const browserKeys = loadBrowserKeyPool();
      if (browserKeys.length > 0) {
        const gen = await callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: [{ role: "user", parts: [{ text: userText }] }],
          systemInstruction: loadProjectInstructions(),
          primaryModel: "gemini-3.5-flash-lite",
        });
        modelNode.text = gen.text;
        modelNode.model = gen.model;
      } else {
        const errData = await resp.json().catch(() => ({}));
        modelNode.text = errData?.error || `Server AI unavailable (HTTP ${resp.status}). Add a Gemini API key in Keys tab or configure GEMINI_API_KEY.`;
      }
      ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
      replaceThreadInCache(thread);
      renderTutorAll();
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let fullText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === "[DONE]") continue;
        try {
          const evt = JSON.parse(jsonStr);
          if (evt.meta?.model) modelNode.model = evt.meta.model;
          if (evt.chunk) {
            fullText += String(evt.chunk);
            modelNode.text = fullText;
            if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
          }
          if (evt.error) {
            fullText += `\n\nError: ${evt.error}`;
            modelNode.text = fullText;
          }
        } catch {}
      }
    }
    ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
    replaceThreadInCache(thread);
    renderTutorAll();
  } catch (err: any) {
    if (err?.name !== "AbortError") {
      modelNode.text = modelNode.text || `Request failed: ${err?.message || "network error"}`;
    }
    ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
    replaceThreadInCache(thread);
    renderTutorAll();
  } finally {
    tutorThreadAbortMap.delete(thread.id);
    const anyRun = getRunningThreadIdSet().size > 0;
    sendBtn?.classList.toggle("hidden", anyRun);
    stopBtn?.classList.toggle("hidden", !anyRun);
  }
}

export function initTutorBindings(): void {
  if (typeof document === "undefined") return;
  initCodingWorkbenchBindings();

  const sendBtn = domEl("tutorSendBtn");
  const stopBtn = domEl("tutorStopBtn");
  const inputBox = domEl("tutorInputBox") as HTMLTextAreaElement | null;

  const submit = async () => {
    const raw = String(inputBox?.value || "").trim();
    if (!raw) return;
    const slash = parseSlashCommand(raw);
    if (slash?.cmd === "btw") {
      appState.tutorSideOpen = true;
      domEl("tutorSideDrawer")?.classList.remove("hidden");
      const sideInp = domEl("tutorSideInput") as HTMLInputElement | null;
      if (sideInp) {
        sideInp.value = slash.rest || "";
        sideInp.focus();
      }
      if (inputBox) inputBox.value = "";
      return;
    }
    if (slash?.cmd === "dispatch") {
      appState.tutorBatchOpen = true;
      domEl("tutorBatchPanel")?.classList.remove("hidden");
      const bInp = domEl("tutorBatchInput") as HTMLTextAreaElement | null;
      if (bInp && slash.rest) bInp.value = slash.rest;
      if (inputBox) inputBox.value = "";
      return;
    }
    if (inputBox) inputBox.value = "";
    const { activeId } = getTutorThreadsState();
    await executeThreadTurn(activeId, { prompt: raw });
  };

  if (sendBtn && !sendBtn.dataset.bound) {
    sendBtn.dataset.bound = "1";
    sendBtn.addEventListener("click", () => void submit());
  }
  if (stopBtn && !stopBtn.dataset.bound) {
    stopBtn.dataset.bound = "1";
    stopBtn.addEventListener("click", () => {
      const { activeId } = getTutorThreadsState();
      const ctrl = tutorThreadAbortMap.get(activeId);
      if (ctrl) ctrl.abort();
    });
  }
  if (inputBox && !inputBox.dataset.bound) {
    inputBox.dataset.bound = "1";
    inputBox.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void submit();
      }
    });
  }

  domEl("tutorNewThreadBtn")?.addEventListener("click", () => {
    const threads = loadProjectThreads();
    const id = makeThreadUid("worker");
    threads.push({
      id,
      title: `Worker ${threads.length}`,
      role: "worker",
      isCoordinator: false,
      nodes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    saveProjectThreads(threads, id);
    renderTutorAll();
  });

  domEl("tutorRoutingBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = !appState.tutorRoutingOpen;
    domEl("tutorRoutingPopover")?.classList.toggle("hidden", !appState.tutorRoutingOpen);
    renderTutorRoutingPopover();
  });
  domEl("tutorRoutingCloseBtn")?.addEventListener("click", () => {
    appState.tutorRoutingOpen = false;
    domEl("tutorRoutingPopover")?.classList.add("hidden");
  });

  domEl("tutorLibraryBtn")?.addEventListener("click", () => {
    appState.tutorLibraryOpen = !appState.tutorLibraryOpen;
    renderTutorLibraryHub();
  });
  domEl("tutorLibraryCloseBtn")?.addEventListener("click", () => {
    appState.tutorLibraryOpen = false;
    renderTutorLibraryHub();
  });

  domEl("tutorHashropeMetaBtn")?.addEventListener("click", () => {
    appState.tutorHashropeOpen = !appState.tutorHashropeOpen;
    domEl("tutorHashropePopover")?.classList.toggle("hidden", !appState.tutorHashropeOpen);
    renderTutorHashropeMeta();
  });
  domEl("tutorHashropeCloseBtn")?.addEventListener("click", () => {
    appState.tutorHashropeOpen = false;
    domEl("tutorHashropePopover")?.classList.add("hidden");
  });

  domEl("tutorNotifBtn")?.addEventListener("click", () => {
    appState.tutorNotifOpen = !appState.tutorNotifOpen;
    renderTutorAlertsUi();
  });
  domEl("tutorNotifCloseBtn")?.addEventListener("click", () => {
    appState.tutorNotifOpen = false;
    renderTutorAlertsUi();
  });

  domEl("tutorRemindCloseBtn")?.addEventListener("click", () => {
    appState.tutorRemindOpen = false;
    renderTutorRemindPopover();
  });
  domEl("tutorShareCloseBtn")?.addEventListener("click", () => {
    appState.tutorShareOpen = false;
    renderTutorSharePopover();
  });

  domEl("tutorSplitToggleBtn")?.addEventListener("click", () => {
    appState.tutorSplitOpen = !appState.tutorSplitOpen;
    renderTutorSplitPane();
  });
  domEl("tutorSplitCloseBtn")?.addEventListener("click", () => {
    appState.tutorSplitOpen = false;
    renderTutorSplitPane();
  });

  domEl("tutorActionsMoreBtn")?.addEventListener("click", (e: Event) => {
    e.stopPropagation();
    appState.tutorActionsMoreOpen = !appState.tutorActionsMoreOpen;
    domEl("tutorActionsMoreMenu")?.classList.toggle("hidden", !appState.tutorActionsMoreOpen);
  });

  ["Preview", "Source", "Runner", "Code"].forEach(label => {
    domEl(`artMode${label}Btn`)?.addEventListener("click", () => {
      appState.tutorArtifactMode = label.toLowerCase();
      renderArtifactWorkspace();
    });
  });

  domEl("tutorBackToCoordBtn")?.addEventListener("click", () => {
    const threads = loadProjectThreads();
    const coord = threads.find((t: any) => t.role === "coordinator" || t.isCoordinator) || threads[0];
    if (coord) {
      saveProjectThreads(threads, coord.id);
      renderTutorAll();
    }
  });

  domEl("tutorOpenBatchBtn")?.addEventListener("click", () => {
    appState.tutorBatchOpen = true;
    domEl("tutorBatchPanel")?.classList.remove("hidden");
  });
  domEl("tutorCloseBatchBtn")?.addEventListener("click", () => {
    appState.tutorBatchOpen = false;
    domEl("tutorBatchPanel")?.classList.add("hidden");
  });
  domEl("tutorSlashBtwBtn")?.addEventListener("click", () => {
    appState.tutorSideOpen = !appState.tutorSideOpen;
    domEl("tutorSideDrawer")?.classList.toggle("hidden", !appState.tutorSideOpen);
  });
  domEl("tutorCloseSideBtn")?.addEventListener("click", () => {
    appState.tutorSideOpen = false;
    domEl("tutorSideDrawer")?.classList.add("hidden");
  });
  domEl("tutorSlashDispatchBtn")?.addEventListener("click", () => {
    appState.tutorBatchOpen = true;
    domEl("tutorBatchPanel")?.classList.remove("hidden");
  });

  const scopeSel = domEl("tutorTopicScope") as HTMLSelectElement | null;
  if (scopeSel && scopeSel.options.length <= 1) {
    const topics = Array.isArray(DATA?.topics) ? DATA.topics : [];
    for (const t of topics) {
      const key = t?.topic_key || t?.topicKey || t?.key;
      if (!key) continue;
      const opt = document.createElement("option");
      opt.value = String(key);
      opt.textContent = String(t.title || t.topic || key);
      scopeSel.appendChild(opt);
    }
  }

  renderTutorAll();
}
