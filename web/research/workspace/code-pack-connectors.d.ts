/**
 * Pure runtime-agnostic Code-Pack Repo/CI Slot Connectors and Code-Native UI Chrome copy.
 * Supports GitHub, GitLab, Linear, CI, and optional Google Workspace fallback for the
 * Code pack's 3 slots (architecture, code, ops) without exposing secrets to client code.
 * Zero Node/DOM globals.
 */
export type SlotConnectorProvider = 'github' | 'gitlab' | 'linear' | 'ci' | 'google_workspace';
export declare const SLOT_CONNECTOR_PROVIDERS: SlotConnectorProvider[];
export declare const CODE_PACK_SLOT_IDS: readonly ['architecture', 'code', 'ops'];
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
    rows: Array<{
        tag: string;
        tone: 'accent' | 'ok' | 'warn' | 'err';
        text: string;
    }>;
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
export declare const CODE_ONLY_SLASH_COMMANDS: Set<string>;
export declare function isCodeOnlySlashCommand(cmd?: string): boolean;
export declare function getPackFunctionScope(pack: any): PackFunctionScope;
export declare const PROVIDER_LABELS: Record<SlotConnectorProvider, string>;
export declare const DEFAULT_API_BASE_URLS: Record<SlotConnectorProvider, string>;
export declare const DEFAULT_CODE_SLOT_BINDINGS: Record<string, {
    provider: SlotConnectorProvider;
    label: string;
    targetBranch: string;
}>;
export declare function isCodeDomainPack(pack: any): boolean;
export declare function normalizeSlotConnectorProvider(raw: unknown, fallback?: SlotConnectorProvider): SlotConnectorProvider;
export declare function maskConnectorSecret(token?: string): string;
export declare function serializePublicConnectorBinding(record: Partial<SlotConnectorRecord> & {
    slotId: string;
}): SlotConnectorPublicView;
export declare function validateApiBaseUrl(raw?: string, provider?: SlotConnectorProvider): {
    ok: true;
    url: string;
} | {
    ok: false;
    error: string;
};
export declare function validateRepoConnectorInput(slotIdInput: string, raw?: any): SlotConnectorValidationResult;
export declare function buildCodePackBriefSummary(input: CodePackBriefInput): CodePackBriefSummary;
export declare function getDomainPackChromeCopy(pack: any): DomainPackChromeCopy;
//# sourceMappingURL=code-pack-connectors.d.ts.map