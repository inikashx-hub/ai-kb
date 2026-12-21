/**
 * Pure runtime-agnostic helpers for Code-pack repo/CI connectors and live repo brief summaries.
 */
export declare const CODE_PACK_SLOT_IDS: string[];
export declare const SLOT_CONNECTOR_PROVIDERS: readonly ['github', 'gitlab', 'linear', 'jira', 'circleci', 'vercel', 'custom'];
export declare const PROVIDER_LABELS: Record<string, string>;
export declare const DEFAULT_CODE_SLOT_BINDINGS: Record<string, {
    provider: string;
    label: string;
    targetBranch: string;
}>;
export declare function isCodeDomainPack(packOrId: any): boolean;
export declare function getPackFunctionScope(packOrId: any): {
    isCodePack: boolean;
    profile: string;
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
};
export declare function getDomainPackChromeCopy(packOrId: any): {
    isCodePack: boolean;
    quickActionLabel: string;
    contextSummaryLabel: string;
    inputPlaceholder: string;
    inputAriaLabel: string;
    statusKeysPrefix: string;
    briefKicker: string;
    briefPrimaryBtn: string;
    briefSecondaryBtn: string;
    briefTertiaryBtn: string;
    briefAccountsBtn: string;
    briefPrimaryPrompt: string;
    briefIdleHeadline: string;
    briefIdleSubtitle: string;
};
export declare function validateRepoConnectorInput(slotId?: string, input?: any): {
    ok: boolean;
    errors: string[];
    normalized: null;
} | {
    ok: boolean;
    errors: never[];
    normalized: {
        slotId: string;
        provider: string;
        label: string;
        repoSlug: string;
        targetBranch: string;
        apiBaseUrl: string;
        ciWorkflow: string;
        projectKey: string;
        enabled: boolean;
        clearToken: boolean;
        token: string | undefined;
    };
};
export declare function serializePublicConnectorBinding(record?: any): {
    slotId: string;
    provider: string;
    label: string;
    repoSlug: string;
    targetBranch: string;
    apiBaseUrl: string;
    ciWorkflow: string;
    projectKey: string;
    enabled: boolean;
    hasToken: boolean;
    tokenPreview: string;
    updatedAt: string;
};
export declare function buildCodePackBriefSummary({ sessions, connectors, openPrCount, activeBranch, }?: {
    sessions?: any[];
    connectors?: any[];
    openPrCount?: number;
    activeBranch?: string;
}): {
    sessionCount: number;
    activeBranch: string;
    modifiedFilesCount: any;
    errorCount: any;
    warningCount: any;
    openPrCount: number;
    configuredConnectors: number;
    status: string;
    headline: string;
    sessions: any[];
};
//# sourceMappingURL=code-pack-connectors.d.ts.map