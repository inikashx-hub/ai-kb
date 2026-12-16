import { escapeHtml } from "../../lib/studio-core.mjs";
import { edgeAuthHeaders, edgeRelayAwareFetch, getUnifiedEdgeEndpoints } from "./tutor-storage.js";

export interface ApprovalUiTransientState {
  editing?: boolean;
  showDetails?: boolean;
  draftArgsText?: string;
  submitting?: boolean;
  activeChoiceId?: string;
  errorMsg?: string;
  staleStateError?: string;
  staleDetails?: { pendingEpoch?: string; currentEpoch?: string } | null;
  enrollmentRequired?: boolean;
}

export interface NormalizedApprovalDescriptor {
  threadId: string;
  jobId: string;
  approvalId: string;
  kind: string;
  category: string;
  title: string;
  question: string;
  detail: string;
  toolName: string;
  serverName: string;
  runtime: string;
  isTakeover: boolean;
  isResumablePause: boolean;
  isClarificationOnly: boolean;
  isPreferenceChoice: boolean;
  choiceOptions: Array<{
    id: string;
    label: string;
    description: string;
    argsPatch?: Record<string, any> | null;
    isDefault?: boolean;
  }>;
  textOptions: string[];
  args: Record<string, any>;
  previewArgs: Record<string, any>;
  previewReceipt: Record<string, any> | null;
  diffSummary: string;
  target: string;
  recipients: string[];
  argDigestSha256: string;
  commitDigestSha256: string;
  externalStateEpoch: string;
  requiresPasskey: boolean;
  passkeyEnrollmentRequired: boolean;
  tainted: boolean;
  taintReasons: string[];
  taintSuspendedReason: string;
  dlpWarning: string;
  hardBlocked: boolean;
  hardBlockCategoryLabel: string;
  hardBlockReason: string;
  prohibitedFinancialRail: string;
  prohibitedRailReason: string;
  unconditionalBlock: boolean;
  paymentIntent: Record<string, any> | null;
  progentReauth: boolean;
  progentViolation: string;
  requiresEndorsement: boolean;
  requiresDeclassification: boolean;
  capabilityChips: Array<{ label: string; tone: "" | "risk-medium" | "risk-high" | "risk-critical" }>;
  sessionId: string;
  url: string;
}

const transientApprovalState = new Map<string, ApprovalUiTransientState>();

export function getApprovalTransientKey(threadId: string, approvalId = ""): string {
  return `${String(threadId || "")}::${String(approvalId || "pending")}`;
}

export function getApprovalTransientState(threadId: string, approvalId = ""): ApprovalUiTransientState {
  const key = getApprovalTransientKey(threadId, approvalId);
  return transientApprovalState.get(key) || {};
}

export function setApprovalTransientState(
  threadId: string,
  approvalId = "",
  patch: Partial<ApprovalUiTransientState> | null
): void {
  const key = getApprovalTransientKey(threadId, approvalId);
  if (patch === null) {
    transientApprovalState.delete(key);
    return;
  }
  const prev = transientApprovalState.get(key) || {};
  transientApprovalState.set(key, { ...prev, ...patch });
}

function shortHex(val: string, len = 10): string {
  const clean = String(val || "").trim();
  if (!clean) return "";
  return clean.length > len ? clean.slice(0, len) : clean;
}

function formatJsonPretty(obj: any): string {
  try {
    return JSON.stringify(obj && typeof obj === "object" ? obj : {}, null, 2);
  } catch {
    return "{}";
  }
}

export function normalizeApprovalDescriptor(
  thread: any,
  approvalOverride?: any,
  clarOverride?: any
): NormalizedApprovalDescriptor | null {
  const clar = clarOverride || (thread?.clarification && typeof thread.clarification === "object" ? thread.clarification : null);
  const act =
    approvalOverride ||
    (thread?.pendingApproval && typeof thread.pendingApproval === "object" ? thread.pendingApproval : null) ||
    (clar?.pendingToolAction && typeof clar.pendingToolAction === "object" ? clar.pendingToolAction : null);

  if (!act && !clar) return null;

  const threadId = String(thread?.id || "");
  const jobId = String(act?.jobId || clar?.jobId || thread?.bgJobId || "");
  const approvalId = String(act?.approvalId || "");
  const rawKind = String(act?.kind || clar?.kind || (act ? "mcp_write_approval" : "clarification"));
  const category = String(act?.category || clar?.approvalCategory || "");

  const isTakeover = rawKind === "browser_takeover" || category === "browser_takeover";
  const isResumablePause = rawKind === "paused_resumable";

  const rawChoices = Array.isArray(act?.choiceOptions) && act.choiceOptions.length
    ? act.choiceOptions
    : Array.isArray(clar?.choiceOptions)
      ? clar.choiceOptions
      : [];

  const choiceOptions = rawChoices
    .filter((o: any) => o && (o.id || o.label))
    .slice(0, 6)
    .map((o: any) => ({
      id: String(o.id || o.label || "").trim(),
      label: String(o.label || o.id || "").trim(),
      description: String(o.description || "").trim(),
      argsPatch: o.argsPatch && typeof o.argsPatch === "object" && !Array.isArray(o.argsPatch) ? o.argsPatch : null,
      isDefault: Boolean(o.isDefault),
    }));

  const isPreferenceChoice = Boolean(
    rawKind === "preference_choice" ||
      act?.kind === "preference_choice" ||
      clar?.kind === "preference_choice" ||
      choiceOptions.length >= 2
  );

  const isClarificationOnly = Boolean(!act && !isTakeover && !isResumablePause && !isPreferenceChoice);
  const textOptions = Array.isArray(clar?.options)
    ? clar.options.map((x: any) => String(x || "").trim()).filter(Boolean)
    : [];

  const toolName = String(act?.toolName || act?.rawToolName || act?.previewReceipt?.toolName || "");
  const serverName = String(act?.serverName || act?.serverId || "");
  const previewReceipt = act?.previewReceipt && typeof act.previewReceipt === "object" ? act.previewReceipt : null;
  const args = act?.args && typeof act.args === "object" && !Array.isArray(act.args) ? act.args : {};
  const previewArgs =
    previewReceipt?.previewArgs && typeof previewReceipt.previewArgs === "object" ? previewReceipt.previewArgs : args;

  const argDigestSha256 = String(act?.argDigestSha256 || previewReceipt?.argDigestSha256 || "");
  const commitDigestSha256 = String(act?.commitDigestSha256 || previewReceipt?.commitDigestSha256 || "");
  const externalStateEpoch = String(act?.externalStateEpoch || previewReceipt?.externalStateEpoch || "");
  const diffSummary = String(previewReceipt?.diffSummary || act?.summary || act?.detail || clar?.detail || "");
  const target = String(previewReceipt?.target || "");
  const recipients = Array.isArray(previewReceipt?.recipients)
    ? previewReceipt.recipients.map((r: any) => String(r || "").trim()).filter(Boolean)
    : [];

  const requiresPasskey = Boolean(
    previewReceipt?.requiresPasskey ??
      (act?.requiresPasskey ||
        act?.hardBlocked ||
        act?.tainted ||
        act?.requiresEndorsement ||
        act?.requiresDeclassification ||
        act?.progentReauth ||
        Boolean(act?.paymentIntent) ||
        category === "credential_injection")
  );

  const chipList: Array<{ label: string; tone: "" | "risk-medium" | "risk-high" | "risk-critical" }> = [];
  if (act?.riskLevel) {
    const r = String(act.riskLevel).toLowerCase();
    chipList.push({
      label: `Risk: ${r.toUpperCase()}`,
      tone: r === "critical" ? "risk-critical" : r === "high" ? "risk-high" : r === "medium" ? "risk-medium" : "",
    });
  }
  const effects = Array.isArray(act?.effectClasses) ? act.effectClasses : [];
  if (effects.length) {
    chipList.push({
      label: `Effects: ${effects.slice(0, 3).join(", ")}`,
      tone: effects.some((e: string) => /payment|credential|delete|external/i.test(e)) ? "risk-high" : "risk-medium",
    });
  }
  if (act?.requiresEndorsement) {
    chipList.push({ label: "Fides Endorsement", tone: "risk-high" });
  }
  if (act?.requiresDeclassification) {
    chipList.push({ label: "Fides Declassification", tone: "risk-high" });
  }
  if (act?.progentReauth) {
    chipList.push({
      label: `Progent Re-auth${act?.progentViolation ? ` (${act.progentViolation})` : ""}`,
      tone: "risk-critical",
    });
  }
  if (act?.hardBlocked) {
    chipList.push({
      label: act?.hardBlockCategoryLabel || "Hard Guardrail",
      tone: "risk-critical",
    });
  }
  const v = act?.verdicts || previewReceipt?.verdicts;
  if (v && typeof v === "object") {
    if (v.camelCapCount && Number(v.camelCapCount) > 0) {
      chipList.push({ label: `CaMeL ($cap ×${Number(v.camelCapCount)})`, tone: "risk-medium" });
    }
    if (v.libosDecision && String(v.libosDecision).toLowerCase() !== "allow") {
      chipList.push({ label: `LibOS: ${String(v.libosDecision)}`, tone: "risk-medium" });
    }
  }

  const title = isTakeover
    ? "Privacy Browser Takeover Required"
    : isResumablePause
      ? "Run Paused at Checkpoint"
      : isPreferenceChoice
        ? String(act?.title || clar?.question || `Choose how to run ${toolName || "this action"}`)
        : String(act?.title || (toolName ? `Approve ${toolName}` : clar?.question || "Action Approval Required"));

  const question = String(clar?.question || act?.question || title);
  const detail = String(clar?.detail || act?.detail || act?.summary || "");

  return {
    threadId,
    jobId,
    approvalId,
    kind: rawKind,
    category,
    title,
    question,
    detail,
    toolName,
    serverName,
    runtime: String(act?.runtime || "express"),
    isTakeover,
    isResumablePause,
    isClarificationOnly,
    isPreferenceChoice,
    choiceOptions,
    textOptions,
    args,
    previewArgs,
    previewReceipt,
    diffSummary,
    target,
    recipients,
    argDigestSha256,
    commitDigestSha256,
    externalStateEpoch,
    requiresPasskey,
    passkeyEnrollmentRequired: Boolean(act?.passkeyEnrollmentRequired),
    tainted: Boolean(act?.tainted),
    taintReasons: Array.isArray(act?.taintReasons) ? act.taintReasons.map((x: any) => String(x || "")) : [],
    taintSuspendedReason: String(act?.taintSuspendedReason || ""),
    dlpWarning: String(act?.dlpWarning || ""),
    hardBlocked: Boolean(act?.hardBlocked),
    hardBlockCategoryLabel: String(act?.hardBlockCategoryLabel || ""),
    hardBlockReason: String(act?.hardBlockReason || ""),
    prohibitedFinancialRail: String(act?.prohibitedFinancialRail || ""),
    prohibitedRailReason: String(act?.prohibitedRailReason || ""),
    unconditionalBlock: Boolean(act?.unconditionalBlock),
    paymentIntent: act?.paymentIntent && typeof act.paymentIntent === "object" ? act.paymentIntent : null,
    progentReauth: Boolean(act?.progentReauth),
    progentViolation: String(act?.progentViolation || ""),
    requiresEndorsement: Boolean(act?.requiresEndorsement),
    requiresDeclassification: Boolean(act?.requiresDeclassification),
    capabilityChips: chipList,
    sessionId: String(act?.sessionId || act?.browserSessionId || clar?.sessionId || ""),
    url: String(act?.url || clar?.url || ""),
  };
}

export function buildToolApprovalCardHtml(
  thread: any,
  opts: { uiState?: ApprovalUiTransientState; focusedApprovalId?: string } = {}
): string {
  const desc = normalizeApprovalDescriptor(thread);
  if (!desc) return "";

  const ui = opts.uiState || getApprovalTransientState(desc.threadId, desc.approvalId);
  const isFocused = Boolean(opts.focusedApprovalId && desc.approvalId && opts.focusedApprovalId === desc.approvalId);

  if (desc.isTakeover) {
    return `
      <div class="tutor-mcp-approval-box" data-appr-card data-thread-id="${escapeHtml(desc.threadId)}" data-job-id="${escapeHtml(desc.jobId)}" data-session-id="${escapeHtml(desc.sessionId)}">
        <div class="tutor-wait-question">${escapeHtml(desc.question)}</div>
        ${desc.detail ? `<div class="meta">${escapeHtml(desc.detail)}</div>` : ""}
        <div class="tutor-mcp-approval-actions">
          <button type="button" class="primary-btn" data-appr-action="open-takeover" data-session-id="${escapeHtml(desc.sessionId)}">Open Privacy Browser</button>
          ${desc.jobId && desc.approvalId ? `<button type="button" class="rec-btn" data-appr-action="deny">Cancel</button>` : ""}
        </div>
      </div>
    `;
  }

  if (desc.isResumablePause) {
    return `
      <div class="tutor-mcp-approval-box" data-appr-card data-thread-id="${escapeHtml(desc.threadId)}" data-job-id="${escapeHtml(desc.jobId)}">
        <div class="tutor-wait-question">${escapeHtml(desc.question)}</div>
        ${desc.detail ? `<div class="meta">${escapeHtml(desc.detail)}</div>` : ""}
        <div class="tutor-mcp-approval-actions">
          <button type="button" class="primary-btn" data-appr-action="resume-job" ${ui.submitting ? "disabled" : ""}>${ui.submitting ? "Resuming..." : "Resume Run"}</button>
        </div>
        ${ui.errorMsg ? `<div class="err-txt">${escapeHtml(ui.errorMsg)}</div>` : ""}
      </div>
    `;
  }

  if (desc.isClarificationOnly) {
    return `
      <div class="tutor-mcp-approval-box" data-appr-card data-thread-id="${escapeHtml(desc.threadId)}">
        <div class="tutor-wait-question">${escapeHtml(desc.question)}</div>
        ${desc.detail ? `<div class="meta">${escapeHtml(desc.detail)}</div>` : ""}
        ${
          desc.textOptions.length
            ? `<div class="tutor-wait-options">${desc.textOptions
                .map(
                  o =>
                    `<button type="button" class="tutor-wait-opt-btn opt-btn" data-appr-action="clarify-opt" data-clarify-val="${escapeHtml(o)}">${escapeHtml(o)}</button>`
                )
                .join("")}</div>`
            : ""
        }
        <div class="tutor-wait-input-row">
          <input type="text" class="tutor-wait-input" data-appr-clarify-input placeholder="Reply to worker..." aria-label="Reply to worker clarification" />
          <button type="button" class="primary-btn" data-appr-action="clarify-send">Send</button>
        </div>
      </div>
    `;
  }

  const argsPretty = typeof ui.draftArgsText === "string" ? ui.draftArgsText : formatJsonPretty(desc.previewArgs);
  const showFullReceipt = Boolean(!desc.isPreferenceChoice || ui.showDetails || ui.editing || ui.staleStateError || ui.enrollmentRequired);
  const enrollNeeded = Boolean(desc.passkeyEnrollmentRequired || ui.enrollmentRequired);

  const previewMetaBits: string[] = [];
  if (desc.toolName) previewMetaBits.push(desc.toolName);
  if (desc.serverName) previewMetaBits.push(desc.serverName);
  if (desc.runtime) previewMetaBits.push(desc.runtime === "worker" ? "Cloudflare Worker" : "Server");
  if (desc.target) previewMetaBits.push(`Target: ${desc.target}`);
  if (desc.recipients.length) previewMetaBits.push(`To: ${desc.recipients.join(", ")}`);

  const digestBadges: string[] = [];
  if (desc.argDigestSha256) {
    digestBadges.push(`<span class="action-digest-badge" title="Argument digest ${escapeHtml(desc.argDigestSha256)}">arg:${escapeHtml(shortHex(desc.argDigestSha256, 10))}</span>`);
  }
  if (desc.commitDigestSha256) {
    digestBadges.push(`<span class="action-digest-badge" title="Preview commit digest ${escapeHtml(desc.commitDigestSha256)}">commit:${escapeHtml(shortHex(desc.commitDigestSha256, 10))}</span>`);
  }
  if (desc.externalStateEpoch) {
    digestBadges.push(`<span class="action-digest-badge" title="External state epoch ${escapeHtml(desc.externalStateEpoch)}">epoch:${escapeHtml(shortHex(desc.externalStateEpoch, 14))}</span>`);
  }

  const chipsHtml = desc.capabilityChips.length
    ? `<div class="action-card-capabilities">${desc.capabilityChips
        .map(c => `<span class="action-cap-chip ${c.tone}">${escapeHtml(c.label)}</span>`)
        .join("")}</div>`
    : "";

  const paymentHtml = desc.paymentIntent
    ? `
      <div class="payment-intent-panel">
        <div class="payment-intent-head">
          <strong>Payment Intent Summary</strong>
          ${desc.paymentIntent.rail ? `<span class="meta-tag warn">${escapeHtml(String(desc.paymentIntent.rail))}</span>` : ""}
        </div>
        <div class="payment-intent-grid">
          <div><span class="payment-intent-k">Amount</span><span class="payment-intent-v tabular">${escapeHtml(String(desc.paymentIntent.amount ?? desc.paymentIntent.formattedAmount ?? "—"))} ${escapeHtml(String(desc.paymentIntent.currency || ""))}</span></div>
          <div><span class="payment-intent-k">Recipient</span><span class="payment-intent-v">${escapeHtml(String(desc.paymentIntent.recipient || desc.paymentIntent.payee || "—"))}</span></div>
        </div>
      </div>
    `
    : "";

  const staleHtml = ui.staleStateError
    ? `
      <div class="action-taint-banner" data-stale-banner>
        <strong>External Workspace State Changed:</strong> ${escapeHtml(ui.staleStateError)}
        <div class="meta" style="margin-top:4px;color:inherit;">Review the latest state before confirming execution against updated context.</div>
      </div>
    `
    : "";

  const primaryApproveLabel = ui.submitting
    ? "Submitting..."
    : ui.staleStateError
      ? "Confirm Stale State & Commit"
      : desc.requiresPasskey
        ? "Sign with Passkey & Commit"
        : "Approve & Commit";

  return `
    <div class="tutor-mcp-approval-box${isFocused ? " focused-approval" : ""}" data-appr-card data-thread-id="${escapeHtml(desc.threadId)}" data-job-id="${escapeHtml(desc.jobId)}" data-approval-id="${escapeHtml(desc.approvalId)}">
      <div class="tutor-wait-question">
        ${desc.isPreferenceChoice ? `<span class="meta-tag accent" style="margin-right:6px;">Choice Needed</span>` : `<span class="meta-tag warn" style="margin-right:6px;">Preview Receipt</span>`}
        ${escapeHtml(desc.isPreferenceChoice ? desc.question : desc.title)}
      </div>

      ${desc.diffSummary ? `<div class="meta">${escapeHtml(desc.diffSummary)}</div>` : ""}
      ${previewMetaBits.length ? `<div class="tutor-mcp-approval-meta">${previewMetaBits.map(b => `<span>${escapeHtml(b)}</span>`).join("<span>·</span>")}</div>` : ""}

      ${
        desc.isPreferenceChoice && desc.choiceOptions.length
          ? `<div class="tutor-wait-options" role="group" aria-label="Choose option">
              ${desc.choiceOptions
                .map(
                  opt => `
                    <button type="button" class="tutor-wait-opt-btn opt-btn" data-appr-action="select-choice" data-choice-id="${escapeHtml(opt.id)}" ${ui.submitting ? "disabled" : ""}>
                      <strong>${escapeHtml(opt.label)}</strong>
                      ${opt.description ? `<div class="meta" style="margin-top:2px;">${escapeHtml(opt.description)}</div>` : ""}
                    </button>
                  `
                )
                .join("")}
            </div>`
          : ""
      }

      ${chipsHtml}

      ${
        digestBadges.length || desc.requiresPasskey
          ? `<div class="action-digest-row">
              <span class="action-digest-label">Commit Receipt</span>
              ${digestBadges.join("")}
              ${ui.editing ? `<span class="action-digest-edited">Editing args (re-hashes on commit)</span>` : ""}
              ${desc.requiresPasskey ? `<span class="action-passkey-note">Passkey Required</span>` : ""}
            </div>`
          : ""
      }

      ${
        desc.tainted || desc.taintSuspendedReason
          ? `<div class="action-taint-banner"><strong>Untrusted Context Taint:</strong> ${escapeHtml(desc.taintSuspendedReason || desc.taintReasons.join("; ") || "Turn contains untrusted external input.")}</div>`
          : ""
      }
      ${
        desc.dlpWarning
          ? `<div class="tutor-dlp-warning-box"><strong>Sensitive Data Check:</strong> ${escapeHtml(desc.dlpWarning)}</div>`
          : ""
      }
      ${
        desc.prohibitedFinancialRail || desc.unconditionalBlock
          ? `<div class="prohibited-rail-banner"><strong>Blocked Action:</strong> ${escapeHtml(desc.prohibitedRailReason || desc.hardBlockReason || "This action is blocked by workspace financial/security rails.")}</div>`
          : ""
      }
      ${
        enrollNeeded
          ? `<div class="action-passkey-enroll-banner"><strong>Passkey Required:</strong> Register a passkey in Sign In to authorize high-impact or tainted actions. <button type="button" class="batch-btn" data-appr-action="open-auth" style="margin-left:8px;">Open Passkey Setup</button></div>`
          : ""
      }
      ${paymentHtml}
      ${staleHtml}

      ${
        showFullReceipt
          ? ui.editing
            ? `<textarea class="tutor-mcp-approval-editor" rows="5" data-appr-args-editor aria-label="Edit tool arguments JSON">${escapeHtml(argsPretty)}</textarea>`
            : `<pre class="tutor-mcp-approval-args"><code>${escapeHtml(argsPretty)}</code></pre>`
          : ""
      }

      ${ui.errorMsg ? `<div class="err-txt">${escapeHtml(ui.errorMsg)}</div>` : ""}

      <div class="tutor-mcp-approval-actions">
        ${
          !desc.isPreferenceChoice && !desc.unconditionalBlock
            ? `<button type="button" class="good-btn" data-appr-action="${ui.staleStateError ? "confirm-stale" : "approve"}" ${ui.submitting ? "disabled" : ""}>${escapeHtml(primaryApproveLabel)}</button>`
            : ""
        }
        ${
          desc.isPreferenceChoice && ui.staleStateError && ui.activeChoiceId && !desc.unconditionalBlock
            ? `<button type="button" class="good-btn" data-appr-action="confirm-stale" data-choice-id="${escapeHtml(ui.activeChoiceId)}" ${ui.submitting ? "disabled" : ""}>Confirm Stale Choice &amp; Commit</button>`
            : ""
        }
        ${
          desc.isPreferenceChoice
            ? `<button type="button" class="batch-btn" data-appr-action="toggle-details">${showFullReceipt ? "Hide Receipt" : "Inspect Receipt"}</button>`
            : ""
        }
        ${
          !desc.unconditionalBlock
            ? `<button type="button" class="batch-btn" data-appr-action="toggle-edit">${ui.editing ? "Done Editing" : "Edit Args"}</button>`
            : ""
        }
        <button type="button" class="rec-btn" data-appr-action="deny" ${ui.submitting ? "disabled" : ""}>Deny</button>
      </div>
    </div>
  `;
}

export function buildCompactApprovalFeedCardHtml(thread: any, approvalOverride?: any): string {
  const desc = normalizeApprovalDescriptor(thread, approvalOverride);
  if (!desc) return "";
  const ui = getApprovalTransientState(desc.threadId, desc.approvalId);

  const inlineActions = desc.isPreferenceChoice && desc.choiceOptions.length
    ? `<div class="tutor-wait-options" style="margin-top:8px;">
        ${desc.choiceOptions
          .slice(0, 4)
          .map(
            opt =>
              `<button type="button" class="tutor-wait-opt-btn opt-btn" data-appr-action="select-choice" data-choice-id="${escapeHtml(opt.id)}" ${ui.submitting ? "disabled" : ""}>${escapeHtml(opt.label)}</button>`
          )
          .join("")}
      </div>`
    : "";

  const staleNotice = ui.staleStateError
    ? `<div class="action-taint-banner" style="margin-top:6px;">${escapeHtml(ui.staleStateError)}</div>`
    : "";

  const errNotice = ui.errorMsg ? `<div class="err-txt" style="margin-top:4px;">${escapeHtml(ui.errorMsg)}</div>` : "";

  return `
    <div class="card" data-appr-card data-thread-id="${escapeHtml(desc.threadId)}" data-job-id="${escapeHtml(desc.jobId)}" data-approval-id="${escapeHtml(desc.approvalId)}">
      <div class="row">
        <div style="min-width:0;flex:1;">
          <strong>${escapeHtml(desc.title)}</strong>
          <div class="meta">${escapeHtml(thread?.title || "Worker")}${desc.diffSummary ? ` · ${escapeHtml(desc.diffSummary)}` : desc.detail ? ` · ${escapeHtml(desc.detail)}` : ""}</div>
          ${
            desc.commitDigestSha256 || desc.argDigestSha256
              ? `<div class="meta tabular" style="margin-top:3px;">${desc.commitDigestSha256 ? `commit:${escapeHtml(shortHex(desc.commitDigestSha256, 10))}` : ""}${desc.argDigestSha256 ? ` arg:${escapeHtml(shortHex(desc.argDigestSha256, 10))}` : ""}${desc.requiresPasskey ? " · Passkey" : ""}</div>`
              : ""
          }
          ${inlineActions}
          ${staleNotice}
          ${errNotice}
        </div>
        <div class="btns" style="flex-shrink:0;align-items:center;">
          ${
            !desc.isPreferenceChoice && !desc.unconditionalBlock && (desc.jobId || desc.approvalId)
              ? `<button type="button" class="good-btn" data-appr-action="${ui.staleStateError ? "confirm-stale" : "approve"}" ${ui.submitting ? "disabled" : ""}>${ui.staleStateError ? "Confirm Stale" : "Approve"}</button>`
              : ""
          }
          ${
            ui.staleStateError && desc.isPreferenceChoice && ui.activeChoiceId && !desc.unconditionalBlock
              ? `<button type="button" class="good-btn" data-appr-action="confirm-stale" data-choice-id="${escapeHtml(ui.activeChoiceId)}" ${ui.submitting ? "disabled" : ""}>Confirm Stale</button>`
              : ""
          }
          ${
            desc.jobId || desc.approvalId
              ? `<button type="button" class="rec-btn" data-appr-action="deny" ${ui.submitting ? "disabled" : ""}>Deny</button>`
              : ""
          }
          <button type="button" class="primary-btn" data-appr-action="open-thread" data-thread-id="${escapeHtml(desc.threadId)}">Review</button>
        </div>
      </div>
    </div>
  `;
}

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const b64 = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bufferToBase64Url(buf: ArrayBuffer | Uint8Array | null | undefined): string {
  if (!buf) return "";
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function signApprovalPasskeyChallenge(desc: NormalizedApprovalDescriptor): Promise<{
  ok: boolean;
  enrollmentRequired?: boolean;
  assertion?: any;
  error?: string;
}> {
  if (typeof navigator === "undefined" || !navigator.credentials || typeof navigator.credentials.get !== "function") {
    return { ok: false, error: "WebAuthn passkeys are not available in this browser." };
  }
  const endpoints = getUnifiedEdgeEndpoints();
  const chUrl =
    desc.category === "credential_injection"
      ? endpoints.credApprovalChallengeUrl
      : endpoints.approvalsChallengeUrl;

  const chResp = await edgeRelayAwareFetch(chUrl, {
    method: "POST",
    headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      jobId: desc.jobId,
      approvalId: desc.approvalId,
      toolName: desc.toolName,
      argDigestSha256: desc.argDigestSha256,
      hardBlockCategory: desc.hardBlockCategoryLabel || "",
      tainted: desc.tainted,
    }),
  }).catch(() => null);

  const chData = await chResp?.json().catch(() => ({}));
  if (!chResp?.ok || !chData?.challenge) {
    return { ok: false, error: chData?.error || "Could not obtain passkey approval challenge." };
  }
  if (chData.enrollmentRequired) {
    return {
      ok: false,
      enrollmentRequired: true,
      error: "No passkey enrolled yet. Register a passkey in Sign In first.",
    };
  }

  const allowCreds = Array.isArray(chData.allowCredentials)
    ? chData.allowCredentials
        .map((c: any) => ({
          type: "public-key" as const,
          id: base64UrlToUint8Array(c.id || c.credentialId || ""),
          ...(Array.isArray(c.transports) ? { transports: c.transports } : {}),
        }))
        .filter((c: any) => c.id.length > 0)
    : [];

  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToUint8Array(chData.challenge) as BufferSource,
        rpId: chData.rpId || (typeof window !== "undefined" ? window.location.hostname : "localhost"),
        allowCredentials: allowCreds as PublicKeyCredentialDescriptor[],
        userVerification: "preferred",
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!cred) {
      return { ok: false, error: "Passkey prompt was dismissed." };
    }
    const resp = cred.response as AuthenticatorAssertionResponse;
    return {
      ok: true,
      assertion: {
        id: cred.id || bufferToBase64Url(cred.rawId),
        rawId: bufferToBase64Url(cred.rawId),
        challenge: chData.challenge,
        response: {
          clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
          authenticatorData: bufferToBase64Url(resp.authenticatorData),
          signature: bufferToBase64Url(resp.signature),
          ...(resp.userHandle ? { userHandle: bufferToBase64Url(resp.userHandle) } : {}),
        },
      },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Passkey verification cancelled." };
  }
}

export async function submitToolApprovalResolution(
  desc: NormalizedApprovalDescriptor,
  opts: {
    approved: boolean;
    selectedChoiceId?: string;
    editedArgs?: Record<string, any> | null;
    confirmEditedArgs?: boolean;
    confirmStaleState?: boolean;
    onResolved?: (res: any) => void;
    onChatResumeStream?: (resp: Response, desc: NormalizedApprovalDescriptor) => Promise<void>;
    onStateChange?: () => void;
  }
): Promise<boolean> {
  const tid = desc.threadId;
  const aid = desc.approvalId;
  setApprovalTransientState(tid, aid, {
    submitting: true,
    errorMsg: "",
    activeChoiceId: opts.selectedChoiceId || undefined,
  });
  opts.onStateChange?.();

  const runOnce = async (passkeyAssertion: any = null): Promise<{ done: boolean; retryWithPasskey?: boolean }> => {
    const endpoints = getUnifiedEdgeEndpoints();
    const isBgJob = Boolean(desc.jobId);
    const url = isBgJob ? endpoints.jobResolveToolUrl(desc.jobId) : endpoints.chatResumeToolUrl;

    const payload: Record<string, any> = {
      approvalId: desc.approvalId,
      approved: Boolean(opts.approved),
      ...(opts.selectedChoiceId ? { selectedChoiceId: opts.selectedChoiceId } : {}),
      ...(desc.argDigestSha256 ? { argDigestSha256: desc.argDigestSha256 } : {}),
      ...(desc.commitDigestSha256 ? { commitDigestSha256: desc.commitDigestSha256 } : {}),
      ...(opts.confirmEditedArgs && opts.editedArgs ? { args: opts.editedArgs, confirmEditedArgs: true } : {}),
      ...(opts.confirmStaleState ? { confirmStaleState: true } : {}),
      ...(passkeyAssertion ? { passkeyAssertion } : {}),
    };

    const resp = await edgeRelayAwareFetch(url, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }).catch(() => null);

    if (!resp) {
      setApprovalTransientState(tid, aid, {
        submitting: false,
        errorMsg: "Network error submitting approval decision.",
      });
      return { done: false };
    }

    const contentType = String(resp.headers.get("content-type") || "").toLowerCase();
    if (resp.ok && contentType.includes("text/event-stream")) {
      setApprovalTransientState(tid, aid, null);
      opts.onResolved?.({ ok: true, approved: opts.approved, streaming: true, desc });
      if (opts.onChatResumeStream) {
        await opts.onChatResumeStream(resp, desc);
      }
      return { done: true };
    }

    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      setApprovalTransientState(tid, aid, null);
      opts.onResolved?.({ ...data, approved: opts.approved, desc });
      return { done: true };
    }

    if (
      (resp.status === 401 || resp.status === 428) &&
      (data?.passkeyEnrollmentRequired || data?.code === "passkey_enrollment_required")
    ) {
      setApprovalTransientState(tid, aid, {
        submitting: false,
        enrollmentRequired: true,
        errorMsg: data?.error || "Passkey enrollment is required before approving this action.",
      });
      return { done: false };
    }

    if ((resp.status === 401 || resp.status === 428) && (data?.passkeyRequired || data?.code === "passkey_required") && !passkeyAssertion) {
      return { done: false, retryWithPasskey: true };
    }

    if (resp.status === 409 && data?.code === "stale_external_state") {
      setApprovalTransientState(tid, aid, {
        submitting: false,
        staleStateError: data?.error || "External workspace state changed since this preview was captured.",
        staleDetails: data?.details || null,
        errorMsg: "",
      });
      return { done: false };
    }

    setApprovalTransientState(tid, aid, {
      submitting: false,
      errorMsg: data?.error || `Approval failed (HTTP ${resp.status}).`,
    });
    return { done: false };
  };

  let firstAssertion: any = null;
  if (opts.approved && desc.requiresPasskey && typeof navigator !== "undefined" && navigator.credentials) {
    const pk = await signApprovalPasskeyChallenge(desc);
    if (!pk.ok) {
      setApprovalTransientState(tid, aid, {
        submitting: false,
        enrollmentRequired: Boolean(pk.enrollmentRequired),
        errorMsg: pk.error || "Passkey signature required.",
      });
      opts.onStateChange?.();
      return false;
    }
    firstAssertion = pk.assertion;
  }

  const res = await runOnce(firstAssertion);
  if (res.retryWithPasskey) {
    const pk = await signApprovalPasskeyChallenge(desc);
    if (!pk.ok) {
      setApprovalTransientState(tid, aid, {
        submitting: false,
        enrollmentRequired: Boolean(pk.enrollmentRequired),
        errorMsg: pk.error || "Passkey verification required.",
      });
      opts.onStateChange?.();
      return false;
    }
    const retryRes = await runOnce(pk.assertion);
    opts.onStateChange?.();
    return retryRes.done;
  }

  opts.onStateChange?.();
  return res.done;
}

export interface ApprovalContainerBindingsOptions {
  getThread: (threadId: string) => any;
  onRender: () => void;
  onResolved: (info: any) => void;
  onOpenThread?: (threadId: string) => void;
  onOpenTakeover?: (sessionId: string) => void;
  onOpenAuthModal?: () => void;
  onSubmitClarification?: (threadId: string, answerText: string) => void;
  onResumeJob?: (threadId: string, jobId: string) => void;
  onChatResumeStream?: (resp: Response, desc: NormalizedApprovalDescriptor) => Promise<void>;
}

export function bindApprovalContainerEvents(container: HTMLElement | null, opts: ApprovalContainerBindingsOptions): void {
  if (!container || container.dataset.apprBound === "1") return;
  container.dataset.apprBound = "1";

  container.addEventListener("click", (evt: Event) => {
    const target = evt.target as HTMLElement | null;
    const btn = target?.closest?.("[data-appr-action]") as HTMLButtonElement | null;
    if (!btn) return;
    const action = String(btn.dataset.apprAction || "");
    const card = btn.closest("[data-appr-card]") as HTMLElement | null;
    const threadId = String(btn.dataset.threadId || card?.dataset?.threadId || "");
    const thread = opts.getThread(threadId);
    const desc = thread ? normalizeApprovalDescriptor(thread) : null;

    if (action === "open-thread") {
      opts.onOpenThread?.(threadId);
      return;
    }
    if (action === "open-takeover") {
      opts.onOpenTakeover?.(String(btn.dataset.sessionId || desc?.sessionId || ""));
      return;
    }
    if (action === "open-auth") {
      opts.onOpenAuthModal?.();
      return;
    }
    if (!desc) return;

    if (action === "resume-job") {
      opts.onResumeJob?.(desc.threadId, desc.jobId);
      return;
    }
    if (action === "clarify-opt") {
      const val = String(btn.dataset.clarifyVal || "").trim();
      if (val) opts.onSubmitClarification?.(desc.threadId, val);
      return;
    }
    if (action === "clarify-send") {
      const inp = card?.querySelector("[data-appr-clarify-input]") as HTMLInputElement | null;
      const val = String(inp?.value || "").trim();
      if (val) opts.onSubmitClarification?.(desc.threadId, val);
      return;
    }

    if (action === "toggle-details") {
      const cur = getApprovalTransientState(desc.threadId, desc.approvalId);
      setApprovalTransientState(desc.threadId, desc.approvalId, { showDetails: !cur.showDetails });
      opts.onRender();
      return;
    }

    if (action === "toggle-edit") {
      const cur = getApprovalTransientState(desc.threadId, desc.approvalId);
      if (cur.editing) {
        const editor = card?.querySelector("[data-appr-args-editor]") as HTMLTextAreaElement | null;
        if (editor) {
          try {
            JSON.parse(editor.value || "{}");
            setApprovalTransientState(desc.threadId, desc.approvalId, {
              editing: false,
              draftArgsText: editor.value,
              errorMsg: "",
            });
          } catch {
            setApprovalTransientState(desc.threadId, desc.approvalId, {
              errorMsg: "Invalid JSON syntax in edited arguments.",
            });
          }
        } else {
          setApprovalTransientState(desc.threadId, desc.approvalId, { editing: false });
        }
      } else {
        setApprovalTransientState(desc.threadId, desc.approvalId, {
          editing: true,
          showDetails: true,
          draftArgsText: cur.draftArgsText ?? formatJsonPretty(desc.previewArgs),
          errorMsg: "",
        });
      }
      opts.onRender();
      return;
    }

    if (action === "select-choice" || action === "approve" || action === "confirm-stale" || action === "deny") {
      const approved = action !== "deny";
      const cur = getApprovalTransientState(desc.threadId, desc.approvalId);
      const selectedChoiceId = String(btn.dataset.choiceId || cur.activeChoiceId || "").trim();

      let editedArgs: Record<string, any> | null = null;
      let confirmEditedArgs = false;
      const editor = card?.querySelector("[data-appr-args-editor]") as HTMLTextAreaElement | null;
      const rawDraft = editor ? editor.value : cur.draftArgsText;
      if (approved && typeof rawDraft === "string") {
        try {
          const parsed = JSON.parse(rawDraft);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const baselineStr = formatJsonPretty(desc.previewArgs);
            if (rawDraft.trim() !== baselineStr.trim()) {
              editedArgs = parsed;
              confirmEditedArgs = true;
            }
          }
        } catch {
          setApprovalTransientState(desc.threadId, desc.approvalId, {
            errorMsg: "Fix invalid JSON in edited arguments before committing.",
          });
          opts.onRender();
          return;
        }
      }

      void submitToolApprovalResolution(desc, {
        approved,
        ...(selectedChoiceId ? { selectedChoiceId } : {}),
        ...(confirmEditedArgs && editedArgs ? { editedArgs, confirmEditedArgs: true } : {}),
        ...(action === "confirm-stale" ? { confirmStaleState: true } : {}),
        onResolved: opts.onResolved,
        onChatResumeStream: opts.onChatResumeStream,
        onStateChange: opts.onRender,
      });
    }
  });
}
