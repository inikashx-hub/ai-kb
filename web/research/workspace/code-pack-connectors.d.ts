export declare const CODE_PACK_SLOT_IDS: readonly ['repo', 'issues', 'ci', 'docs'];
export declare const SLOT_CONNECTOR_PROVIDERS: readonly ['github', 'gitlab', 'linear', 'jira', 'ci', 'google_workspace', 'custom'];
export declare const PROVIDER_LABELS: Record<string, string>;
export declare const DEFAULT_CODE_SLOT_BINDINGS: Record<string, {
    provider: string;
    label: string;
    targetBranch: string;
}>;
export declare function isCodeOnlySlashCommand(cmd: string): boolean;
export declare function isCodeDomainPack(pack: any): boolean;
export declare function getPackFunctionScope(pack: any): {
    profile: string;
    isCodePack: boolean;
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
export declare function getDomainPackChromeCopy(pack: any): {
    isCodePack: boolean;
    quickActionLabel: string;
    contextSummaryLabel: string;
    inputPlaceholder: string;
    inputAriaLabel: string;
    statusKeysPrefix: string;
    statusReadyLabel: string;
    statusOfflineLabel: string;
    briefKicker: string;
    briefIdleHeadline: string;
    briefIdleSubtitle: string;
    briefLocalHeadline: string;
    briefPrimaryBtn: string;
    briefSecondaryBtn: string;
    briefTertiaryBtn: string;
    briefAccountsBtn: string;
    briefPrimaryPrompt: string;
    workerFallbackTitle: string;
    emptySubtitle: string;
    starterButtons: {
        label: string;
        starter: string;
    }[];
};
export declare function serializePublicConnectorBinding(input?: any): {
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
    updatedAt: string;
};
export declare function validateRepoConnectorInput(slotIdRaw: string, input?: any): {
    ok: boolean;
    errors: string[];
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
        token: string;
    };
};
export declare function buildCodePackBriefSummary(input?: {
    sessions?: any[];
    connectors?: any[];
    openPrCount?: number;
    activeBranch?: string;
}): {
    headline: string;
    subtitle: string;
    sessionCount: number;
    linkedConnectorCount: number;
    totalModified: any;
    modifiedFilesCount: any;
    totalErrors: any;
    errorCount: any;
    totalWarnings: any;
    warningCount: any;
    openPrCount: number;
    activeBranch: string;
    generatedAt: string;
};
//# sourceMappingURL=code-pack-connectors.d.ts.map