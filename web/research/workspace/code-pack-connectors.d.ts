export declare const CODE_PACK_SLOT_IDS: readonly string[];
export declare function isCodeDomainPack(packOrId: any): boolean;
export declare const SLOT_CONNECTOR_PROVIDERS: readonly string[];
export declare const PROVIDER_LABELS: Record<string, string>;
export declare const DEFAULT_CODE_SLOT_BINDINGS: Record<string, {
    provider: string;
    label: string;
    targetBranch: string;
}>;
export declare function normalizeSlotConnectorProvider(raw: unknown): string;
export declare function maskConnectorSecret(raw: unknown): string;
export declare function validateApiBaseUrl(rawUrl: unknown, provider?: string): {
    ok: boolean;
    url: string;
    error?: string;
};
export declare function validateRepoConnectorInput(slotIdRaw: unknown, inputRaw?: any): {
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
        token: any;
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
    connected: boolean;
    hasToken: boolean;
    brokered: boolean;
    maskedToken: string;
    tokenPreview: string;
    updatedAt: any;
};
export declare function buildCodePackBriefSummary(input?: {
    sessions?: any[];
    connectors?: any[];
    openPrCount?: number;
    activeBranch?: string;
}): {
    headline: string;
    activeBranch: string;
    sessionCount: number;
    totalModifiedFiles: any;
    modifiedFilesCount: any;
    totalErrors: any;
    errorCount: any;
    totalWarnings: any;
    warningCount: any;
    openPrCount: number;
    connectedSlots: number;
    connectedSlotsCount: number;
    totalSlots: number;
    rows: {
        tag: string;
        title: string;
        detail: string;
    }[];
    sessions: any[];
    updatedAt: string;
};
export declare function getPackFunctionScope(packOrId: any): {
    isCodePack: boolean;
    profile: string;
    packKindLabel: string;
    showStudio: boolean;
    showAudioCoach: boolean;
    showCardsDueStat: boolean;
    showCodeWorkbench: boolean;
    showCodeSlashTools: boolean;
    showCodingTools: boolean;
    navPacksLabel: string;
    navJourneyLabel: string;
    mobileArtifactsLabel: string;
    moreMenuAriaLabel: string;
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
    keyModalTitle: string;
    starterButtons: {
        label: string;
        prompt: string;
    }[];
};
//# sourceMappingURL=code-pack-connectors.d.ts.map