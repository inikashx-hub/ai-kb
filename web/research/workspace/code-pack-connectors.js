export const CODE_PACK_SLOT_IDS = ['repo', 'issues', 'ci', 'docs'];
export const SLOT_CONNECTOR_PROVIDERS = ['github', 'gitlab', 'linear', 'jira', 'ci', 'google_workspace', 'custom'];
export const PROVIDER_LABELS = {
    github: 'GitHub',
    gitlab: 'GitLab',
    linear: 'Linear',
    jira: 'Jira',
    ci: 'CI / Actions',
    google_workspace: 'Google Workspace',
    custom: 'Custom Webhook',
};
export const DEFAULT_CODE_SLOT_BINDINGS = {
    repo: { provider: 'github', label: 'Primary Repository', targetBranch: 'main' },
    issues: { provider: 'linear', label: 'Issue Tracker', targetBranch: 'main' },
    ci: { provider: 'github', label: 'CI Checks', targetBranch: 'main' },
    docs: { provider: 'google_workspace', label: 'Design Docs', targetBranch: 'main' },
};
const CODE_ONLY_SLASH_COMMANDS = new Set([
    'code', 'diff', 'rewind', 'undo', 'lsp', 'goal', 'loop', 'security', 'sec', 'ship',
    'hooks', 'skills', 'team', 'sandbox', 'teleport', 'ide', 'plan', 'test',
]);
export function isCodeOnlySlashCommand(cmd) {
    const clean = String(cmd || '').trim().toLowerCase().replace(/^\/+/, '');
    return CODE_ONLY_SLASH_COMMANDS.has(clean);
}
export function isCodeDomainPack(pack) {
    if (!pack || typeof pack !== 'object')
        return false;
    const profile = String(pack.profile || pack.kind || '').toLowerCase();
    if (profile === 'code' || profile === 'engineering' || profile === 'software')
        return true;
    const id = String(pack.id || '').toLowerCase();
    return /software|engineering|code|dev|frontend|backend|fullstack/.test(id);
}
export function getPackFunctionScope(pack) {
    const isCode = isCodeDomainPack(pack);
    return {
        profile: isCode ? 'code' : 'study',
        isCodePack: isCode,
        showStudio: !isCode,
        showAudioCoach: !isCode,
        showCardsDueStat: !isCode,
        showCodeWorkbench: isCode,
        showCodeSlashTools: isCode,
        showRepoConnectors: isCode,
        navPacksLabel: isCode ? 'Stacks' : 'Packs',
        navJourneyLabel: isCode ? 'Roadmap' : 'Journey',
        mobileArtifactsLabel: isCode ? 'Code' : 'Artifacts',
        moreMenuAriaLabel: isCode ? 'More engineering views' : 'More study views',
        packKindLabel: isCode ? 'Code pack' : 'Study pack',
    };
}
export function getDomainPackChromeCopy(pack) {
    const isCode = isCodeDomainPack(pack);
    if (isCode) {
        return {
            isCodePack: true,
            quickActionLabel: 'Open Code',
            contextSummaryLabel: 'Live context · Code workspace',
            inputPlaceholder: 'Ask about this repo, or type /code, /diff, /test, /plan...',
            inputAriaLabel: 'Code assistant prompt input',
            statusKeysPrefix: 'Local code mode',
            statusReadyLabel: 'Code workspace ready',
            statusOfflineLabel: 'Offline code mode',
            briefKicker: 'Engineering Brief',
            briefIdleHeadline: 'Repository status ready',
            briefIdleSubtitle: 'Connect GitHub, Linear, or CI slots to pull live updates.',
            briefLocalHeadline: 'Local coding session active',
            briefPrimaryBtn: 'Open Workbench',
            briefSecondaryBtn: 'New Task',
            briefTertiaryBtn: 'Check CI',
            briefAccountsBtn: 'Connectors',
            briefPrimaryPrompt: 'Summarize open engineering tasks, active branch diffs, and failing checks.',
            workerFallbackTitle: 'Coding Worker',
            emptySubtitle: 'Start a coding session or link a repository slot to inspect files and diffs.',
            starterButtons: [
                { label: 'Inspect diff', starter: '/diff' },
                { label: 'Run checks', starter: '/test' },
                { label: 'Draft plan', starter: '/plan ' },
            ],
        };
    }
    return {
        isCodePack: false,
        quickActionLabel: 'Quick Studio',
        contextSummaryLabel: 'Live context · Study workspace',
        inputPlaceholder: 'Ask a question, paste notes, or type /brief...',
        inputAriaLabel: 'Tutor prompt input',
        statusKeysPrefix: 'Local study mode',
        statusReadyLabel: 'Study workspace ready',
        statusOfflineLabel: 'Offline study mode',
        briefKicker: 'Daily Study Brief',
        briefIdleHeadline: 'Ready for today’s session',
        briefIdleSubtitle: 'Review due items, plan tasks, or connect Google Workspace.',
        briefLocalHeadline: 'Local study brief active',
        briefPrimaryBtn: 'Practice Now',
        briefSecondaryBtn: 'Add Task',
        briefTertiaryBtn: 'Schedule',
        briefAccountsBtn: 'Accounts',
        briefPrimaryPrompt: 'Create a focused daily study brief based on my current priorities and pending items.',
        workerFallbackTitle: 'Study Worker',
        emptySubtitle: 'Ask a question or pick a source to begin.',
        starterButtons: [
            { label: 'Daily brief', starter: '/brief' },
            { label: 'Quiz me', starter: 'Quiz me on my weakest recent topic.' },
        ],
    };
}
export function serializePublicConnectorBinding(input = {}) {
    const slotId = String(input?.slotId || '').trim().toLowerCase();
    const provider = String(input?.provider || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.provider || 'github').trim().toLowerCase();
    const hasToken = Boolean(input?.token && String(input.token).trim().length > 0);
    return {
        slotId,
        provider,
        label: String(input?.label || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.label || slotId),
        repoSlug: String(input?.repoSlug || ''),
        targetBranch: String(input?.targetBranch || 'main'),
        apiBaseUrl: String(input?.apiBaseUrl || ''),
        ciWorkflow: String(input?.ciWorkflow || ''),
        projectKey: String(input?.projectKey || ''),
        enabled: input?.enabled !== false,
        hasToken,
        updatedAt: String(input?.updatedAt || ''),
    };
}
export function validateRepoConnectorInput(slotIdRaw, input = {}) {
    const errors = [];
    const slotId = String(slotIdRaw || input?.slotId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slotId)) {
        errors.push('Invalid slot identifier.');
    }
    const provider = String(input?.provider || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.provider || 'github').trim().toLowerCase();
    if (!SLOT_CONNECTOR_PROVIDERS.includes(provider)) {
        errors.push(`Unsupported provider "${provider}".`);
    }
    const apiBaseUrl = String(input?.apiBaseUrl || '').trim();
    if (apiBaseUrl && !/^https?:\/\//i.test(apiBaseUrl)) {
        errors.push('API base URL must start with http:// or https://.');
    }
    if (errors.length > 0) {
        return { ok: false, errors, normalized: null };
    }
    return {
        ok: true,
        errors: [],
        normalized: {
            slotId,
            provider,
            label: String(input?.label || DEFAULT_CODE_SLOT_BINDINGS[slotId]?.label || slotId).trim(),
            repoSlug: String(input?.repoSlug || '').trim(),
            targetBranch: String(input?.targetBranch || 'main').trim() || 'main',
            apiBaseUrl,
            ciWorkflow: String(input?.ciWorkflow || '').trim(),
            projectKey: String(input?.projectKey || '').trim(),
            enabled: input?.enabled !== false,
            clearToken: Boolean(input?.clearToken),
            token: input?.token !== undefined ? String(input.token) : undefined,
        },
    };
}
export function buildCodePackBriefSummary(input = {}) {
    const sessions = Array.isArray(input.sessions) ? input.sessions : [];
    const connectors = Array.isArray(input.connectors) ? input.connectors : [];
    const linkedCount = connectors.filter(c => c?.enabled && (c?.repoSlug || c?.projectKey || c?.hasToken)).length;
    const totalModified = sessions.reduce((sum, s) => sum + Number(s?.modifiedCount || 0), 0);
    const totalErrors = sessions.reduce((sum, s) => sum + Number(s?.errorCount || 0), 0);
    const totalWarnings = sessions.reduce((sum, s) => sum + Number(s?.warningCount || 0), 0);
    const openPrCount = Number(input.openPrCount || 0);
    const activeBranch = String(input.activeBranch || sessions[0]?.branch || '');
    return {
        headline: sessions.length
            ? `${sessions.length} active session(s) · ${totalModified} modified file(s)`
            : 'No active coding sessions',
        subtitle: `${linkedCount}/${connectors.length || CODE_PACK_SLOT_IDS.length} connectors linked · ${totalErrors} error(s), ${totalWarnings} warning(s)`,
        sessionCount: sessions.length,
        linkedConnectorCount: linkedCount,
        totalModified,
        modifiedFilesCount: totalModified,
        totalErrors,
        errorCount: totalErrors,
        totalWarnings,
        warningCount: totalWarnings,
        openPrCount,
        activeBranch,
        generatedAt: new Date().toISOString(),
    };
}
//# sourceMappingURL=code-pack-connectors.js.map