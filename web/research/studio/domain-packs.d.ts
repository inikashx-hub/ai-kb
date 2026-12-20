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
//# sourceMappingURL=domain-packs.d.ts.map