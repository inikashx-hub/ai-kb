/**
 * Pure runtime-agnostic Code-Pack Repo/CI Slot Connectors and Code-Native UI Chrome copy.
 * Supports GitHub, GitLab, Linear, CI, and optional Google Workspace fallback for the
 * Code pack's 3 slots (architecture, code, ops) without exposing secrets to client code.
 * Zero Node/DOM globals.
 */

export type SlotConnectorProvider = 'github' | 'gitlab' | 'linear' | 'ci' | 'google_workspace';

export const SLOT_CONNECTOR_PROVIDERS: SlotConnectorProvider[] = [
  'github',
  'gitlab',
  'linear',
  'ci',
  'google_workspace',
];

export const CODE_PACK_SLOT_IDS = ['architecture', 'code', 'ops'] as const;

export interface SlotConnectorPublicView {
  slotId: string;
  provider: SlotConnectorProvider;
  label: string;
  repoSlug: string;
  targetBranch: string;
  apiBaseUrl: string;
  ciWorkflow: string;
  projectKey: string;
  enabled: boolean;
  connected: boolean;
  hasToken: boolean;
  maskedToken: string;
  updatedAt: string;
}

export interface SlotConnectorRecord extends Omit<SlotConnectorPublicView, 'hasToken' | 'maskedToken' | 'connected'> {
  token: string;
}

export interface SlotConnectorValidationResult {
  ok: boolean;
  errors: string[];
  normalized: {
    slotId: string;
    provider: SlotConnectorProvider;
    label: string;
    repoSlug: string;
    targetBranch: string;
    apiBaseUrl: string;
    ciWorkflow: string;
    projectKey: string;
    enabled: boolean;
    token?: string;
    clearToken: boolean;
  } | null;
}

export interface CodePackBriefInput {
  sessions: Array<{
    sessionId?: string;
    title?: string;
    branch?: string;
    modifiedCount?: number;
    additions?: number;
    deletions?: number;
    errorCount?: number;
    warningCount?: number;
    prCount?: number;
  }>;
  connectors: SlotConnectorPublicView[];
  openPrCount?: number;
  failingChecksCount?: number;
  activeBranch?: string;
}

export interface CodePackBriefSummary {
  headline: string;
  subtitle: string;
  connectedSlotsCount: number;
  totalSlotsCount: number;
  sessionCount: number;
  modifiedFilesCount: number;
  errorCount: number;
  warningCount: number;
  failingChecksCount: number;
  openPrCount: number;
  rows: Array<{ tag: string; tone: 'accent' | 'ok' | 'warn' | 'err'; text: string }>;
}

export interface DomainPackStarterButton {
  label: string;
  starter: string;
}

export interface DomainPackChromeCopy {
  isCodePack: boolean;
  quickActionLabel: string;
  briefKicker: string;
  briefIdleHeadline: string;
  briefLocalHeadline: string;
  briefIdleSubtitle: string;
  briefPrimaryBtn: string;
  briefPrimaryPrompt: string;
  briefSecondaryBtn: string;
  briefTertiaryBtn: string;
  briefAccountsBtn: string;
  statusReadyLabel: string;
  statusOfflineLabel: string;
  statusKeysPrefix: string;
  contextSummaryLabel: string;
  inputPlaceholder: string;
  inputAriaLabel: string;
  emptySubtitle: string;
  workerFallbackTitle: string;
  starterButtons: DomainPackStarterButton[];
}

export type PackProfileKind = 'code' | 'study' | 'research';

export interface PackFunctionScope {
  profile: PackProfileKind;
  isCodePack: boolean;
  isStudyPack: boolean;
  showStudio: boolean;
  showAudioCoach: boolean;
  showCardsDueStat: boolean;
  showCodeWorkbench: boolean;
  showCodeSlashTools: boolean;
  showRepoConnectors: boolean;
  navPacksLabel: string;
  navJourneyLabel: string;
  mobileArtifactsLabel: string;
  moreMenuAriaLabel: string;
  packKindLabel: string;
}

export const CODE_ONLY_SLASH_COMMANDS = new Set<string>([
  'code',
  'diff',
  'test',
  'lsp',
  'goal',
  'loop',
  'security',
  'security-review',
  'ship',
  'hooks',
  'skills',
  'skill-doctor',
  'plugin',
  'team',
  'permissions',
  'sandbox',
  'mode',
  'teleport',
  'handoff',
  'resume',
  'cli',
  'ide',
  'rewind',
]);

export function isCodeOnlySlashCommand(cmd = ''): boolean {
  return CODE_ONLY_SLASH_COMMANDS.has(String(cmd || '').trim().toLowerCase().replace(/^\/+/, ''));
}

export function getPackFunctionScope(pack: any): PackFunctionScope {
  if (isCodeDomainPack(pack)) {
    return {
      profile: 'code',
      isCodePack: true,
      isStudyPack: false,
      showStudio: false,
      showAudioCoach: false,
      showCardsDueStat: false,
      showCodeWorkbench: true,
      showCodeSlashTools: true,
      showRepoConnectors: true,
      navPacksLabel: 'Docs',
      navJourneyLabel: 'Risk Log',
      mobileArtifactsLabel: 'Artifacts / Code',
      moreMenuAriaLabel: 'Additional code tools',
      packKindLabel: 'Code & Repo Pack',
    };
  }
  const id = String(pack?.id || '').trim().toLowerCase();
  const isResearch = id === 'general-research';
  return {
    profile: isResearch ? 'research' : 'study',
    isCodePack: false,
    isStudyPack: !isResearch,
    showStudio: true,
    showAudioCoach: true,
    showCardsDueStat: true,
    showCodeWorkbench: false,
    showCodeSlashTools: false,
    showRepoConnectors: false,
    navPacksLabel: 'Packs',
    navJourneyLabel: isResearch ? 'Gap Log' : 'Journey',
    mobileArtifactsLabel: 'Artifacts',
    moreMenuAriaLabel: isResearch ? 'Additional research tools' : 'Additional study tools',
    packKindLabel: isResearch ? 'Research Pack' : 'Study & Exam Pack',
  };
}

export const PROVIDER_LABELS: Record<SlotConnectorProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  linear: 'Linear',
  ci: 'CI / Actions',
  google_workspace: 'Google Workspace',
};

export const DEFAULT_API_BASE_URLS: Record<SlotConnectorProvider, string> = {
  github: 'https://api.github.com',
  gitlab: 'https://gitlab.com/api/v4',
  linear: 'https://api.linear.app/graphql',
  ci: 'https://api.github.com',
  google_workspace: 'https://www.googleapis.com',
};

export const DEFAULT_CODE_SLOT_BINDINGS: Record<string, { provider: SlotConnectorProvider; label: string; targetBranch: string }> = {
  architecture: { provider: 'github', label: 'RFCs & Design Docs Repo', targetBranch: 'main' },
  code: { provider: 'github', label: 'Primary Source Repo & PRs', targetBranch: 'main' },
  ops: { provider: 'ci', label: 'CI/CD Pipeline & Incidents', targetBranch: 'main' },
};

export function isCodeDomainPack(pack: any): boolean {
  if (!pack || typeof pack !== 'object') return false;
  const id = String(pack.id || '').trim().toLowerCase();
  if (id === 'software-engineering' || id === 'code' || id.startsWith('code-')) return true;
  if (pack.capabilities?.codeNativeChrome === true) return true;
  const slotIds = Array.isArray(pack.workspaceSlots)
    ? pack.workspaceSlots.map((s: any) => String(s?.id || '').toLowerCase())
    : [];
  return slotIds.includes('architecture') && slotIds.includes('code') && slotIds.includes('ops');
}

export function normalizeSlotConnectorProvider(raw: unknown, fallback: SlotConnectorProvider = 'github'): SlotConnectorProvider {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'github' || s === 'gh') return 'github';
  if (s === 'gitlab' || s === 'gl') return 'gitlab';
  if (s === 'linear') return 'linear';
  if (s === 'ci' || s === 'actions' || s === 'github_actions' || s === 'gitlab_ci' || s === 'buildkite' || s === 'circleci') return 'ci';
  if (s === 'google_workspace' || s === 'google' || s === 'workspace' || s === 'gws') return 'google_workspace';
  return fallback;
}

export function maskConnectorSecret(token = ''): string {
  const t = String(token || '').trim();
  if (!t) return '';
  if (t.length <= 6) return '••••••';
  const prefix = t.includes('_') ? `${t.split('_')[0]}_` : t.slice(0, 3);
  const tail = t.slice(-4);
  return `${prefix}••••${tail}`;
}

export function serializePublicConnectorBinding(record: Partial<SlotConnectorRecord> & { slotId: string }): SlotConnectorPublicView {
  const slotId = String(record.slotId || '').trim().toLowerCase();
  const defaults = DEFAULT_CODE_SLOT_BINDINGS[slotId] || {
    provider: 'github' as SlotConnectorProvider,
    label: `${slotId} connector`,
    targetBranch: 'main',
  };
  const provider = normalizeSlotConnectorProvider(record.provider, defaults.provider);
  const token = String(record.token || '').trim();
  const repoSlug = String(record.repoSlug || '').trim();
  const projectKey = String(record.projectKey || '').trim();
  const ciWorkflow = String(record.ciWorkflow || '').trim();
  const targetBranch = String(record.targetBranch || defaults.targetBranch || 'main').trim() || 'main';
  const apiBaseUrl = String(record.apiBaseUrl || DEFAULT_API_BASE_URLS[provider] || '').trim();
  const enabled = record.enabled !== undefined ? Boolean(record.enabled) : true;
  const connected = enabled && Boolean(repoSlug || projectKey || ciWorkflow || token);
  return {
    slotId,
    provider,
    label: String(record.label || defaults.label).trim().slice(0, 80),
    repoSlug: repoSlug.slice(0, 140),
    targetBranch: targetBranch.slice(0, 120),
    apiBaseUrl: apiBaseUrl.slice(0, 200),
    ciWorkflow: ciWorkflow.slice(0, 120),
    projectKey: projectKey.slice(0, 80),
    enabled,
    connected,
    hasToken: Boolean(token),
    maskedToken: maskConnectorSecret(token),
    updatedAt: String(record.updatedAt || ''),
  };
}

function isBlockedInternalHost(hostname = ''): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata.internal') return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^127\./.test(h) || h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  return false;
}

export function validateApiBaseUrl(raw = '', provider: SlotConnectorProvider = 'github'): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim() || DEFAULT_API_BASE_URLS[provider];
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'API Base URL must be a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'API Base URL must use https://.' };
  }
  if (isBlockedInternalHost(parsed.hostname)) {
    return { ok: false, error: 'API Base URL cannot target localhost or private/metadata network addresses.' };
  }
  return { ok: true, url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}

export function validateRepoConnectorInput(slotIdInput: string, raw: any = {}): SlotConnectorValidationResult {
  const errors: string[] = [];
  const slotId = String(slotIdInput || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slotId)) {
    errors.push('Invalid slot identifier.');
  }

  const defaults = DEFAULT_CODE_SLOT_BINDINGS[slotId] || {
    provider: 'github' as SlotConnectorProvider,
    label: `${slotId || 'slot'} connector`,
    targetBranch: 'main',
  };
  const provider = normalizeSlotConnectorProvider(raw?.provider, defaults.provider);
  const label = String(raw?.label || defaults.label).trim().slice(0, 80) || defaults.label;
  const repoSlug = String(raw?.repoSlug || '').trim().slice(0, 140);
  const projectKey = String(raw?.projectKey || '').trim().slice(0, 80);
  const ciWorkflow = String(raw?.ciWorkflow || '').trim().slice(0, 120);
  const targetBranch = String(raw?.targetBranch || defaults.targetBranch || 'main').trim().slice(0, 120) || 'main';
  const enabled = raw?.enabled !== undefined ? Boolean(raw.enabled) : true;
  const clearToken = Boolean(raw?.clearToken);

  const apiRes = validateApiBaseUrl(raw?.apiBaseUrl || '', provider);
  if (apiRes.ok === false) {
    errors.push(apiRes.error);
  }

  if (repoSlug && !/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/.test(repoSlug)) {
    errors.push('Repository must use owner/repo format (or group/subgroup/repo).');
  }
  if (targetBranch && (targetBranch.includes('..') || /[\s~^:?*[\\\x00-\x1f]/.test(targetBranch))) {
    errors.push('Target branch contains invalid git ref characters.');
  }
  if (projectKey && !/^[A-Za-z0-9._-]{1,80}$/.test(projectKey)) {
    errors.push('Project / Team key may only contain letters, digits, dots, underscores, and hyphens.');
  }
  if (ciWorkflow && /[\r\n<>]/.test(ciWorkflow)) {
    errors.push('CI workflow name contains invalid characters.');
  }

  if (provider !== 'google_workspace') {
    if (provider === 'linear' && !projectKey && !repoSlug) {
      errors.push('Linear slot requires a Team/Project key (e.g. ENG).');
    } else if ((provider === 'github' || provider === 'gitlab') && !repoSlug) {
      errors.push(`${PROVIDER_LABELS[provider]} slot requires a repository (owner/repo).`);
    } else if (provider === 'ci' && !repoSlug && !ciWorkflow) {
      errors.push('CI slot requires a repository (owner/repo) or workflow name.');
    }
  }

  let token: string | undefined;
  if (typeof raw?.token === 'string' && raw.token.trim()) {
    const cleaned = raw.token.trim();
    if (cleaned.length > 512) {
      errors.push('Access token is unexpectedly long.');
    } else {
      token = cleaned;
    }
  }

  if (errors.length) {
    return { ok: false, errors, normalized: null };
  }

  return {
    ok: true,
    errors: [],
    normalized: {
      slotId,
      provider,
      label,
      repoSlug,
      targetBranch,
      apiBaseUrl: apiRes.ok ? apiRes.url : DEFAULT_API_BASE_URLS[provider],
      ciWorkflow,
      projectKey,
      enabled,
      ...(token !== undefined ? { token } : {}),
      clearToken,
    },
  };
}

export function buildCodePackBriefSummary(input: CodePackBriefInput): CodePackBriefSummary {
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const connectors = Array.isArray(input.connectors) ? input.connectors : [];
  const connected = connectors.filter(c => c.connected);
  const modifiedFilesCount = sessions.reduce((acc, s) => acc + Math.max(0, Number(s.modifiedCount) || 0), 0);
  const errorCount = sessions.reduce((acc, s) => acc + Math.max(0, Number(s.errorCount) || 0), 0);
  const warningCount = sessions.reduce((acc, s) => acc + Math.max(0, Number(s.warningCount) || 0), 0);
  const openPrCount = Math.max(0, Number(input.openPrCount) || sessions.reduce((acc, s) => acc + Math.max(0, Number(s.prCount) || 0), 0));
  const failingChecksCount = Math.max(0, Number(input.failingChecksCount) || errorCount);

  const primaryBranch = input.activeBranch || sessions[0]?.branch || '';
  const totalSlotsCount = Math.max(3, connectors.length || 3);

  const parts: string[] = [];
  if (sessions.length > 0) {
    parts.push(`${sessions.length} worktree${sessions.length === 1 ? '' : 's'}${primaryBranch ? ` (${primaryBranch})` : ''}`);
  } else {
    parts.push('Repo ready');
  }
  parts.push(`${modifiedFilesCount} modified`);
  if (failingChecksCount > 0) {
    parts.push(`${failingChecksCount} failing check${failingChecksCount === 1 ? '' : 's'}`);
  } else {
    parts.push('0 failing checks');
  }
  if (openPrCount > 0) {
    parts.push(`${openPrCount} open PR${openPrCount === 1 ? '' : 's'}`);
  }
  if (connected.length > 0) {
    parts.push(`${connected.length}/${totalSlotsCount} Repo/CI slots linked`);
  }

  const headline =
    connected.length > 0 || sessions.length > 0
      ? parts.join(' · ')
      : 'Local Repo Status ready · Connect GitHub/GitLab/Linear/CI slots in Sign In';

  const subtitle =
    connected.length > 0
      ? `Linked: ${connected.map(c => `${c.slotId}→${PROVIDER_LABELS[c.provider]}${c.repoSlug ? ` (${c.repoSlug}@${c.targetBranch})` : c.projectKey ? ` (${c.projectKey})` : ''}`).join(' · ')}`
      : 'No remote GitHub, GitLab, Linear, or CI slots connected yet. Local git worktrees & diagnostics remain active.';

  const rows: CodePackBriefSummary['rows'] = [];
  if (sessions.length > 0) {
    sessions.slice(0, 3).forEach(s => {
      const errs = Math.max(0, Number(s.errorCount) || 0);
      rows.push({
        tag: errs > 0 ? 'Failing' : 'Worktree',
        tone: errs > 0 ? 'err' : 'accent',
        text: `${s.title || s.sessionId || 'Coding session'} · ${s.branch || 'main'} · ${Number(s.modifiedCount) || 0} changed${errs > 0 ? ` · ${errs} error${errs === 1 ? '' : 's'}` : ''}`,
      });
    });
  }
  connected.slice(0, 3).forEach(c => {
    const target = c.repoSlug ? `${c.repoSlug}@${c.targetBranch}` : c.projectKey || c.ciWorkflow || 'Configured';
    rows.push({
      tag: PROVIDER_LABELS[c.provider],
      tone: 'ok',
      text: `${c.slotId}: ${target}${c.ciWorkflow && c.repoSlug ? ` · ${c.ciWorkflow}` : ''}`,
    });
  });
  if (openPrCount > 0) {
    rows.push({
      tag: 'PR Stack',
      tone: 'warn',
      text: `${openPrCount} open PR / stacked branch${openPrCount === 1 ? '' : 'es'} awaiting review or CI green`,
    });
  }

  return {
    headline,
    subtitle,
    connectedSlotsCount: connected.length,
    totalSlotsCount,
    sessionCount: sessions.length,
    modifiedFilesCount,
    errorCount,
    warningCount,
    failingChecksCount,
    openPrCount,
    rows,
  };
}

export function getDomainPackChromeCopy(pack: any): DomainPackChromeCopy {
  if (isCodeDomainPack(pack)) {
    return {
      isCodePack: true,
      quickActionLabel: 'Code Worktree',
      briefKicker: 'Repo & CI Brief',
      briefIdleHeadline: 'Repo Status ready · Connect GitHub/GitLab/Linear/CI slots in Sign In',
      briefLocalHeadline: 'Local Repo Status ready · Connect GitHub/GitLab/Linear/CI slots for live PR & CI sync',
      briefIdleSubtitle: 'Connect GitHub, GitLab, Linear, or CI targets per slot in Sign In to surface open PRs, failing checks, and branch targets.',
      briefPrimaryBtn: 'Start Code Task',
      briefPrimaryPrompt: '/code Inspect git status, failing checks/diagnostics, and open diff in the active worktree.',
      briefSecondaryBtn: 'Create Follow-Up Task',
      briefTertiaryBtn: 'Open Repo & CI Slots',
      briefAccountsBtn: 'Repo & CI Connectors',
      statusReadyLabel: 'Local code mode · Ready',
      statusOfflineLabel: 'Local code mode · Offline-ready',
      statusKeysPrefix: 'Local code mode',
      contextSummaryLabel: 'Live context · Type to target relevant repo files, symbols & docs dynamically',
      inputPlaceholder: 'Ask about this repo, /code, /lsp, /security, /ship, /plan (Shift+Tab), or /dispatch...',
      inputAriaLabel: 'Ask your code coordinator',
      emptySubtitle: 'Grounded in your isolated Git worktree, repo docs, LSP symbols & CI status. Pick a quick starter or type below:',
      workerFallbackTitle: 'Focused Code Worker',
      starterButtons: [
        {
          label: 'Repo Status & Diff',
          starter: '/code Inspect git status, modified files, and summarize the current worktree diff.',
        },
        {
          label: 'Fix Failing Tests',
          starter: '/code Run diagnostics and tests, pinpoint any failures, and propose minimal fixes.',
        },
        {
          label: 'Review Open PRs',
          starter: '/code Review the active branch stack, open PR changes, and flag security risks.',
        },
        {
          label: 'Dispatch Parallel Audit',
          starter: '/dispatch Audit security risks || Check test coverage gaps || Review API contract edges',
        },
      ],
    };
  }

  return {
    isCodePack: false,
    quickActionLabel: 'Daily Practice',
    briefKicker: "Today's Brief",
    briefIdleHeadline: 'Study Brief ready · Connect Google Workspace in Sign In for live triage',
    briefLocalHeadline: 'Local Study Radar ready · Connect Google Workspace in Sign In for live Calendar/Gmail sync',
    briefIdleSubtitle: 'Connect Google Workspace accounts in Sign In for live Calendar, Gmail & Tasks triage.',
    briefPrimaryBtn: 'Start Practice Worker',
    briefPrimaryPrompt: "Create a high-yield daily practice drill targeting today's weakest topics.",
    briefSecondaryBtn: 'Add to Google Tasks',
    briefTertiaryBtn: 'Schedule Study Block',
    briefAccountsBtn: 'Workspace Accounts',
    statusReadyLabel: 'Local study mode · Ready',
    statusOfflineLabel: 'Local study mode · Offline-ready',
    statusKeysPrefix: 'Local study mode',
    contextSummaryLabel: 'Live context · Type to target relevant study slices dynamically',
    inputPlaceholder: 'Ask a doubt, /compact focus, /context, /clear, /btw, or /dispatch...',
    inputAriaLabel: 'Ask your project tutor',
    emptySubtitle: 'Grounded in your 5-Layer MUVERA KB, Mastery Docs, Semantic Clusters & Active Recall. Pick a quick starter or type below:',
    workerFallbackTitle: 'Focused Study Worker',
    starterButtons: [
      {
        label: 'Weak Topics Drill',
        starter: 'Build a fast trap checklist and 3 exam drills from my weakest Quant & Reasoning topics.',
      },
      {
        label: 'Mistake Radar Summary',
        starter: 'Review recent mistakes and create an interactive HTML summary card.',
      },
      {
        label: 'Dispatch Parallel Workers',
        starter: '/dispatch Create parallel Quant Ratio drills || Reasoning Syllogism traps || Banking GA digest',
      },
      {
        label: 'Study Artifact Card',
        starter: "Create an interactive HTML formula & shortcut reference card for today's study topics.",
      },
    ],
  };
}
