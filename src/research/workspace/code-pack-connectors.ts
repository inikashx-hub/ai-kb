export const CODE_PACK_SLOT_IDS: readonly string[] = Object.freeze([
  'architecture',
  'code',
  'ops',
]);

const CODE_PACK_IDS = new Set([
  'software-engineering',
  'coding',
  'code',
  'engineering',
  'swe',
]);

export interface DomainPackLike {
  id?: string;
  packId?: string;
  profile?: string;
  category?: string;
  kind?: string;
  capabilities?: { codingMode?: boolean; [key: string]: unknown };
  autonomousCodingProfile?: unknown;
  workspaceSlots?: Array<string | { id?: string }>;
}

export interface RepoConnectorInput {
  slotId?: unknown;
  provider?: unknown;
  label?: unknown;
  repoSlug?: unknown;
  targetBranch?: unknown;
  apiBaseUrl?: unknown;
  ciWorkflow?: unknown;
  projectKey?: unknown;
  enabled?: unknown;
  clearToken?: unknown;
  token?: unknown;
}

export interface ConnectorBindingRecord extends RepoConnectorInput {
  hasToken?: boolean;
  maskedToken?: string;
  brokered?: boolean;
  brokerHandle?: unknown;
  updatedAt?: string | null;
}

export interface CodeBriefSessionSummary {
  branch?: string;
  modifiedCount?: number;
  errorCount?: number;
  warningCount?: number;
  [key: string]: unknown;
}

export interface CodeBriefConnectorSummary {
  slotId?: string;
  provider?: string;
  connected?: boolean;
  [key: string]: unknown;
}

export function isCodeDomainPack(packOrId: string | DomainPackLike | null | undefined): boolean {
  if (!packOrId) return false;
  if (typeof packOrId === 'string') {
    const clean = packOrId.trim().toLowerCase();
    return CODE_PACK_IDS.has(clean) || clean.includes('software') || clean.includes('coding');
  }
  const id = String(packOrId.id || packOrId.packId || '').trim().toLowerCase();
  const profile = String(packOrId.profile || packOrId.category || packOrId.kind || '').trim().toLowerCase();
  if (CODE_PACK_IDS.has(id)) return true;
  if (profile === 'code' || profile === 'coding' || profile === 'engineering') return true;
  if (packOrId.capabilities?.codingMode === true || packOrId.autonomousCodingProfile) return true;
  if (Array.isArray(packOrId.workspaceSlots)) {
    const slotIds = new Set(
      packOrId.workspaceSlots
        .map(s => String(typeof s === 'string' ? s : s?.id || '').trim().toLowerCase())
    );
    if (slotIds.has('architecture') && slotIds.has('code') && slotIds.has('ops')) return true;
  }
  return id.includes('software-eng') || id.includes('coding-pack');
}

const VALID_SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VALID_REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VALID_BRANCH_RE = /^[A-Za-z0-9._/\-]+$/;

export const SLOT_CONNECTOR_PROVIDERS: readonly string[] = Object.freeze([
  'github',
  'gitlab',
  'linear',
  'ci',
  'github_actions',
  'circleci',
  'jenkins',
  'google_workspace',
  'custom',
]);

export const PROVIDER_LABELS: Record<string, string> = Object.freeze({
  github: 'GitHub',
  gitlab: 'GitLab',
  linear: 'Linear',
  ci: 'CI Pipeline',
  github_actions: 'GitHub Actions',
  circleci: 'CircleCI',
  jenkins: 'Jenkins',
  google_workspace: 'Google Workspace',
  custom: 'Custom Webhook / API',
});

export const DEFAULT_CODE_SLOT_BINDINGS: Record<string, { provider: string; label: string; targetBranch: string }> = Object.freeze({
  architecture: { provider: 'github', label: 'Architecture / RFCs', targetBranch: 'main' },
  code: { provider: 'github', label: 'Primary Repository', targetBranch: 'main' },
  ops: { provider: 'linear', label: 'Issues & Incidents', targetBranch: 'main' },
});

const DEFAULT_API_BASE_URLS: Record<string, string> = Object.freeze({
  github: 'https://api.github.com',
  gitlab: 'https://gitlab.com/api/v4',
  linear: 'https://api.linear.app/graphql',
  ci: 'https://api.github.com',
  github_actions: 'https://api.github.com',
});

export function normalizeSlotConnectorProvider(raw: unknown): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'custom';
  if (s === 'gh' || s === 'github') return 'github';
  if (s === 'gl' || s === 'gitlab') return 'gitlab';
  if (s === 'linear' || s === 'lin') return 'linear';
  if (s === 'ci' || s === 'github_actions' || s === 'gha' || s === 'actions') return 'ci';
  if (s === 'workspace' || s === 'google_workspace' || s === 'gws') return 'google_workspace';
  if (s === 'circleci' || s === 'jenkins') return s;
  return SLOT_CONNECTOR_PROVIDERS.includes(s) ? s : 'custom';
}

export function maskConnectorSecret(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function isBlockedInternalHostname(hostnameRaw: string): boolean {
  const host = String(hostnameRaw || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return true;
  if (host === '169.254.169.254' || host === 'metadata.google.internal') return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (/^169\.254\.\d+\.\d+$/.test(host)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(host)) return true;
  const m172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host)) return true;
  return false;
}

export function validateApiBaseUrl(rawUrl: unknown, provider = 'custom'): { ok: boolean; url: string; error?: string } {
  const clean = String(rawUrl || '').trim();
  if (!clean) {
    return { ok: true, url: DEFAULT_API_BASE_URLS[normalizeSlotConnectorProvider(provider)] || '' };
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return { ok: false, url: '', error: 'apiBaseUrl must be a valid HTTPS URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, url: '', error: 'apiBaseUrl must use HTTPS.' };
  }
  if (isBlockedInternalHostname(parsed.hostname)) {
    return { ok: false, url: '', error: 'apiBaseUrl cannot target loopback, private, or metadata addresses.' };
  }
  return { ok: true, url: parsed.toString().replace(/\/$/, '') };
}

export function validateRepoConnectorInput(slotIdRaw: unknown, inputRaw: RepoConnectorInput = {}) {
  const errors: string[] = [];
  const input: RepoConnectorInput = inputRaw && typeof inputRaw === 'object' ? inputRaw : {};
  const slotId = String(slotIdRaw || input.slotId || '').trim().toLowerCase();
  if (!VALID_SLOT_RE.test(slotId)) {
    errors.push('Slot ID must match /^[a-z0-9][a-z0-9_-]{0,31}$/.');
  }
  const defaultProvider = DEFAULT_CODE_SLOT_BINDINGS[slotId]?.provider || 'custom';
  const provider = normalizeSlotConnectorProvider(input.provider || defaultProvider);
  const label = String(input.label || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.label || slotId).trim().slice(0, 80);

  const repoSlug = String(input.repoSlug || '').trim().slice(0, 160);
  if (repoSlug && (!VALID_REPO_SLUG_RE.test(repoSlug) || repoSlug.includes('..'))) {
    errors.push('repoSlug must be in "owner/repo" format.');
  }

  const targetBranch = String(input.targetBranch || 'main').trim().slice(0, 100);
  if (targetBranch && (!VALID_BRANCH_RE.test(targetBranch) || targetBranch.includes('..') || targetBranch.startsWith('-'))) {
    errors.push('targetBranch contains invalid git ref characters.');
  }

  const apiCheck = validateApiBaseUrl(input.apiBaseUrl, provider);
  if (!apiCheck.ok) {
    errors.push(apiCheck.error || 'apiBaseUrl must be a valid HTTPS URL.');
  }

  const ciWorkflow = String(input.ciWorkflow || '').trim().slice(0, 120);
  const projectKey = String(input.projectKey || '').trim().slice(0, 64);
  if (provider === 'linear' && !projectKey) {
    errors.push('Linear connectors require a projectKey.');
  }

  const enabled = input.enabled !== false;
  const clearToken = Boolean(input.clearToken);
  const token = typeof input.token === 'string' && input.token.trim()
    ? input.token.trim()
    : undefined;

  if (errors.length > 0) {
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
      apiBaseUrl: apiCheck.url,
      ciWorkflow,
      projectKey,
      enabled,
      clearToken,
      token,
    },
  };
}

export function serializePublicConnectorBinding(record: ConnectorBindingRecord = {}) {
  const token = String(record.token || '');
  const slotId = String(record.slotId || '').trim().toLowerCase();
  const hasToken = token.length > 0 || Boolean(record.hasToken);
  const maskedToken = token
    ? maskConnectorSecret(token)
    : String(record.maskedToken || '');
  return {
    slotId,
    provider: normalizeSlotConnectorProvider(record.provider || slotId || 'custom'),
    label: String(record.label || slotId || 'Connector'),
    repoSlug: String(record.repoSlug || ''),
    targetBranch: String(record.targetBranch || 'main'),
    apiBaseUrl: String(record.apiBaseUrl || ''),
    ciWorkflow: String(record.ciWorkflow || ''),
    projectKey: String(record.projectKey || ''),
    enabled: record.enabled !== false,
    connected: Boolean(hasToken || record.repoSlug || record.projectKey),
    hasToken,
    brokered: Boolean(record.brokered || record.brokerHandle),
    maskedToken,
    tokenPreview: maskedToken,
    updatedAt: record.updatedAt || null,
  };
}

export function buildCodePackBriefSummary(input: {
  sessions?: CodeBriefSessionSummary[];
  connectors?: CodeBriefConnectorSummary[];
  openPrCount?: number;
  activeBranch?: string;
} = {}) {
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const connectors = Array.isArray(input.connectors) ? input.connectors : [];
  const totalModifiedFiles = sessions.reduce((acc, s) => acc + Number(s?.modifiedCount || 0), 0);
  const totalErrors = sessions.reduce((acc, s) => acc + Number(s?.errorCount || 0), 0);
  const totalWarnings = sessions.reduce((acc, s) => acc + Number(s?.warningCount || 0), 0);
  const connectedCount = connectors.filter(c => c?.connected).length;
  const totalSlots = connectors.length || CODE_PACK_SLOT_IDS.length;
  const openPrCount = Number(input.openPrCount || 0);
  const activeBranch = String(input.activeBranch || sessions[0]?.branch || 'main');

  const rows: Array<{ tag: string; title: string; detail: string }> = [];
  if (totalErrors > 0) {
    rows.push({
      tag: 'Failing',
      title: `${totalErrors} failing check${totalErrors === 1 ? '' : 's'}`,
      detail: `${totalWarnings} warning${totalWarnings === 1 ? '' : 's'} across active worktree${sessions.length === 1 ? '' : 's'}.`,
    });
  }
  if (openPrCount > 0) {
    rows.push({
      tag: 'PR Stack',
      title: `${openPrCount} open PR${openPrCount === 1 ? '' : 's'}`,
      detail: `Active branch: ${activeBranch}.`,
    });
  }
  if (connectedCount > 0) {
    rows.push({
      tag: 'Connectors',
      title: `${connectedCount}/${totalSlots} Repo/CI slots linked`,
      detail: connectors.filter(c => c?.connected).map(c => `${c.slotId}:${c.provider}`).join(', '),
    });
  }

  let headline = 'Local Repo Status ready';
  if (sessions.length > 0) {
    const parts = [
      `${sessions.length} worktree${sessions.length === 1 ? '' : 's'} (${activeBranch})`,
    ];
    if (totalModifiedFiles > 0) parts.push(`${totalModifiedFiles} modified`);
    if (totalErrors > 0) parts.push(`${totalErrors} failing check${totalErrors === 1 ? '' : 's'}`);
    if (openPrCount > 0) parts.push(`${openPrCount} open PR${openPrCount === 1 ? '' : 's'}`);
    if (connectedCount > 0) parts.push(`${connectedCount}/${totalSlots} Repo/CI slots linked`);
    headline = parts.join(' · ');
  } else if (connectedCount > 0) {
    headline = `Local Repo Status ready · ${connectedCount}/${totalSlots} Repo/CI slots linked`;
  }

  return {
    headline,
    activeBranch,
    sessionCount: sessions.length,
    totalModifiedFiles,
    modifiedFilesCount: totalModifiedFiles,
    totalErrors,
    errorCount: totalErrors,
    totalWarnings,
    warningCount: totalWarnings,
    openPrCount,
    connectedSlots: connectedCount,
    connectedSlotsCount: connectedCount,
    totalSlots,
    rows,
    sessions: sessions.slice(0, 6),
    updatedAt: new Date().toISOString(),
  };
}

export function getPackFunctionScope(packOrId: string | DomainPackLike | null | undefined) {
  const isCodePack = isCodeDomainPack(packOrId);
  return {
    isCodePack,
    profile: isCodePack ? 'code' : 'study',
    packKindLabel: isCodePack ? 'Code Pack' : 'Study Pack',
    showStudio: !isCodePack,
    showAudioCoach: !isCodePack,
    showCardsDueStat: !isCodePack,
    showCodeWorkbench: isCodePack,
    showCodeSlashTools: isCodePack,
    showCodingTools: isCodePack,
    navPacksLabel: isCodePack ? 'Docs' : 'Packs',
    navJourneyLabel: isCodePack ? 'Risk Log' : 'Journey',
    moreMenuAriaLabel: isCodePack ? 'More coding tools' : 'More workspace tools',
  };
}

export function getDomainPackChromeCopy(packOrId: string | DomainPackLike | null | undefined) {
  const isCodePack = isCodeDomainPack(packOrId);
  if (isCodePack) {
    return {
      isCodePack: true,
      quickActionLabel: 'Code Worktree',
      contextSummaryLabel: 'Coding workspace is part of the Code pack',
      inputPlaceholder: 'Ask to localize, plan, edit, test, or review code...',
      inputAriaLabel: 'Coding command or prompt',
      statusKeysPrefix: 'Local code mode',
      briefKicker: 'Repo & CI Brief',
      briefPrimaryBtn: 'Run Checks',
      briefSecondaryBtn: 'Add Task',
      briefTertiaryBtn: 'Schedule Audit',
      briefAccountsBtn: 'Connectors',
      briefPrimaryPrompt: 'Inspect the active coding session, run checks, and summarize next steps.',
      keyModalTitle: 'API Keys & Providers',
      starterButtons: [
        { label: 'Repo Status', prompt: 'Summarize the active worktree status, modified files, and branch state.' },
        { label: 'Failing Tests', prompt: 'Run failing tests, localize the root cause, and propose a minimal fix.' },
        { label: 'Open PRs', prompt: 'Review open PR stack items, risks, and pending verification gates.' },
      ],
    };
  }
  return {
    isCodePack: false,
    quickActionLabel: 'Quick Study',
    contextSummaryLabel: 'Live context · Study Workspace',
    inputPlaceholder: 'Ask a question, plan study blocks, or run a quiz...',
    inputAriaLabel: 'Tutor prompt',
    statusKeysPrefix: 'Local study mode',
    briefKicker: "Today's Brief",
    briefPrimaryBtn: 'Practice Now',
    briefSecondaryBtn: 'Add Task',
    briefTertiaryBtn: 'Schedule',
    briefAccountsBtn: 'Accounts',
    briefPrimaryPrompt: 'Give me a focused practice drill based on today’s priorities.',
    keyModalTitle: 'API Keys & Models',
    starterButtons: [
      { label: 'Weak Topics Drill', prompt: 'Drill my weakest topics with timed questions and concise explanations.' },
      { label: 'Mistake Radar', prompt: 'Review my recent mistakes and extract recurring conceptual traps.' },
      { label: 'Revision Plan', prompt: 'Build a focused revision block for today.' },
    ],
  };
}
