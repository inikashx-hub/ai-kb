/**
 * Pure runtime-agnostic view-model builders for the Unified Autonomous Coding Console.
 * Zero Node/DOM globals — safe to share across browser UI and node:test unit tests.
 */

export interface ConsoleTaskDagNode {
  id: string;
  title: string;
  status: string;
  priority: string;
  owner: string;
  layer: number;
  blockedBy: string[];
  unresolvedBlockers: string[];
  isReady: boolean;
  isQuarantined: boolean;
  quarantineReason: string;
  tags: string[];
}

export interface ConsoleTaskDagView {
  nodes: ConsoleTaskDagNode[];
  layers: Array<{ layer: number; nodes: ConsoleTaskDagNode[] }>;
  counts: {
    total: number;
    ready: number;
    blocked: number;
    inProgress: number;
    completed: number;
    quarantined: number;
  };
}

export interface ConsoleRawTask {
  id?: string | number;
  taskId?: string | number;
  title?: string;
  status?: string;
  priority?: string;
  assignedTo?: string;
  owner?: string;
  claimedBy?: string;
  blockedBy?: unknown[];
  quarantined?: boolean;
  quarantineReason?: string;
  flagReason?: string;
  tags?: unknown[];
}

export interface ConsoleTeamStateInput {
  tasks?: ConsoleRawTask[];
}

export function buildConsoleTaskDagView(teamState: ConsoleTeamStateInput | null = null): ConsoleTaskDagView {
  const rawTasks: ConsoleRawTask[] = Array.isArray(teamState?.tasks) ? teamState.tasks : [];
  const byId = new Map<string, ConsoleRawTask>();
  for (const t of rawTasks) {
    const id = String(t?.id || t?.taskId || '').trim();
    if (id) byId.set(id, t);
  }

  const completedIds = new Set<string>();
  for (const [id, t] of byId.entries()) {
    const st = String(t?.status || '').toLowerCase();
    if (st === 'completed' || st === 'done') completedIds.add(id);
  }

  // Compute topological depth (cycle-safe)
  const layerCache = new Map<string, number>();
  const visiting = new Set<string>();
  const computeLayer = (id: string): number => {
    if (layerCache.has(id)) return layerCache.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const t = byId.get(id);
    const deps: string[] = Array.isArray(t?.blockedBy)
      ? t.blockedBy.map((d: unknown) => String(d || '').trim()).filter(Boolean)
      : [];
    let maxParent = -1;
    for (const dep of deps) {
      if (byId.has(dep)) {
        const dLayer = computeLayer(dep);
        if (dLayer > maxParent) maxParent = dLayer;
      }
    }
    visiting.delete(id);
    const depth = maxParent + 1;
    layerCache.set(id, depth);
    return depth;
  };

  const nodes: ConsoleTaskDagNode[] = [];
  const counts = {
    total: 0,
    ready: 0,
    blocked: 0,
    inProgress: 0,
    completed: 0,
    quarantined: 0,
  };

  for (const [id, t] of byId.entries()) {
    const rawStatus = String(t?.status || 'open').trim().toLowerCase();
    const blockedBy: string[] = Array.isArray(t?.blockedBy)
      ? t.blockedBy.map((d: unknown) => String(d || '').trim()).filter(Boolean)
      : [];
    const unresolvedBlockers = blockedBy.filter((dep) => byId.has(dep) && !completedIds.has(dep));
    const isQuarantined = Boolean(t?.quarantined || rawStatus === 'quarantined');
    const isDone = rawStatus === 'completed' || rawStatus === 'done';
    const isRunning = rawStatus === 'in_progress' || rawStatus === 'claimed' || rawStatus === 'running';
    const isBlocked = !isQuarantined && !isDone && !isRunning && unresolvedBlockers.length > 0;
    const isReady = !isDone && !isRunning && !isBlocked && !isQuarantined;
    const normalizedStatus = isQuarantined
      ? 'quarantined'
      : isDone
        ? 'completed'
        : isRunning
          ? 'in_progress'
          : isBlocked
            ? 'blocked'
            : 'ready';

    counts.total += 1;
    if (normalizedStatus === 'ready') counts.ready += 1;
    else if (normalizedStatus === 'blocked') counts.blocked += 1;
    else if (normalizedStatus === 'in_progress') counts.inProgress += 1;
    else if (normalizedStatus === 'completed') counts.completed += 1;
    else if (normalizedStatus === 'quarantined') counts.quarantined += 1;

    nodes.push({
      id,
      title: String(t?.title || id).trim().slice(0, 120),
      status: normalizedStatus,
      priority: String(t?.priority || 'normal').trim().toLowerCase(),
      owner: String(t?.assignedTo || t?.owner || t?.claimedBy || '').trim().slice(0, 64),
      layer: computeLayer(id),
      blockedBy,
      unresolvedBlockers,
      isReady,
      isQuarantined,
      quarantineReason: String(t?.quarantineReason || t?.flagReason || '').trim().slice(0, 160),
      tags: Array.isArray(t?.tags)
        ? t.tags.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 6)
        : [],
    });
  }

  const layerMap = new Map<number, ConsoleTaskDagNode[]>();
  for (const n of nodes) {
    const arr = layerMap.get(n.layer) || [];
    arr.push(n);
    layerMap.set(n.layer, arr);
  }
  const layers = Array.from(layerMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([layer, list]) => ({ layer, nodes: list }));

  return { nodes, layers, counts };
}

export interface ConsoleSubagentWorktree {
  sessionId: string;
  title: string;
  branch: string;
  baseRef: string;
  worktreeEpoch: number;
  isActive: boolean;
  isChild: boolean;
  parentSessionId: string;
  leases: Array<{ id: string; owner: string; path: string; symbol: string }>;
  canMerge: boolean;
}

export interface ConsoleSubagentView {
  worktrees: ConsoleSubagentWorktree[];
  childWorktrees: ConsoleSubagentWorktree[];
  definitions: Array<{ name: string; description: string; model: string; isolation: string; source: string }>;
  activeLeaseCount: number;
}

export interface ConsoleRawSession {
  sessionId?: string;
  id?: string;
  parentSessionId?: string;
  meta?: { parentSessionId?: string };
  branch?: string;
  title?: string;
  baseRef?: string;
  worktreeEpoch?: number;
}

export interface ConsoleRawLease {
  leaseId?: string;
  id?: string;
  sessionId?: string;
  branch?: string;
  owner?: string;
  path?: string;
  symbol?: string;
}

export interface ConsoleRawSubagentDef {
  name?: string;
  id?: string;
  description?: string;
  model?: string;
  modelTier?: string;
  isolation?: string;
  sourcePath?: string;
  source?: string;
}

export type ConsoleSubagentsInput =
  | ConsoleRawSubagentDef[]
  | { subagents?: ConsoleRawSubagentDef[]; definitions?: ConsoleRawSubagentDef[] }
  | null;

export function buildConsoleSubagentView({
  sessions = [],
  activeSessionId = '',
  subagents = null,
  leases = [],
}: {
  sessions?: ConsoleRawSession[];
  activeSessionId?: string;
  subagents?: ConsoleSubagentsInput;
  leases?: ConsoleRawLease[];
} = {}): ConsoleSubagentView {
  const leaseList = Array.isArray(leases) ? leases : [];
  const sessionList = Array.isArray(sessions) ? sessions : [];
  const leasesBySession = new Map<string, ConsoleRawLease[]>();
  const leasesByBranch = new Map<string, ConsoleRawLease[]>();
  for (const l of leaseList) {
    if (!l) continue;
    const lSid = String(l.sessionId || '');
    if (lSid) {
      const arr = leasesBySession.get(lSid) || [];
      arr.push(l);
      leasesBySession.set(lSid, arr);
    }
    if (l.branch) {
      const arr = leasesByBranch.get(l.branch) || [];
      arr.push(l);
      leasesByBranch.set(l.branch, arr);
    }
  }

  const worktrees: ConsoleSubagentWorktree[] = sessionList
    .filter((s) => s && (s.sessionId || s.id))
    .map((s) => {
      const sid = String(s.sessionId || s.id).trim();
      const parentId = String(s.parentSessionId || s.meta?.parentSessionId || '').trim();
      const branch = String(s.branch || sid).trim();
      const isChild = Boolean(
        parentId
        || branch.startsWith('subagent/')
        || branch.startsWith('ultracode/')
      );
      const matched = new Set<ConsoleRawLease>([
        ...(leasesBySession.get(sid) || []),
        ...(leasesByBranch.get(branch) || []),
      ]);
      const heldLeases = Array.from(matched).map((l) => ({
        id: String(l?.leaseId || l?.id || ''),
        owner: String(l?.owner || ''),
        path: String(l?.path || ''),
        symbol: String(l?.symbol || ''),
      }));
      return {
        sessionId: sid,
        title: String(s.title || sid).trim().slice(0, 80),
        branch,
        baseRef: String(s.baseRef || 'HEAD').trim(),
        worktreeEpoch: Number.isFinite(Number(s.worktreeEpoch)) ? Math.max(0, Math.floor(Number(s.worktreeEpoch))) : 0,
        isActive: Boolean(activeSessionId && sid === activeSessionId),
        isChild: Boolean(sid !== activeSessionId && isChild),
        parentSessionId: parentId,
        leases: heldLeases,
        canMerge: Boolean(activeSessionId && sid !== activeSessionId && isChild),
      };
    });

  const childWorktrees = worktrees.filter((w) => w.canMerge);
  const rawDefs: ConsoleRawSubagentDef[] = Array.isArray(subagents)
    ? subagents
    : Array.isArray(subagents?.subagents)
      ? subagents.subagents
      : Array.isArray(subagents?.definitions)
        ? subagents.definitions
        : [];
  const definitions = rawDefs.slice(0, 24).map((d) => ({
    name: String(d?.name || d?.id || 'subagent').trim().slice(0, 64),
    description: String(d?.description || '').trim().slice(0, 140),
    model: String(d?.model || d?.modelTier || 'default').trim().slice(0, 48),
    isolation: String(d?.isolation || 'shared').trim().slice(0, 24),
    source: String(d?.sourcePath || d?.source || '').trim().slice(0, 96),
  }));

  return {
    worktrees,
    childWorktrees,
    definitions,
    activeLeaseCount: leaseList.filter(Boolean).length,
  };
}

export interface ConsoleDecisionItem {
  id: string;
  kind: 'hook' | 'classifier' | 'exec_approval' | 'team_permission';
  status: 'allowed' | 'blocked' | 'pending' | 'info';
  title: string;
  detail: string;
  event: string;
  exitCode: number | null;
  at: string;
  requestId: string;
}

export interface ConsoleHookRun {
  id?: string | number;
  blocked?: boolean;
  exitCode?: number | string;
  ok?: boolean;
  event?: string;
  toolName?: string;
  summary?: string;
  message?: string;
  stderr?: string;
  at?: string;
  finishedAt?: string;
}

export interface ConsoleHooksConfigInput {
  hooks?: unknown[];
  recentRuns?: ConsoleHookRun[];
}

export interface ConsoleSecurityPolicyInput {
  mode?: string;
  allowRules?: unknown[];
  denyRules?: unknown[];
  policy?: {
    mode?: string;
    allowRules?: unknown[];
    denyRules?: unknown[];
  };
}

export interface ConsolePendingExecInput {
  commandLine?: string;
  command?: string;
  matchedRule?: string;
  mode?: string;
}

export interface ConsoleTeamPermissionInput {
  requestId?: string | number;
  id?: string | number;
  status?: string;
  agentName?: string;
  toolName?: string;
  summary?: string;
  risk?: string;
  createdAt?: string;
  decidedAt?: string;
}

export function buildConsoleDecisionsView({
  hooksConfig = null,
  securityPolicy = null,
  pendingExec = null,
  teamPermissions = [],
}: {
  hooksConfig?: ConsoleHooksConfigInput | null;
  securityPolicy?: ConsoleSecurityPolicyInput | null;
  pendingExec?: ConsolePendingExecInput | null;
  teamPermissions?: ConsoleTeamPermissionInput[];
} = {}) {
  const items: ConsoleDecisionItem[] = [];
  const permList = Array.isArray(teamPermissions) ? teamPermissions : [];
  for (const p of permList) {
    if (!p) continue;
    const rawStatus = String(p.status || 'pending').toLowerCase();
    const status: ConsoleDecisionItem['status'] =
      rawStatus === 'pending'
        ? 'pending'
        : rawStatus.startsWith('approved')
          ? 'allowed'
          : 'blocked';
    items.push({
      id: `perm:${String(p.requestId || p.id || items.length)}`,
      kind: 'team_permission',
      status,
      title: `${String(p.agentName || 'agent')} → ${String(p.toolName || 'tool')}`,
      detail: String(p.summary || p.risk || '').slice(0, 180),
      event: String(p.risk || 'medium'),
      exitCode: null,
      at: String(p.createdAt || p.decidedAt || ''),
      requestId: String(p.requestId || p.id || ''),
    });
  }

  if (pendingExec && (pendingExec.commandLine || pendingExec.command)) {
    const execMeta = pendingExec as ConsolePendingExecInput & { at?: string; createdAt?: string };
    items.unshift({
      id: 'exec:pending',
      kind: 'exec_approval',
      status: 'pending',
      title: `Approval required: ${String(pendingExec.commandLine || pendingExec.command).slice(0, 80)}`,
      detail: String(pendingExec.matchedRule || pendingExec.mode || 'auto-mode gate'),
      event: 'PreToolUse',
      exitCode: null,
      at: String(execMeta.at || execMeta.createdAt || ''),
      requestId: '',
    });
  }

  const recentRuns: ConsoleHookRun[] = Array.isArray(hooksConfig?.recentRuns) ? hooksConfig.recentRuns : [];
  for (let i = recentRuns.length - 1; i >= 0; i -= 1) {
    const run = recentRuns[i];
    if (!run) continue;
    const blocked = Boolean(run.blocked || Number(run.exitCode) === 2);
    const failed = !blocked && run.ok === false;
    items.push({
      id: `hook:${String(run.id || i)}`,
      kind: 'hook',
      status: blocked ? 'blocked' : failed ? 'blocked' : 'allowed',
      title: `${String(run.event || 'Hook')}${run.toolName ? ` · ${String(run.toolName)}` : ''}`,
      detail: String(run.summary || run.message || run.stderr || (blocked ? 'Blocked (exit 2)' : 'Passed')).slice(0, 180),
      event: String(run.event || 'Hook'),
      exitCode:
        run.exitCode !== undefined && run.exitCode !== null && run.exitCode !== '' && Number.isFinite(Number(run.exitCode))
          ? Number(run.exitCode)
          : null,
      at: String(run.at || run.finishedAt || ''),
      requestId: '',
    });
  }

  const visibleItems = items.slice(0, 40);
  const pendingCount = visibleItems.filter((i) => i.status === 'pending').length;
  const blockedCount = visibleItems.filter((i) => i.status === 'blocked').length;
  const allowedCount = visibleItems.filter((i) => i.status === 'allowed').length;
  const mode = String(securityPolicy?.policy?.mode || securityPolicy?.mode || 'auto').trim();
  const allowRules = Array.isArray(securityPolicy?.policy?.allowRules)
    ? securityPolicy.policy.allowRules
    : Array.isArray(securityPolicy?.allowRules)
      ? securityPolicy.allowRules
      : [];
  const denyRules = Array.isArray(securityPolicy?.policy?.denyRules)
    ? securityPolicy.policy.denyRules
    : Array.isArray(securityPolicy?.denyRules)
      ? securityPolicy.denyRules
      : [];

  return {
    mode,
    allowRuleCount: allowRules.length,
    denyRuleCount: denyRules.length,
    hookCount: Array.isArray(hooksConfig?.hooks) ? hooksConfig.hooks.length : 0,
    pendingCount,
    blockedCount,
    allowedCount,
    totalItemCount: items.length,
    items: visibleItems,
  };
}

export interface ConsoleDiffDataInput {
  totalFiles?: number;
  totalAdditions?: number;
  totalDeletions?: number;
}

export interface ConsoleDraHunk {
  hunkId?: string;
  id?: string;
  filePath?: string;
  path?: string;
  header?: string;
  functionName?: string;
  flag?: string;
  classification?: string;
  category?: string;
  reason?: string;
  summary?: string;
  severity?: string;
  flagged?: boolean;
  autoRevertible?: boolean;
}

export interface ConsoleDraAnalysis {
  hunks?: ConsoleDraHunk[];
  totalHunks?: number;
  flaggedHunks?: number;
  churnRatio?: number;
  summary?: string;
}

export interface ConsoleDraReportInput extends ConsoleDraAnalysis {
  before?: ConsoleDraAnalysis;
  after?: ConsoleDraAnalysis;
}

export function buildConsoleDraOverlay({
  diffData = null,
  draReport = null,
}: {
  diffData?: ConsoleDiffDataInput | null;
  draReport?: ConsoleDraReportInput | null;
} = {}) {
  const analysis = draReport?.after || draReport?.before || draReport || null;
  const rawHunks: ConsoleDraHunk[] = Array.isArray(analysis?.hunks)
    ? analysis.hunks
    : Array.isArray(draReport?.before?.hunks)
      ? draReport.before.hunks
      : [];
  const flaggedHunks = rawHunks
    .filter((h) => h && (h.flagged || (h.classification && h.classification !== 'clean' && h.classification !== 'aligned')))
    .map((h) => ({
      hunkId: String(h.hunkId || h.id || ''),
      filePath: String(h.filePath || h.path || ''),
      header: String(h.header || h.functionName || '').slice(0, 96),
      flag: String(h.flag || h.classification || h.category || 'residue').slice(0, 48),
      reason: String(h.reason || h.summary || '').slice(0, 180),
      severity: String(h.severity || (h.autoRevertible ? 'warn' : 'info')),
      revertable: Boolean(h.hunkId || h.id),
    }));

  const byFile: Record<string, typeof flaggedHunks> = {};
  for (const h of flaggedHunks) {
    if (!h.filePath) continue;
    if (!byFile[h.filePath]) byFile[h.filePath] = [];
    byFile[h.filePath].push(h);
  }

  return {
    totalFiles: Number(diffData?.totalFiles || 0),
    totalAdditions: Number(diffData?.totalAdditions || 0),
    totalDeletions: Number(diffData?.totalDeletions || 0),
    totalHunks: Number(analysis?.totalHunks ?? rawHunks.length),
    flaggedCount: Number(analysis?.flaggedHunks ?? flaggedHunks.length),
    churnRatio: Number(analysis?.churnRatio || 0),
    summary: String(draReport?.summary || analysis?.summary || ''),
    flaggedHunks,
    byFile,
  };
}

export interface ConsoleStratumNote {
  stale?: boolean;
  [key: string]: unknown;
}

export interface ConsoleStratumInput {
  ok?: boolean;
  repoKey?: string;
  l0?: {
    headCommit?: string;
    fileCount?: number;
    symbolCount?: number;
    coChangeEdgeCount?: number;
    files?: unknown[];
    symbols?: unknown[];
    coChangeEdges?: unknown[];
  };
  l1Notes?: ConsoleStratumNote[];
  l2Ledger?: Array<Record<string, unknown>>;
  rejectedPromotions?: Array<Record<string, unknown>>;
}

export function buildConsoleStratumView(stratumData: ConsoleStratumInput | null = null) {
  if (!stratumData || !stratumData.ok) {
    return {
      ready: false,
      repoKey: '',
      headCommit: '',
      l0FileCount: 0,
      l0SymbolCount: 0,
      l0CoChangeEdges: 0,
      l1FreshNotes: [] as ConsoleStratumNote[],
      l1StaleNotes: [] as ConsoleStratumNote[],
      l1Total: 0,
      l2Runs: [] as Array<Record<string, unknown>>,
      rejectedPromotions: [] as Array<Record<string, unknown>>,
    };
  }
  const l0 = stratumData.l0 || {};
  const l1All: ConsoleStratumNote[] = Array.isArray(stratumData.l1Notes) ? stratumData.l1Notes : [];
  const l1FreshNotes = l1All.filter((n) => n && !n.stale);
  const l1StaleNotes = l1All.filter((n) => n && n.stale);
  const l2Runs: Array<Record<string, unknown>> = Array.isArray(stratumData.l2Ledger)
    ? stratumData.l2Ledger.slice(-10).reverse()
    : [];
  const rejectedPromotions: Array<Record<string, unknown>> = Array.isArray(stratumData.rejectedPromotions)
    ? stratumData.rejectedPromotions.slice(-8).reverse()
    : [];
  return {
    ready: true,
    repoKey: String(stratumData.repoKey || ''),
    headCommit: String(l0.headCommit || '').slice(0, 12),
    l0FileCount: Number(l0.fileCount ?? (Array.isArray(l0.files) ? l0.files.length : 0)),
    l0SymbolCount: Number(l0.symbolCount ?? (Array.isArray(l0.symbols) ? l0.symbols.length : 0)),
    l0CoChangeEdges: Number(
      l0.coChangeEdgeCount ?? (Array.isArray(l0.coChangeEdges) ? l0.coChangeEdges.length : 0)
    ),
    l1FreshNotes,
    l1StaleNotes,
    l1Total: l1All.length,
    l2Runs,
    rejectedPromotions,
  };
}

export function computeConsoleActionState({
  activeSession = null,
  pendingExec = null,
  teamPermissions = [],
  checkpoints = [],
  subagentWorktrees = [],
  diffData = null,
}: {
  activeSession?: ConsoleRawSession | null;
  pendingExec?: ConsolePendingExecInput | null;
  teamPermissions?: ConsoleTeamPermissionInput[];
  checkpoints?: unknown[];
  subagentWorktrees?: unknown[];
  diffData?: ConsoleDiffDataInput | null;
} = {}) {
  const hasSession = Boolean(activeSession && (activeSession.sessionId || activeSession.id));
  const pendingTeam = (Array.isArray(teamPermissions) ? teamPermissions : []).filter(
    (p) => String(p?.status || '').toLowerCase() === 'pending'
  );
  const pendingApprovals = pendingTeam.length + (pendingExec ? 1 : 0);
  const cpCount = Array.isArray(checkpoints) ? checkpoints.length : 0;
  const childCount = Array.isArray(subagentWorktrees) ? subagentWorktrees.length : 0;
  const hasChanges = Number(diffData?.totalFiles || 0) > 0;
  return {
    canApprove: pendingApprovals > 0,
    pendingApprovals,
    canRewind: hasSession && cpCount > 0,
    checkpointCount: cpCount,
    canMerge: hasSession && childCount > 0,
    mergeCandidateCount: childCount,
    canOpenDraftPr: hasSession,
    hasChanges,
  };
}
