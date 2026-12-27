/**
 * agent-approval-gate.ts
 *
 * ACRFence epoch/freshness checks, tool approval authorization gate,
 * and approval event/notification builders.
 * Extracted from agent-runtime.ts to keep runtime domains modular.
 */

import { inspectOutboundPayloadDlp } from '../security/security-core.js';
import {
  buildMutatingToolPreviewReceipt,
  canonicalizeJson,
  computeArgDigestSha256Async,
  verifyMutatingToolCommitReceipt,
} from '../security/structural-policy.js';
import { resolveServerInitiatedCheckpointSubmission } from '../mcp/mcp-reverse-primitives.js';
import {
  type PreferenceChoiceOption,
  resolvePreferenceChoiceSelection,
} from './agent-preference-forks.js';

type UnknownRecord = Record<string, unknown>;

interface PendingActionLike {
  kind?: string;
  category?: string;
  checkpointKind?: string;
  checkpointEnvelope?: unknown;
  requestedSchema?: unknown;
  requestedFields?: unknown;
  question?: string;
  choiceQuestion?: string;
  choiceOptions?: PreferenceChoiceOption[];
  detail?: string;
  summary?: string;
  rawToolName?: string;
  toolName?: string;
  serverName?: string;
  approvalId?: string;
  runId?: string;
  externalStateEpoch?: string;
  progentReauth?: boolean;
  previewReceipt?: {
    receiptId?: string;
    runId?: string;
    argDigestSha256?: string;
    approvalBindingDigestSha256?: string;
    effectClasses?: string[];
    primaryRisk?: string;
    requiresPasskey?: boolean;
    hardBlocked?: boolean;
    externalStateEpoch?: string;
    commitDigestSha256?: string;
    diffSummary?: string;
    verdicts?: {
      camel?: { tainted?: boolean; hasHandles?: boolean; handles?: string[] };
      fides?: { decision?: string; requiresEndorsement?: boolean; requiresDeclassification?: boolean };
      progent?: { violationKind?: string; policyDigest?: string; [key: string]: unknown };
      dlp?: unknown;
      financial?: { decision?: string; amountCents?: number; currency?: string; merchantOrigin?: string };
      libos?: unknown;
      standing?: { eligible?: boolean };
    };
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// ACRFence Epoch / Freshness Invalidation
// ---------------------------------------------------------------------------

function fnv1a32Hex(input = '', seed = 0x811c9dc5): string {
  let hash = seed >>> 0;
  const str = String(input || '');
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeExternalStateEpoch({
  wsRevision = '',
  kgSnapshotSeq = 0,
  taintDigest = '',
  scheduleUpdatedAt = '',
  ifcEventCount = 0,
  extraDigest = '',
}: {
  wsRevision?: string | number;
  kgSnapshotSeq?: number;
  taintDigest?: string;
  scheduleUpdatedAt?: string | number;
  ifcEventCount?: number;
  extraDigest?: string;
} = {}): string {
  const canonical = canonicalizeJson({
    wsRevision: String(wsRevision ?? '').trim(),
    kgSnapshotSeq: Number(kgSnapshotSeq || 0),
    taintDigest: String(taintDigest || 'clean').trim(),
    scheduleUpdatedAt: String(scheduleUpdatedAt ?? '').trim(),
    ifcEventCount: Number(ifcEventCount || 0),
    extraDigest: String(extraDigest || '').trim(),
  });
  return `ep_${fnv1a32Hex(canonical, 0x811c9dc5)}${fnv1a32Hex(canonical, 0x9e3779b1)}`;
}

export function verifyApprovalStateFreshness({
  pendingEpoch = '',
  currentEpoch = '',
  isReadOnly = false,
  confirmStaleState = false,
}: {
  pendingEpoch?: string;
  currentEpoch?: string;
  isReadOnly?: boolean;
  confirmStaleState?: boolean;
} = {}) {
  const cleanPending = String(pendingEpoch || '').trim();
  const cleanCurrent = String(currentEpoch || '').trim();
  if (isReadOnly || !cleanPending || confirmStaleState) {
    return {
      fresh: true,
      stale: false,
      status: 200,
      code: '',
      reason: '',
      pendingEpoch: cleanPending,
      currentEpoch: cleanCurrent,
    };
  }
  if (!cleanCurrent) {
    return {
      fresh: false,
      stale: true,
      status: 409,
      code: 'external_state_epoch_unavailable',
      reason: 'Current external workspace state epoch could not be verified since this action paused for approval. Review state and confirm or re-run.',
      pendingEpoch: cleanPending,
      currentEpoch: cleanCurrent,
    };
  }
  if (cleanPending !== cleanCurrent) {
    return {
      fresh: false,
      stale: true,
      status: 409,
      code: 'stale_external_state',
      reason: 'External workspace state changed since this action paused for approval. Review changes and confirm or re-run.',
      pendingEpoch: cleanPending,
      currentEpoch: cleanCurrent,
    };
  }
  return {
    fresh: true,
    stale: false,
    status: 200,
    code: '',
    reason: '',
    pendingEpoch: cleanPending,
    currentEpoch: cleanCurrent,
  };
}

/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export async function validateAndAuthorizeToolApprovalCore({
  jobId = '',
  runId = '',
  expectedApprovalId = '',
  body = {},
  pendingAction = null,
  pendingArgs = {},
  pendingToolName = '',
  pendingArgDigestSha256 = '',
  pendingPreviewReceipt = null,
  pendingExternalStateEpoch = '',
  currentExternalStateEpoch = '',
  isReadOnlyAction = false,
  requiresPasskey = false,
  requiresEndorsement = false,
  requiresDeclassification = false,
  passkeyCount = 0,
  verifyPasskey = null,
  pushToken = '',
  pushAuthMode = '',
  verifyAndConsumePushActionToken = null,
  verifySameOrigin = null,
  hasOriginOrReferer = false,
  reevaluatePolicy = null,
  requirePolicyReevaluation = false,
}: {
  jobId?: string;
  runId?: string;
  expectedApprovalId?: string;
  body?: UnknownRecord;
  pendingAction?: PendingActionLike | null;
  pendingArgs?: UnknownRecord;
  pendingToolName?: string;
  pendingArgDigestSha256?: string;
  pendingPreviewReceipt?: PendingActionLike['previewReceipt'];
  pendingExternalStateEpoch?: string;
  currentExternalStateEpoch?: string;
  isReadOnlyAction?: boolean;
  requiresPasskey?: boolean;
  requiresEndorsement?: boolean;
  requiresDeclassification?: boolean;
  passkeyCount?: number;
  verifyPasskey?: ((assertion: unknown, ctx: UnknownRecord) => Promise<{ ok?: boolean; status?: number; error?: string; code?: string } | null>) | null;
  pushToken?: string;
  pushAuthMode?: string;
  verifyAndConsumePushActionToken?: ((token: string, ctx: UnknownRecord) => Promise<{ ok?: boolean; reason?: string } | null>) | null;
  verifySameOrigin?: (() => { ok?: boolean } | null) | null;
  hasOriginOrReferer?: boolean;
  reevaluatePolicy?: ((ctx: {
    toolName: string;
    args: unknown;
    originalArgs: unknown;
    choiceApplied: boolean;
    confirmEditedArgs: boolean;
  }) => Promise<{
    hardBlocked?: boolean;
    blocked?: boolean;
    denied?: boolean;
    reason?: string;
    requiresPasskey?: boolean;
    requiresEndorsement?: boolean;
    requiresDeclassification?: boolean;
    policy?: UnknownRecord;
    capabilityFlow?: UnknownRecord | null;
    dlp?: UnknownRecord | null;
    finGuard?: UnknownRecord | null;
    libosAdmission?: UnknownRecord | null;
    standingEligible?: boolean;
  } | null> | {
    hardBlocked?: boolean;
    blocked?: boolean;
    denied?: boolean;
    reason?: string;
    requiresPasskey?: boolean;
    requiresEndorsement?: boolean;
    requiresDeclassification?: boolean;
    policy?: UnknownRecord;
    capabilityFlow?: UnknownRecord | null;
    dlp?: UnknownRecord | null;
    finGuard?: UnknownRecord | null;
    libosAdmission?: UnknownRecord | null;
    standingEligible?: boolean;
  } | null) | null;
  requirePolicyReevaluation?: boolean;
} = {}): Promise<
  | { ok: false; status: number; body: UnknownRecord }
  | {
      ok: true;
      approvalId: string;
      approved: boolean;
      verifiedByPushToken: boolean;
      submittedArgDigestSha256: string;
      resolvedArgs: unknown;
      selectedChoice: PreferenceChoiceOption | null;
      choiceApplied: boolean;
      isReverseCheckpoint: boolean;
      formAction: string;
      formContent: UnknownRecord | null;
      committedPreviewReceipt: unknown;
      committedDigestSha256: string;
      requiresEndorsement: boolean;
      requiresDeclassification: boolean;
      policyReevaluated?: boolean;
    }
> {
  const effectiveRequiresPasskey = Boolean(requiresPasskey || requiresEndorsement || requiresDeclassification);
  const incomingApprovalId = String(body?.approvalId || '').trim();
  const cleanExpectedId = String(expectedApprovalId || '').trim();
  if (incomingApprovalId && cleanExpectedId && incomingApprovalId !== cleanExpectedId) {
    return {
      ok: false,
      status: 409,
      body: { error: 'Approval ID mismatch or stale notification' },
    };
  }

  const cleanToken = String(pushToken || '').trim();
  if (pushAuthMode === 'push_action' && !cleanToken) {
    return {
      ok: false,
      status: 401,
      body: { error: 'Push action token required' },
    };
  }

  if (cleanToken) {
    if (typeof verifyAndConsumePushActionToken !== 'function') {
      return {
        ok: false,
        status: 503,
        body: { error: 'Push action token verifier unavailable' },
      };
    }
    const ver = await verifyAndConsumePushActionToken(cleanToken, {
      expectedJobId: jobId,
      expectedApprovalId: cleanExpectedId || incomingApprovalId,
    });
    if (!ver?.ok) {
      return {
        ok: false,
        status: 401,
        body: { error: 'Invalid, expired, or already-used push action token', reason: ver?.reason || 'invalid' },
      };
    }
  } else if (hasOriginOrReferer && typeof verifySameOrigin === 'function') {
    const originCheck = verifySameOrigin();
    if (!originCheck?.ok) {
      return {
        ok: false,
        status: 403,
        body: { error: 'Cross-site tool approval request rejected' },
      };
    }
  }

  const isReverseCheckpoint = Boolean(
    pendingAction?.kind === 'mcp_reverse_checkpoint' ||
      pendingAction?.category === 'mcp_reverse_checkpoint' ||
      pendingAction?.checkpointEnvelope
  );
  const rawFormAction = String(body?.formAction || (body?.approved ? 'accept' : 'decline')).trim().toLowerCase();
  let validatedFormContent: UnknownRecord | null = null;
  let validatedFormAction: 'accept' | 'decline' | 'cancel' =
    rawFormAction === 'cancel' ? 'cancel' : rawFormAction === 'decline' || !body?.approved ? 'decline' : 'accept';

  if (isReverseCheckpoint) {
    const ckEnvelope = pendingAction?.checkpointEnvelope || {
      requestedSchema: pendingAction?.requestedSchema,
      requestedFields: pendingAction?.requestedFields,
    };
    const subRes = resolveServerInitiatedCheckpointSubmission(ckEnvelope, {
      action: body?.approved ? 'accept' : validatedFormAction,
      content: body?.formContent && typeof body.formContent === 'object' ? body.formContent : {},
    });
    if (body?.approved && !subRes.ok) {
      return {
        ok: false,
        status: 400,
        body: {
          error: subRes.errors.join(' ') || 'Schema validation failed for checkpoint input.',
          errors: subRes.errors,
          code: 'checkpoint_schema_validation_failed',
        },
      };
    }
    validatedFormAction = subRes.action;
    validatedFormContent = subRes.content;
    if (body?.approved && validatedFormContent) {
      const formDlp = inspectOutboundPayloadDlp(pendingToolName || 'mcp_reverse_checkpoint', validatedFormContent);
      if (formDlp.blocked) {
        return {
          ok: false,
          status: 400,
          body: { error: formDlp.blockReason, blockedByDlp: true, dlpTier: formDlp.tier },
        };
      }
    }
  }

  const choiceRes = resolvePreferenceChoiceSelection({
    body,
    pendingAction: pendingAction || {},
    pendingArgs,
  });
  if (body?.approved && (choiceRes as { invalidChoice?: boolean }).invalidChoice) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `Unknown or stale preference choice "${(choiceRes as { invalidChoiceId?: string }).invalidChoiceId || 'unknown'}".`,
        code: 'invalid_choice_selection',
      },
    };
  }

  let submittedArgDigestSha256 = '';
  const resolvedEditedArgs = choiceRes.resolvedArgs;
  if (body?.approved) {
    const editedArgs = resolvedEditedArgs;
    if (pendingToolName && !isReverseCheckpoint) {
      submittedArgDigestSha256 = await computeArgDigestSha256Async(pendingToolName, editedArgs);
      const lockedDigest =
        String(pendingArgDigestSha256 || '').trim() ||
        (await computeArgDigestSha256Async(pendingToolName, pendingArgs || {}));
      const claimedDigest = String(body?.argDigestSha256 || '').trim();

      if (claimedDigest && claimedDigest !== submittedArgDigestSha256) {
        return {
          ok: false,
          status: 409,
          body: {
            error: 'Argument integrity check failed: submitted arguments do not match claimed SHA-256 digest.',
            code: 'arg_digest_mismatch',
            expectedArgDigestSha256: submittedArgDigestSha256,
          },
        };
      }

      if (
        lockedDigest &&
        submittedArgDigestSha256 !== lockedDigest &&
        body?.confirmEditedArgs !== true &&
        !choiceRes.choiceApplied
      ) {
        return {
          ok: false,
          status: 409,
          body: {
            error: 'Argument tamper detected: modified arguments must be reviewed and re-hashed before approval.',
            code: 'arg_tamper_detected',
            lockedArgDigestSha256: lockedDigest,
            submittedArgDigestSha256,
          },
        };
      }
    }

    if (effectiveRequiresPasskey) {
      if (Number(passkeyCount || 0) <= 0) {
        return {
          ok: false,
          status: 428,
          body: {
            error: 'Passkey enrollment required: register a WebAuthn Passkey before authorizing high-risk, credential, IFC-restricted, or tainted actions.',
            requiresPasskey: true,
            passkeyRequired: true,
            requiresEndorsement: Boolean(requiresEndorsement),
            requiresDeclassification: Boolean(requiresDeclassification),
            enrollmentRequired: true,
            code: 'passkey_enrollment_required',
            argDigestSha256: submittedArgDigestSha256,
          },
        };
      }
      if (typeof verifyPasskey !== 'function') {
        return {
          ok: false,
          status: 401,
          body: {
            error: 'Passkey verification required for high-risk, IFC-restricted, or tainted action.',
            requiresPasskey: true,
            passkeyRequired: true,
            requiresEndorsement: Boolean(requiresEndorsement),
            requiresDeclassification: Boolean(requiresDeclassification),
          },
        };
      }
      const pk = await verifyPasskey(body?.passkeyAssertion, {
        expectedJobId: jobId,
        expectedApprovalId: cleanExpectedId || incomingApprovalId,
        expectedArgDigestSha256: submittedArgDigestSha256 || String(pendingArgDigestSha256 || '').trim(),
      });
      if (!pk?.ok) {
        return {
          ok: false,
          status: pk?.status || 401,
          body: {
            error: pk?.error || 'Valid Passkey biometric signature bound to these arguments is required.',
            requiresPasskey: true,
            passkeyRequired: true,
            requiresEndorsement: Boolean(requiresEndorsement),
            requiresDeclassification: Boolean(requiresDeclassification),
            code: pk?.code || 'passkey_required',
            argDigestSha256: submittedArgDigestSha256,
          },
        };
      }
    }

    // ACRFence: verify workspace/external read epoch has not drifted across pause boundary
    const effectivePendingEpoch = String(
      pendingExternalStateEpoch || pendingAction?.externalStateEpoch || pendingPreviewReceipt?.externalStateEpoch || ''
    ).trim();
    const freshness = verifyApprovalStateFreshness({
      pendingEpoch: effectivePendingEpoch,
      currentEpoch: currentExternalStateEpoch,
      isReadOnly: Boolean(isReadOnlyAction),
      confirmStaleState: Boolean(body?.confirmStaleState === true),
    });
    if (!freshness.fresh) {
      return {
        ok: false,
        status: freshness.status,
        body: {
          error: freshness.reason,
          code: freshness.code,
          pendingExternalStateEpoch: freshness.pendingEpoch,
          currentExternalStateEpoch: freshness.currentEpoch,
        },
      };
    }

    // SecureClaw unified PREVIEW -> COMMIT receipt check when a preview receipt is attached
    const effectiveReceipt = pendingPreviewReceipt || pendingAction?.previewReceipt || null;
    const argsWereModified = Boolean(
      choiceRes.choiceApplied ||
        (body?.confirmEditedArgs === true &&
          submittedArgDigestSha256 &&
          (effectiveReceipt
            ? submittedArgDigestSha256 !== effectiveReceipt.argDigestSha256
            : pendingArgDigestSha256
              ? submittedArgDigestSha256 !== pendingArgDigestSha256
              : true))
    );
    let policyReevaluated = false;
    let freshPolicyEval: Awaited<ReturnType<NonNullable<typeof reevaluatePolicy>>> = null;
    let finalRequiresEndorsement = Boolean(requiresEndorsement);
    let finalRequiresDeclassification = Boolean(requiresDeclassification);

    if (argsWereModified && !isReadOnlyAction && !isReverseCheckpoint) {
      if (typeof reevaluatePolicy === 'function') {
        freshPolicyEval = await reevaluatePolicy({
          toolName: pendingToolName,
          args: editedArgs,
          originalArgs: pendingArgs,
          choiceApplied: choiceRes.choiceApplied,
          confirmEditedArgs: body?.confirmEditedArgs === true,
        });
        policyReevaluated = true;
        if (freshPolicyEval?.hardBlocked || freshPolicyEval?.blocked || freshPolicyEval?.denied) {
          return {
            ok: false,
            status: 403,
            body: {
              error: freshPolicyEval.reason || 'Modified tool arguments were blocked by policy re-evaluation.',
              code: 'edited_args_policy_blocked',
            },
          };
        }
        const escalatedPasskey = Boolean(
          freshPolicyEval?.requiresPasskey ||
            freshPolicyEval?.requiresEndorsement ||
            freshPolicyEval?.requiresDeclassification
        );
        if (freshPolicyEval?.requiresEndorsement) finalRequiresEndorsement = true;
        if (freshPolicyEval?.requiresDeclassification) finalRequiresDeclassification = true;
        if (escalatedPasskey && !effectiveRequiresPasskey) {
          if (Number(passkeyCount || 0) <= 0) {
            return {
              ok: false,
              status: 428,
              body: {
                error: 'Passkey enrollment required after argument modification escalated risk.',
                requiresPasskey: true,
                passkeyRequired: true,
                requiresEndorsement: finalRequiresEndorsement,
                requiresDeclassification: finalRequiresDeclassification,
                enrollmentRequired: true,
                code: 'edited_args_passkey_required',
                argDigestSha256: submittedArgDigestSha256,
              },
            };
          }
          if (typeof verifyPasskey !== 'function') {
            return {
              ok: false,
              status: 401,
              body: {
                error: 'Passkey verification required after argument modification escalated risk.',
                requiresPasskey: true,
                passkeyRequired: true,
                requiresEndorsement: finalRequiresEndorsement,
                requiresDeclassification: finalRequiresDeclassification,
                code: 'edited_args_passkey_required',
              },
            };
          }
          const pkEscalated = await verifyPasskey(body?.passkeyAssertion, {
            expectedJobId: jobId,
            expectedApprovalId: cleanExpectedId || incomingApprovalId,
            expectedArgDigestSha256: submittedArgDigestSha256,
          });
          if (!pkEscalated?.ok) {
            return {
              ok: false,
              status: pkEscalated?.status || 401,
              body: {
                error: pkEscalated?.error || 'Valid Passkey biometric signature bound to modified arguments is required.',
                requiresPasskey: true,
                passkeyRequired: true,
                requiresEndorsement: finalRequiresEndorsement,
                requiresDeclassification: finalRequiresDeclassification,
                code: pkEscalated?.code || 'edited_args_passkey_required',
                argDigestSha256: submittedArgDigestSha256,
              },
            };
          }
        }
      } else if (requirePolicyReevaluation) {
        return {
          ok: false,
          status: 409,
          body: {
            error: 'Modified tool arguments require policy re-evaluation before execution.',
            code: 'policy_reevaluation_required',
          },
        };
      }
    }

    let committedPreviewReceipt: PendingActionLike['previewReceipt'] | Awaited<ReturnType<typeof buildMutatingToolPreviewReceipt>> = effectiveReceipt;
    if (effectiveReceipt) {
      if (effectiveReceipt.hardBlocked) {
        return {
          ok: false,
          status: 403,
          body: {
            error: 'Hard-blocked preview receipt cannot be committed.',
            code: 'receipt_hard_blocked',
            receiptId: effectiveReceipt.receiptId || '',
          },
        };
      }
      const rcptCheck = await verifyMutatingToolCommitReceipt({
        receipt: effectiveReceipt,
        jobId,
        runId: String(runId || pendingAction?.runId || effectiveReceipt?.runId || ''),
        approvalId: cleanExpectedId || incomingApprovalId,
        toolName: pendingToolName,
        args: choiceRes.choiceApplied ? pendingArgs : editedArgs,
        submittedArgDigestSha256: choiceRes.choiceApplied
          ? String(effectiveReceipt.argDigestSha256 || '')
          : submittedArgDigestSha256,
        submittedCommitDigest: String(body?.commitDigestSha256 || ''),
        externalStateEpoch: Boolean(body?.confirmStaleState) ? '' : String(currentExternalStateEpoch || ''),
        allowEditedArgs: Boolean(body?.confirmEditedArgs === true),
      });
      if (!rcptCheck.ok) {
        return {
          ok: false,
          status: rcptCheck.status || 409,
          body: {
            error: rcptCheck.reason || 'Preview-to-commit receipt verification failed.',
            code: rcptCheck.code || 'receipt_verification_failed',
            receiptId: effectiveReceipt.receiptId || '',
          },
        };
      }
      if (argsWereModified) {
        const freshPol = freshPolicyEval?.policy || null;
        committedPreviewReceipt = await buildMutatingToolPreviewReceipt({
          receiptId: effectiveReceipt.receiptId ? `${effectiveReceipt.receiptId}_resolved` : '',
          jobId,
          runId: String(runId || pendingAction?.runId || effectiveReceipt?.runId || ''),
          approvalId: cleanExpectedId || incomingApprovalId,
          toolName: pendingToolName,
          rawToolName: pendingAction?.rawToolName || pendingToolName,
          args: editedArgs,
          policy: {
            ...(freshPol || {}),
            argDigestSha256: submittedArgDigestSha256,
            approvalBindingDigestSha256:
              String(freshPol?.approvalBindingDigestSha256 || effectiveReceipt.approvalBindingDigestSha256 || ''),
            effectClasses: (freshPol?.effectClasses as string[] | undefined) || effectiveReceipt.effectClasses || ['external_mutation'],
            primaryRisk: String(freshPol?.primaryRisk || effectiveReceipt.primaryRisk || 'medium'),
            requiresPasskey: Boolean(freshPol?.requiresPasskey) || effectiveRequiresPasskey || Boolean(effectiveReceipt.requiresPasskey),
            hardBlocked: Boolean(freshPol?.hardBlocked ?? effectiveReceipt.hardBlocked),
            tainted: Boolean(freshPol?.tainted ?? effectiveReceipt.verdicts?.camel?.tainted),
            ifcDecision: String(freshPol?.ifcDecision || effectiveReceipt.verdicts?.fides?.decision || 'allow'),
            requiresEndorsement: finalRequiresEndorsement || Boolean(effectiveReceipt.verdicts?.fides?.requiresEndorsement),
            requiresDeclassification: finalRequiresDeclassification || Boolean(effectiveReceipt.verdicts?.fides?.requiresDeclassification),
            progentVerdict: freshPol?.progentVerdict ?? effectiveReceipt.verdicts?.progent,
            progentReauth: Boolean(freshPol?.progentReauth ?? pendingAction?.progentReauth),
            progentViolation: String(freshPol?.progentViolation ?? effectiveReceipt.verdicts?.progent?.violationKind ?? ''),
            progentPolicyDigest: String(freshPol?.progentPolicyDigest ?? effectiveReceipt.verdicts?.progent?.policyDigest ?? ''),
          },
          capabilityFlow:
            freshPolicyEval?.capabilityFlow !== undefined
              ? freshPolicyEval.capabilityFlow
              : effectiveReceipt.verdicts?.camel
                ? {
                    hasCapabilityVars: Boolean(effectiveReceipt.verdicts.camel.hasHandles),
                    tainted: Boolean(effectiveReceipt.verdicts.camel.tainted),
                    handles: effectiveReceipt.verdicts.camel.handles || [],
                  }
                : null,
          dlp: freshPolicyEval?.dlp !== undefined ? freshPolicyEval.dlp : (effectiveReceipt.verdicts?.dlp || null),
          finGuard:
            freshPolicyEval?.finGuard !== undefined
              ? freshPolicyEval.finGuard
              : effectiveReceipt.verdicts?.financial
                ? {
                    decision: effectiveReceipt.verdicts.financial.decision,
                    paymentIntent: {
                      amountCents: effectiveReceipt.verdicts.financial.amountCents,
                      currency: effectiveReceipt.verdicts.financial.currency,
                      merchantOrigin: effectiveReceipt.verdicts.financial.merchantOrigin,
                    },
                  }
                : null,
          libosAdmission:
            freshPolicyEval?.libosAdmission !== undefined
              ? freshPolicyEval.libosAdmission
              : (effectiveReceipt.verdicts?.libos || null),
          standingEligible:
            freshPolicyEval?.standingEligible !== undefined
              ? Boolean(freshPolicyEval.standingEligible)
              : Boolean(effectiveReceipt.verdicts?.standing?.eligible),
          externalStateEpoch: String(currentExternalStateEpoch || effectiveReceipt.externalStateEpoch || ''),
        });
      }
    }

    const resumeDlp = inspectOutboundPayloadDlp(pendingToolName, editedArgs);
    if (resumeDlp.blocked) {
      return {
        ok: false,
        status: 400,
        body: { error: resumeDlp.blockReason, blockedByDlp: true, dlpTier: resumeDlp.tier },
      };
    }

    return {
      ok: true,
      approvalId: cleanExpectedId || incomingApprovalId,
      approved: true,
      verifiedByPushToken: Boolean(cleanToken),
      submittedArgDigestSha256,
      resolvedArgs: resolvedEditedArgs,
      selectedChoice: choiceRes.selectedOption,
      choiceApplied: choiceRes.choiceApplied,
      isReverseCheckpoint,
      formAction: validatedFormAction,
      formContent: validatedFormContent,
      committedPreviewReceipt: committedPreviewReceipt || null,
      committedDigestSha256: String(committedPreviewReceipt?.commitDigestSha256 || body?.commitDigestSha256 || ''),
      requiresEndorsement: finalRequiresEndorsement,
      requiresDeclassification: finalRequiresDeclassification,
      policyReevaluated,
    };
  }

  return {
    ok: true,
    approvalId: cleanExpectedId || incomingApprovalId,
    approved: Boolean(body?.approved),
    verifiedByPushToken: Boolean(cleanToken),
    submittedArgDigestSha256,
    resolvedArgs: resolvedEditedArgs,
    selectedChoice: choiceRes.selectedOption,
    choiceApplied: choiceRes.choiceApplied,
    isReverseCheckpoint,
    formAction: validatedFormAction,
    formContent: validatedFormContent,
    committedPreviewReceipt: null,
    committedDigestSha256: '',
    requiresEndorsement: Boolean(requiresEndorsement),
    requiresDeclassification: Boolean(requiresDeclassification),
  };
}

export function buildApprovalResolvedEvent({
  jobId = '',
  approvalId = '',
  threadId = '',
  approved = false,
  status = 'running',
}: {
  jobId?: string;
  approvalId?: string;
  threadId?: string;
  approved?: boolean;
  status?: string;
} = {}) {
  return {
    type: 'approval_resolved',
    jobId: String(jobId || ''),
    approvalId: String(approvalId || ''),
    threadId: String(threadId || ''),
    approved: Boolean(approved),
    status,
  };
}

export function buildWorkerWaitClarification({ pendingAction = {}, targetNodeId = '' }: { pendingAction?: PendingActionLike; targetNodeId?: string } = {}) {
  const isReverseCp = pendingAction?.kind === 'mcp_reverse_checkpoint' || Boolean(pendingAction?.checkpointEnvelope);
  const choiceOptions: PreferenceChoiceOption[] = Array.isArray(pendingAction?.choiceOptions)
    ? pendingAction.choiceOptions
    : [];
  const isPreference = !isReverseCp && (pendingAction?.kind === 'preference_choice' || choiceOptions.length >= 2);
  const options = isReverseCp
    ? ['Submit & Resume', 'Decline']
    : isPreference
      ? [...choiceOptions.map(o => o.label), 'Deny']
      : ['Approve & Run', 'Deny'];
  const toolLabel = String(pendingAction?.rawToolName || pendingAction?.toolName || 'tool').trim() || 'tool';
  const serverLabel = pendingAction?.serverName ? ` on ${pendingAction.serverName}` : '';
  return {
    kind: isReverseCp ? 'mcp_reverse_checkpoint' : isPreference ? 'preference_choice' : 'mcp_write_approval',
    ...(isReverseCp && pendingAction?.checkpointKind ? { checkpointKind: pendingAction.checkpointKind } : {}),
    ...(isReverseCp && pendingAction?.requestedSchema ? { requestedSchema: pendingAction.requestedSchema } : {}),
    question: isReverseCp && pendingAction?.question
      ? String(pendingAction.question)
      : isPreference && (pendingAction?.choiceQuestion || pendingAction?.question)
        ? String(pendingAction.choiceQuestion || pendingAction.question)
        : `Approve external write action "${toolLabel}"${serverLabel}?`,
    detail: pendingAction.detail || pendingAction.summary || 'Review arguments before running this external write tool.',
    options,
    ...(choiceOptions.length > 0 ? { choiceOptions } : {}),
    modelNodeId: targetNodeId || '',
    resolvedAnswer: '',
    pendingToolAction: pendingAction,
  };
}

export function buildApprovalNotificationPayload({
  threadId = '',
  jobId = '',
  runId = '',
  pendingAction = {},
  approval = null,
  resolveUrl = '',
}: {
  threadId?: string;
  jobId?: string;
  runId?: string;
  pendingAction?: PendingActionLike;
  approval?: { question?: string; [key: string]: unknown } | null;
  resolveUrl?: string;
} = {}) {
  const toolLabel = pendingAction.rawToolName || pendingAction.toolName || '';
  const isReverseCp = pendingAction?.kind === 'mcp_reverse_checkpoint' || Boolean(pendingAction?.checkpointEnvelope);
  const choiceOptions = Array.isArray(pendingAction?.choiceOptions) ? pendingAction.choiceOptions : [];
  const isPreference = !isReverseCp && (pendingAction?.kind === 'preference_choice' || choiceOptions.length >= 2);
  return {
    kind: isReverseCp ? 'mcp_reverse_checkpoint' : isPreference ? 'preference_choice' : 'worker_waiting',
    threadId,
    title: isReverseCp
      ? String(pendingAction.question || `Input Requested: ${toolLabel || 'MCP Task'}`).slice(0, 140)
      : isPreference
        ? (pendingAction.choiceQuestion || `Choice Needed: ${toolLabel || 'Action'}`).slice(0, 140)
        : (toolLabel ? `Approval Required: ${toolLabel}` : 'Approval Needed'),
    body: pendingAction.previewReceipt?.diffSummary || pendingAction.summary || approval?.question || 'External write tool waiting for confirmation.',
    extraPush: {
      jobId,
      approvalId: pendingAction.approvalId || '',
      runId,
      toolName: toolLabel,
      summary: pendingAction.previewReceipt?.diffSummary || pendingAction.summary || approval?.question || '',
      ...(choiceOptions.length > 0 ? { choiceOptions } : {}),
      pendingToolAction: pendingAction,
      approval,
      resolveUrl,
    },
  };
}
