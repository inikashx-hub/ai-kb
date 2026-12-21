/**
 * Pure runtime-agnostic helpers for Code-pack repo/CI connectors and live repo brief summaries.
 */
export const CODE_PACK_SLOT_IDS = ['architecture', 'code', 'ops'];
export const SLOT_CONNECTOR_PROVIDERS = ['github', 'gitlab', 'linear', 'jira', 'circleci', 'vercel', 'custom'];
export const PROVIDER_LABELS = {
    github: 'GitHub',
    gitlab: 'GitLab',
    linear: 'Linear',
    jira: 'Jira',
    circleci: 'CircleCI',
    vercel: 'Vercel',
    custom: 'Custom',
};
export const DEFAULT_CODE_SLOT_BINDINGS = {
    architecture: { provider: 'github', label: 'Architecture', targetBranch: 'main' },
    code: { provider: 'github', label: 'Code', targetBranch: 'main' },
    ops: { provider: 'circleci', label: 'Ops / CI', targetBranch: 'main' },
};
const ALLOWED_PROVIDERS = new Set(SLOT_CONNECTOR_PROVIDERS);
export function isCodeDomainPack(packOrId) {
    if (!packOrId)
        return false;
    const id = typeof packOrId === 'string' ? packOrId : String(packOrId?.id || '');
    const shortLabel = typeof packOrId === 'object' ? String(packOrId?.shortLabel || '') : '';
    const name = typeof packOrId === 'object' ? String(packOrId?.name || '') : '';
    const norm = id.trim().toLowerCase();
    return (norm === 'software-engineering' ||
        norm === 'code' ||
        norm === 'coding' ||
        shortLabel.trim().toLowerCase() === 'code' ||
        name.trim().toLowerCase() === 'code');
}
export function getPackFunctionScope(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    return {
        isCodePack,
        profile: isCodePack ? 'code' : 'study',
        showStudio: !isCodePack,
        showAudioCoach: !isCodePack,
        showCardsDueStat: !isCodePack,
        showCodeWorkbench: isCodePack,
        showCodeSlashTools: isCodePack,
        showRepoConnectors: isCodePack,
        navPacksLabel: 'Packs',
        navJourneyLabel: isCodePack ? 'Timeline' : 'Journey',
        mobileArtifactsLabel: isCodePack ? 'Files' : 'Artifacts',
        moreMenuAriaLabel: isCodePack ? 'More code actions' : 'More navigation',
        packKindLabel: isCodePack ? 'Code' : 'Study',
    };
}
export function getDomainPackChromeCopy(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    if (isCodePack) {
        return {
            isCodePack: true,
            quickActionLabel: 'Code Workbench',
            contextSummaryLabel: 'Live context · Git worktree, diagnostics & repo rules',
            inputPlaceholder: 'Ask the coding agent or run /code, /diff, /test, /review...',
            inputAriaLabel: 'Coding agent prompt input',
            statusKeysPrefix: 'Local code mode',
            briefKicker: 'Repo brief',
            briefPrimaryBtn: 'Start session',
            briefSecondaryBtn: 'Add task',
            briefTertiaryBtn: 'Schedule',
            briefAccountsBtn: 'Connectors',
            briefPrimaryPrompt: 'Inspect the active git worktree, run diagnostics, and propose the highest-impact fix.',
            briefIdleHeadline: 'Ready for an isolated git worktree coding session',
            briefIdleSubtitle: 'Connect GitHub, GitLab, or CI slots to surface live repo status.',
        };
    }
    return {
        isCodePack: false,
        quickActionLabel: 'Quick Studio',
        contextSummaryLabel: 'Live context · Workspace notes & progress',
        inputPlaceholder: 'Ask your tutor anything...',
        inputAriaLabel: 'Tutor prompt input',
        statusKeysPrefix: 'Local study mode',
        briefKicker: 'Morning brief',
        briefPrimaryBtn: 'Practice',
        briefSecondaryBtn: 'Add task',
        briefTertiaryBtn: 'Schedule',
        briefAccountsBtn: 'Accounts',
        briefPrimaryPrompt: 'Give me a focused practice plan based on my due items today.',
        briefIdleHeadline: 'Workspace ready',
        briefIdleSubtitle: 'Connect Workspace accounts to sync your daily brief.',
    };
}
export function validateRepoConnectorInput(slotId = '', input = {}) {
    const cleanSlot = String(slotId || '').trim().toLowerCase();
    const errors = [];
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanSlot)) {
        errors.push('Slot ID must be 1–32 lowercase alphanumeric/dash/underscore characters.');
    }
    const src = input && typeof input === 'object' ? input : {};
    const provider = String(src.provider || 'github').trim().toLowerCase();
    if (!ALLOWED_PROVIDERS.has(provider)) {
        errors.push(`Unsupported provider "${provider}".`);
    }
    const repoSlug = String(src.repoSlug || '').trim().slice(0, 140);
    const targetBranch = String(src.targetBranch || 'main').trim().slice(0, 100);
    const apiBaseUrl = String(src.apiBaseUrl || '').trim().slice(0, 240);
    if (apiBaseUrl && !/^https?:\/\//i.test(apiBaseUrl)) {
        errors.push('apiBaseUrl must start with http:// or https://');
    }
    if (errors.length > 0) {
        return { ok: false, errors, normalized: null };
    }
    return {
        ok: true,
        errors: [],
        normalized: {
            slotId: cleanSlot,
            provider,
            label: String(src.label || `${provider}:${cleanSlot}`).trim().slice(0, 80),
            repoSlug,
            targetBranch,
            apiBaseUrl,
            ciWorkflow: String(src.ciWorkflow || '').trim().slice(0, 120),
            projectKey: String(src.projectKey || '').trim().slice(0, 64),
            enabled: src.enabled !== false,
            clearToken: Boolean(src.clearToken),
            token: src.token !== undefined ? String(src.token || '').trim() : undefined,
        },
    };
}
export function serializePublicConnectorBinding(record = {}) {
    const plainToken = String(record?.token || '').trim();
    const maskedToken = plainToken
        ? plainToken.length > 8
            ? `${plainToken.slice(0, 4)}…${plainToken.slice(-4)}`
            : '••••'
        : '';
    return {
        slotId: String(record?.slotId || '').trim(),
        provider: String(record?.provider || 'github').trim(),
        label: String(record?.label || record?.slotId || '').trim(),
        repoSlug: String(record?.repoSlug || '').trim(),
        targetBranch: String(record?.targetBranch || 'main').trim(),
        apiBaseUrl: String(record?.apiBaseUrl || '').trim(),
        ciWorkflow: String(record?.ciWorkflow || '').trim(),
        projectKey: String(record?.projectKey || '').trim(),
        enabled: record?.enabled !== false,
        hasToken: Boolean(plainToken),
        tokenPreview: maskedToken,
        updatedAt: String(record?.updatedAt || ''),
    };
}
export function buildCodePackBriefSummary({ sessions = [], connectors = [], openPrCount = 0, activeBranch = '', } = {}) {
    const list = Array.isArray(sessions) ? sessions : [];
    const connList = Array.isArray(connectors) ? connectors : [];
    const modifiedFilesCount = list.reduce((sum, s) => sum + Math.max(0, Number(s?.modifiedCount) || 0), 0);
    const errorCount = list.reduce((sum, s) => sum + Math.max(0, Number(s?.errorCount) || 0), 0);
    const warningCount = list.reduce((sum, s) => sum + Math.max(0, Number(s?.warningCount) || 0), 0);
    const configuredConnectors = connList.filter(c => Boolean(c?.repoSlug || c?.hasToken || c?.apiBaseUrl)).length;
    return {
        sessionCount: list.length,
        activeBranch: String(activeBranch || list[0]?.branch || ''),
        modifiedFilesCount,
        errorCount,
        warningCount,
        openPrCount: Math.max(0, Number(openPrCount) || 0),
        configuredConnectors,
        status: errorCount > 0 ? 'attention' : modifiedFilesCount > 0 ? 'in_progress' : 'clean',
        headline: list.length === 0
            ? 'No active coding worktrees yet.'
            : `${list.length} active session(s) · ${modifiedFilesCount} modified file(s) · ${errorCount} error(s), ${warningCount} warning(s)`,
        sessions: list,
    };
}
//# sourceMappingURL=code-pack-connectors.js.map