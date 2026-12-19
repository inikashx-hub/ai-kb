/**
 * Per-workspace server Microkernel runtime.
 * Bridges legacy DomainPack workspace state into isolated PackManifests,
 * enforces explicit pack-level tool denials with hash-chained agent-libOS
 * evidence logs, and exposes manifest routing/bridge APIs to Express routes.
 */

import { normalizePackManifest } from '../../../web/lib/kernel-core.mjs';
import {
  createDefaultKernel,
  resolvePackManifestById,
} from '../../../web/lib/packs-core.mjs';

type Kernel = any;
type PackManifest = any;
type PackStorageBridgeGrant = any;
import {
  getPackFunctionScope,
  isCodeDomainPack,
} from '../../../web/lib/coding-session-core.mjs';

export interface WorkspaceKernelSummary {
  workspaceId: string;
  activePackId: string | null;
  packCount: number;
  packs: Array<{
    id: string;
    name: string;
    shortLabel: string;
    profile: string;
    uiEntry: string;
    memoryNamespace: string;
    isBuiltIn: boolean;
    commandCount: number;
    allowedToolCount: number;
    deniedTools: string[];
    connectorProviders: string[];
  }>;
  bridges: PackStorageBridgeGrant[];
  evidence: {
    ok: boolean;
    valid: boolean;
    entryCount: number;
    headEvidenceHash: string;
    brokenAtSeq: number | null;
    reason: string;
  };
}

export interface KernelToolEvaluationResult {
  allowed: boolean;
  decision: 'allow' | 'deny' | 'block';
  policy: string;
  reason: string;
  evidenceHash: string;
  evidenceSeq: number;
}

export function buildManifestFromDomainPack(rawPack: any): PackManifest {
  const id = String(rawPack?.id || '').trim().toLowerCase();
  const builtIn = resolvePackManifestById(id);
  const scope = getPackFunctionScope(rawPack);
  const isCode = isCodeDomainPack(rawPack);

  if (builtIn) {
    return normalizePackManifest({
      ...builtIn,
      name: rawPack?.name || builtIn.name,
      shortLabel: rawPack?.shortLabel || builtIn.shortLabel,
      tagline: rawPack?.tagline || builtIn.tagline,
      slots: Array.isArray(rawPack?.workspaceSlots) && rawPack.workspaceSlots.length > 0
        ? rawPack.workspaceSlots
        : builtIn.slots,
      domainPack: rawPack || builtIn.domainPack,
    });
  }

  return normalizePackManifest({
    id,
    name: String(rawPack?.name || id),
    shortLabel: String(rawPack?.shortLabel || rawPack?.name || id),
    tagline: String(rawPack?.tagline || ''),
    profile: scope.profile,
    version: 1,
    isBuiltIn: Boolean(rawPack?.isBuiltIn),
    uiEntry: isCode ? 'code/index.html' : 'web/index.html',
    connectorProviders: isCode
      ? ['github', 'gitlab', 'linear', 'ci', 'google_workspace']
      : ['google_workspace'],
    slots: Array.isArray(rawPack?.workspaceSlots) ? rawPack.workspaceSlots : [],
    capabilities: {
      showStudio: scope.showStudio,
      showAudioCoach: scope.showAudioCoach,
      showCardsDueStat: scope.showCardsDueStat,
      showCodeWorkbench: scope.showCodeWorkbench,
      showCodeSlashTools: scope.showCodeSlashTools,
      showRepoConnectors: scope.showRepoConnectors,
      navPacksLabel: scope.navPacksLabel,
      navJourneyLabel: scope.navJourneyLabel,
      mobileArtifactsLabel: scope.mobileArtifactsLabel,
      moreMenuAriaLabel: scope.moreMenuAriaLabel,
      packKindLabel: scope.packKindLabel,
    },
    commands: isCode
      ? [
          { name: 'code', description: 'Open code workbench', scope: 'pack' },
          { name: 'diff', description: 'Inspect workspace diff', scope: 'pack' },
          { name: 'test', description: 'Run project tests', scope: 'pack' },
        ]
      : [
          { name: 'brief', description: 'Generate daily brief', scope: 'pack' },
          { name: 'notes', description: 'Search pack notes', scope: 'pack' },
        ],
    tools: {
      allowedTools: ['kb_search', 'kb_read', 'narrow_run_policy'],
      deniedTools: isCode
        ? ['flashcard_review', 'audio_coach_generate', 'mock_exam_submit']
        : ['bash', 'vm_exec', 'git_push', 'repo_pr_create', 'deploy_production'],
      allowExternalNetwork: isCode,
      allowProcessExec: isCode,
      requireEndorsementForExec: true,
      onViolation: isCode ? 'require_reauth' : 'deny',
    },
    memory: {
      namespace: id,
      untrustedShareRatio: 0.25,
      maxContextTokens: 48_000,
      maxContextBytes: 192_000,
      trustedPolicyTokens: 2_000,
    },
    routing: {
      thinkingLevel: isCode ? 'high' : 'medium',
      preferFreeTier: !isCode,
    },
    domainPack: rawPack,
  });
}

function summarizeKernel(workspaceId: string, kernel: Kernel): WorkspaceKernelSummary {
  const packs = kernel.listPacks().map(p => ({
    id: p.id,
    name: p.name,
    shortLabel: p.shortLabel,
    profile: p.profile,
    uiEntry: p.uiEntry,
    memoryNamespace: p.memory.namespace,
    isBuiltIn: p.isBuiltIn,
    commandCount: kernel.listCommandsForPack(p.id).length,
    allowedToolCount: p.tools.allowedTools.length,
    deniedTools: [...p.tools.deniedTools],
    connectorProviders: [...p.connectorProviders],
  }));
  return {
    workspaceId,
    activePackId: kernel.getActivePack()?.id ?? null,
    packCount: packs.length,
    packs,
    bridges: kernel.listBridges(),
    evidence: kernel.verifyEvidence(),
  };
}

export function createKernelRuntime() {
  const kernelsByWorkspace = new Map<string, Kernel>();

  const normalizeWsId = (workspaceId = 'default'): string => {
    const clean = String(workspaceId || 'default').trim().toLowerCase();
    return clean || 'default';
  };

  function getKernelForWorkspace(workspaceId = 'default'): Kernel {
    const wsId = normalizeWsId(workspaceId);
    const existing = kernelsByWorkspace.get(wsId);
    if (existing) return existing;
    const kernel = createDefaultKernel();
    kernelsByWorkspace.set(wsId, kernel);
    return kernel;
  }

  function syncWorkspacePacks(workspaceId = 'default', packsState: any = null): Kernel {
    const kernel = getKernelForWorkspace(workspaceId);
    const list: any[] = Array.isArray(packsState?.packs) ? packsState.packs : [];
    const seenIds = new Set<string>();

    for (const rawPack of list) {
      const id = String(rawPack?.id || '').trim().toLowerCase();
      if (!id) continue;
      seenIds.add(id);
      try {
        const manifest = buildManifestFromDomainPack(rawPack);
        kernel.registerPack(manifest, { replace: true });
      } catch {
        // Ignore malformed custom pack candidates during passive sync
      }
    }

    // Remove deleted custom packs (never remove built-in manifests)
    for (const existing of kernel.listPacks()) {
      if (!existing.isBuiltIn && list.length > 0 && !seenIds.has(existing.id)) {
        kernel.unregisterPack(existing.id);
      }
    }

    const activeId = String(packsState?.activePackId || packsState?.activePack?.id || '').trim().toLowerCase();
    if (activeId && kernel.getPack(activeId)) {
      kernel.setActivePack(activeId);
    }
    return kernel;
  }

  function getWorkspaceKernelSummary(workspaceId = 'default', packsState: any = null): WorkspaceKernelSummary {
    const wsId = normalizeWsId(workspaceId);
    const kernel = packsState ? syncWorkspacePacks(wsId, packsState) : getKernelForWorkspace(wsId);
    return summarizeKernel(wsId, kernel);
  }

  async function evaluateToolWithKernel({
    workspaceId = 'default',
    packId = '',
    runId = 'server-run',
    toolName = '',
    args = {},
    authorRole = 'worker',
    enforceStrictAllowlist = false,
    meta = {},
  }: {
    workspaceId?: string;
    packId?: string;
    runId?: string;
    toolName?: string;
    args?: Record<string, unknown>;
    authorRole?: string;
    enforceStrictAllowlist?: boolean;
    meta?: Record<string, unknown>;
  }): Promise<KernelToolEvaluationResult> {
    const kernel = getKernelForWorkspace(workspaceId);
    const targetPackId = String(packId || kernel.getActivePack()?.id || '').trim().toLowerCase();
    const pack = targetPackId ? kernel.getPack(targetPackId) : null;
    if (!pack) {
      return {
        allowed: true,
        decision: 'allow',
        policy: 'kernel_pack_unregistered_passthrough',
        reason: '',
        evidenceHash: '',
        evidenceSeq: 0,
      };
    }

    const cleanTool = String(toolName || '').trim().toLowerCase();
    const evidenceCheck = kernel.verifyEvidence();
    if (!evidenceCheck.valid) {
      return {
        allowed: false,
        decision: 'block',
        policy: 'kernel_evidence_tampered',
        reason: evidenceCheck.reason || 'Kernel evidence chain failed verification.',
        evidenceHash: evidenceCheck.headEvidenceHash,
        evidenceSeq: evidenceCheck.entryCount,
      };
    }

    // Always block tools explicitly denied by the active pack, or all unlisted tools when strict mode is enabled.
    const shouldEnforce = enforceStrictAllowlist || pack.tools.deniedTools.includes(cleanTool);
    if (shouldEnforce) {
      const dispatch = await kernel.dispatchTool({
        packId: pack.id,
        runId,
        toolName: cleanTool,
        args,
        authorRole: authorRole as any,
        meta,
      });
      return {
        allowed: dispatch.allowed,
        decision: dispatch.allowed ? 'allow' : (dispatch.decision === 'deny' ? 'deny' : 'block'),
        policy: dispatch.policy,
        reason: dispatch.reason,
        evidenceHash: dispatch.evidenceHash,
        evidenceSeq: dispatch.evidenceSeq,
      };
    }

    return {
      allowed: true,
      decision: 'allow',
      policy: 'kernel_pack_compatible_passthrough',
      reason: '',
      evidenceHash: evidenceCheck.headEvidenceHash,
      evidenceSeq: evidenceCheck.entryCount,
    };
  }

  return {
    getKernelForWorkspace,
    syncWorkspacePacks,
    getWorkspaceKernelSummary,
    evaluateToolWithKernel,
  };
}
