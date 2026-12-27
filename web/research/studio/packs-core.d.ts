export interface PackManifest {
    id: string;
    profile: 'code' | 'study';
    memory: {
        namespace: string;
    };
    capabilities: {
        showStudio: boolean;
        showAudioCoach: boolean;
        showCodingTools: boolean;
        codingMode: boolean;
        navPacksLabel: string;
        navJourneyLabel: string;
        moreMenuAriaLabel: string;
    };
    slashCommands: string[];
}
export declare function resolvePackManifestById(packId?: string): PackManifest;
//# sourceMappingURL=packs-core.d.ts.map