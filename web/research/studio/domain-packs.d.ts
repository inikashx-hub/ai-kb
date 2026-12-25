/**
 * Pure runtime-agnostic Domain Pack registry, schema validator,
 * dynamic workspace slot normalizer (1–5 slots), and JSON/Markdown codec.
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */
export declare const DEFAULT_DOMAIN_PACK_ID = "sbi-po-2027";
export declare const MIN_PACK_SLOTS = 1;
export declare const MAX_PACK_SLOTS = 5;
export interface WorkspaceSlotDef {
    id: string;
    label: string;
    shortLabel: string;
    accent: string;
    description: string;
    defaultSubjects: string[];
    keywords: string[];
    gmailAlertKeywords: string[];
}
export type AutonomousPermissionMode = 'auto' | 'accept_edits' | 'manual' | 'plan';
export interface AutonomousVerificationRequirements {
    requireSyntaxCheck: boolean;
    requireTypecheck: boolean;
    requireTests: boolean;
    requireDiagnostics: boolean;
    requireSecurityAudit: boolean;
    requireCleanDiffReview: boolean;
    minPassingChecks: number;
}
export interface AutonomousStarterWorkflow {
    id: string;
    label: string;
    description: string;
    prompt: string;
    maxRounds: number;
    requireVerification: boolean;
}
export interface AutonomousCodingProfile {
    enabledByDefault: boolean;
    permissionMode: AutonomousPermissionMode;
    maxRounds: number;
    verificationRequirements: AutonomousVerificationRequirements;
    defaultToolAllowlist: string[];
    starterWorkflows: AutonomousStarterWorkflow[];
}
export declare const DEFAULT_CODE_AUTONOMOUS_TOOL_ALLOWLIST: string[];
export declare const DEFAULT_AUTONOMOUS_CODING_PROFILE: AutonomousCodingProfile;
export interface DomainPack {
    id: string;
    name: string;
    shortLabel: string;
    tagline: string;
    isBuiltIn: boolean;
    hasOverride: boolean;
    persona: Record<string, any>;
    workspaceSlots: WorkspaceSlotDef[];
    gmailAlertKeywords: string[];
    defaultGmailQuery: string;
    milestones: Array<{
        id: string;
        label: string;
        targetDateIso: string;
    }>;
    workflows: {
        routineTemplates: any[];
        prospectiveIntentions: any[];
        standingRulePresets: any[];
        sandboxSnippets: any[];
    };
    capabilities: {
        rapidCalcEnabled: boolean;
        rapidCalcTitle: string;
        audioCompanionLabel: string;
        audioPromptPrefix: string;
        trackerLabel: string;
        workflowsTitle: string;
        launchersTitle: string;
        briefTitle: string;
    };
    autonomousProfile?: AutonomousCodingProfile;
    updatedAt: string;
}
export declare const DEFAULT_SBI_PO_SLOTS: WorkspaceSlotDef[];
export declare function normalizePackSlot(rawSlot?: any, index?: number): WorkspaceSlotDef;
export declare function normalizeMilestone(raw?: any, index?: number): {
    id: string;
    label: string;
    targetDateIso: string;
} | null;
export declare function computeMilestoneDays(targetDateIso?: string, nowMs?: number): number;
export declare function normalizeAutonomousCodingProfile(raw?: any): AutonomousCodingProfile;
export declare function resolveAutonomousCodingProfile(pack?: any, overrides?: Partial<AutonomousCodingProfile> | null): AutonomousCodingProfile | null;
export declare function normalizeDomainPack(raw?: any, { preserveBuiltInFlag }?: {
    preserveBuiltInFlag?: boolean | undefined;
}): DomainPack;
export declare const BUILTIN_DOMAIN_PACKS: DomainPack[];
export declare function isBuiltInDomainPackId(packId?: string): boolean;
export declare function getBuiltInDomainPack(packId?: string): DomainPack;
export declare function validateDomainPackCandidate(raw?: any, { requireUniqueId, existingPacks }?: any): {
    ok: boolean;
    errors: string[];
    pack: null;
} | {
    ok: boolean;
    errors: never[];
    pack: DomainPack;
};
export declare function mergeDomainPacksRegistry(customOrOverridePacks?: any[], activePackId?: string): {
    packs: DomainPack[];
    activePackId: string;
    activePack: DomainPack;
};
export declare function duplicateDomainPack(sourcePack: any, existingPacks?: any[], customName?: string): DomainPack;
export declare function serializeDomainPackToJson(pack: any): string;
export declare function parseDomainPackFromJson(jsonText?: string): {
    ok: boolean;
    format: string;
    errors: string[] | never[];
    pack: null;
} | {
    ok: boolean;
    format: string;
    errors: never[];
    pack: DomainPack | null;
};
export declare function serializeDomainPackToMarkdown(pack: any): string;
export declare function parseDomainPackFromMarkdown(mdText?: string): {
    ok: boolean;
    format: string;
    errors: string[];
    pack: null;
} | {
    ok: boolean;
    format: string;
    errors: never[];
    pack: DomainPack | null;
};
export declare function parseDomainPackImport(rawText?: string): {
    ok: boolean;
    format: string;
    errors: string[] | never[];
    pack: null;
} | {
    ok: boolean;
    format: string;
    errors: never[];
    pack: DomainPack | null;
};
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
export interface StudyRuntimeFeatureDefaults {
    isCodePack: boolean;
    enableFocusTools: 'auto' | false;
    enablePlanCache: boolean;
    enableSleepTimeCompute: boolean;
    enableSpeculativeToolCache: boolean;
    enableIptc: boolean;
    enableSharedContextStore: boolean;
    enableCheckpointElision: boolean;
}
/**
 * Bucket-1 & Bucket-3 runtime policy: disable quota/prompt-heavy agentic
 * optimizations and coding/experimental boundaries by default for study packs
 * (e.g., SBI PO 2027) while keeping them enabled for Code packs and explicit
 * opt-in callers.
 */
export declare function getStudyRuntimeFeatureDefaults(packOrId: unknown): StudyRuntimeFeatureDefaults;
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
    briefLocalHeadline: string;
    statusReadyLabel: string;
    statusOfflineLabel: string;
    workerFallbackTitle: string;
    emptySubtitle: string;
    keyModalTitle: string;
    starterButtons: {
        label: string;
        prompt: string;
    }[];
};
//# sourceMappingURL=domain-packs.d.ts.map