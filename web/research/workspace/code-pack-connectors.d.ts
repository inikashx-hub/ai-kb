export declare const CODE_PACK_SLOT_IDS: readonly string[];
export interface DomainPackLike {
    id?: string;
    packId?: string;
    profile?: string;
    category?: string;
    kind?: string;
    capabilities?: {
        codingMode?: boolean;
        [key: string]: unknown;
    };
    autonomousCodingProfile?: unknown;
    workspaceSlots?: Array<string | {
        id?: string;
    }>;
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
export declare function isCodeDomainPack(packOrId: string | DomainPackLike | null | undefined): boolean;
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
export declare function validateRepoConnectorInput(slotIdRaw: unknown, inputRaw?: RepoConnectorInput): {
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
export declare function serializePublicConnectorBinding(record?: ConnectorBindingRecord): {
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
    updatedAt: string | null;
};
export declare function buildCodePackBriefSummary(input?: {
    sessions?: CodeBriefSessionSummary[];
    connectors?: CodeBriefConnectorSummary[];
    openPrCount?: number;
    activeBranch?: string;
}): {
    headline: string;
    activeBranch: string;
    sessionCount: number;
    totalModifiedFiles: number;
    modifiedFilesCount: number;
    totalErrors: number;
    errorCount: number;
    totalWarnings: number;
    warningCount: number;
    openPrCount: number;
    connectedSlots: number;
    connectedSlotsCount: number;
    totalSlots: number;
    rows: {
        tag: string;
        title: string;
        detail: string;
    }[];
    sessions: CodeBriefSessionSummary[];
    updatedAt: string;
};
export declare function getPackFunctionScope(packOrId: string | DomainPackLike | null | undefined): {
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
    moreMenuAriaLabel: string;
};
export declare function getDomainPackChromeCopy(packOrId: string | DomainPackLike | null | undefined): {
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