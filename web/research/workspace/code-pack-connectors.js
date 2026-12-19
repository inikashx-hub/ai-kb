export const CODE_PACK_SLOT_IDS = Object.freeze([
    'github',
    'gitlab',
    'linear',
    'ci',
]);
const CODE_PACK_IDS = new Set([
    'software-engineering',
    'coding',
    'code',
    'engineering',
    'swe',
]);
export function isCodeDomainPack(packOrId) {
    if (!packOrId)
        return false;
    if (typeof packOrId === 'string') {
        const clean = packOrId.trim().toLowerCase();
        return CODE_PACK_IDS.has(clean) || clean.includes('software') || clean.includes('coding');
    }
    const id = String(packOrId.id || packOrId.packId || '').trim().toLowerCase();
    const profile = String(packOrId.profile || packOrId.category || packOrId.kind || '').trim().toLowerCase();
    if (CODE_PACK_IDS.has(id))
        return true;
    if (profile === 'code' || profile === 'coding' || profile === 'engineering')
        return true;
    if (packOrId.capabilities?.codingMode === true || packOrId.autonomousCodingProfile)
        return true;
    return id.includes('software-eng') || id.includes('coding-pack');
}
const VALID_SLOT_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const VALID_PROVIDERS = new Set(['github', 'gitlab', 'linear', 'jenkins', 'circleci', 'github_actions', 'custom']);
const VALID_REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export function validateRepoConnectorInput(slotIdRaw, inputRaw = {}) {
    const errors = [];
    const slotId = String(slotIdRaw || inputRaw?.slotId || '').trim().toLowerCase();
    if (!VALID_SLOT_RE.test(slotId)) {
        errors.push('Slot ID must match /^[a-z0-9][a-z0-9_-]{0,31}$/.');
    }
    const input = inputRaw && typeof inputRaw === 'object' ? inputRaw : {};
    const providerRaw = String(input.provider || (VALID_PROVIDERS.has(slotId) ? slotId : 'custom'))
        .trim()
        .toLowerCase();
    const provider = VALID_PROVIDERS.has(providerRaw) ? providerRaw : 'custom';
    const label = String(input.label || slotId).trim().slice(0, 80);
    const repoSlug = String(input.repoSlug || '').trim().slice(0, 160);
    if (repoSlug && !VALID_REPO_SLUG_RE.test(repoSlug)) {
        errors.push('repoSlug must be in "owner/repo" format.');
    }
    const targetBranch = String(input.targetBranch || 'main').trim().slice(0, 100);
    const apiBaseUrl = String(input.apiBaseUrl || '').trim().slice(0, 240);
    if (apiBaseUrl) {
        try {
            const parsed = new URL(apiBaseUrl);
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
                errors.push('apiBaseUrl must use http or https.');
            }
        }
        catch {
            errors.push('apiBaseUrl is not a valid URL.');
        }
    }
    const ciWorkflow = String(input.ciWorkflow || '').trim().slice(0, 120);
    const projectKey = String(input.projectKey || '').trim().slice(0, 64);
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
            apiBaseUrl,
            ciWorkflow,
            projectKey,
            enabled,
            clearToken,
            token,
        },
    };
}
export function serializePublicConnectorBinding(record = {}) {
    const token = String(record.token || '');
    const slotId = String(record.slotId || '').trim().toLowerCase();
    const hasToken = token.length > 0;
    return {
        slotId,
        provider: String(record.provider || slotId || 'custom'),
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
        tokenPreview: hasToken ? `••••${token.slice(-4)}` : '',
        updatedAt: record.updatedAt || null,
    };
}
export function buildCodePackBriefSummary(input = {}) {
    const sessions = Array.isArray(input.sessions) ? input.sessions : [];
    const connectors = Array.isArray(input.connectors) ? input.connectors : [];
    const totalModifiedFiles = sessions.reduce((acc, s) => acc + Number(s?.modifiedCount || 0), 0);
    const totalErrors = sessions.reduce((acc, s) => acc + Number(s?.errorCount || 0), 0);
    const totalWarnings = sessions.reduce((acc, s) => acc + Number(s?.warningCount || 0), 0);
    const connectedCount = connectors.filter(c => c?.connected).length;
    const openPrCount = Number(input.openPrCount || 0);
    const activeBranch = String(input.activeBranch || sessions[0]?.branch || 'main');
    const headline = sessions.length
        ? `${sessions.length} active coding session${sessions.length === 1 ? '' : 's'} on ${activeBranch}`
        : 'No active coding sessions yet';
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
        totalSlots: connectors.length,
        sessions: sessions.slice(0, 6),
        updatedAt: new Date().toISOString(),
    };
}
export const SLOT_CONNECTOR_PROVIDERS = Object.freeze([
    'github',
    'gitlab',
    'linear',
    'github_actions',
    'circleci',
    'jenkins',
    'custom',
]);
export const PROVIDER_LABELS = Object.freeze({
    github: 'GitHub',
    gitlab: 'GitLab',
    linear: 'Linear',
    github_actions: 'GitHub Actions',
    circleci: 'CircleCI',
    jenkins: 'Jenkins',
    custom: 'Custom Webhook / API',
});
export const DEFAULT_CODE_SLOT_BINDINGS = Object.freeze({
    github: { provider: 'github', label: 'GitHub Repository', targetBranch: 'main' },
    gitlab: { provider: 'gitlab', label: 'GitLab Project', targetBranch: 'main' },
    linear: { provider: 'linear', label: 'Linear Issues', targetBranch: 'main' },
    ci: { provider: 'github_actions', label: 'CI Pipeline', targetBranch: 'main' },
});
export function getPackFunctionScope(packOrId) {
    const isCodePack = isCodeDomainPack(packOrId);
    return {
        isCodePack,
        profile: isCodePack ? 'code' : 'study',
        packKindLabel: isCodePack ? 'Code Pack' : 'Study Pack',
        showStudio: !isCodePack,
        showAudioCoach: !isCodePack,
        showCodeSlashTools: isCodePack,
        showCodingTools: isCodePack,
        navPacksLabel: isCodePack ? 'Repos' : 'Packs',
        navJourneyLabel: isCodePack ? 'History' : 'Journey',
        moreMenuAriaLabel: isCodePack ? 'More coding tools' : 'More workspace tools',
    };
}
export function getDomainPackChromeCopy(packOrId) {
    const isCode = isCodeDomainPack(packOrId);
    if (isCode) {
        return {
            quickActionLabel: 'New PR',
            contextSummaryLabel: 'Coding workspace is part of the Code pack',
            inputPlaceholder: 'Ask to localize, plan, edit, test, or review code...',
            inputAriaLabel: 'Coding command or prompt',
            statusKeysPrefix: 'Local code mode',
            briefKicker: 'Engineering Brief',
            briefPrimaryBtn: 'Run Checks',
            briefSecondaryBtn: 'Add Task',
            briefTertiaryBtn: 'Schedule Audit',
            briefAccountsBtn: 'Connectors',
            briefPrimaryPrompt: 'Inspect the active coding session, run checks, and summarize next steps.',
            keyModalTitle: 'API Keys & Providers',
        };
    }
    return {
        quickActionLabel: 'Quick Study',
        contextSummaryLabel: 'Live context · Study Workspace',
        inputPlaceholder: 'Ask a question, plan study blocks, or run a quiz...',
        inputAriaLabel: 'Tutor prompt',
        statusKeysPrefix: 'Local study mode',
        briefKicker: 'Morning Brief',
        briefPrimaryBtn: 'Practice Now',
        briefSecondaryBtn: 'Add Task',
        briefTertiaryBtn: 'Schedule',
        briefAccountsBtn: 'Accounts',
        briefPrimaryPrompt: 'Give me a focused practice drill based on today’s priorities.',
        keyModalTitle: 'API Keys & Models',
    };
}
//# sourceMappingURL=code-pack-connectors.js.map