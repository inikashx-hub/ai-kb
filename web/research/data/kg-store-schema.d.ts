import { TigerTemporalGraphIndex } from "./tiger-graph.js";
export type KgSqlRow = Record<string, unknown>;
export interface KgSqlAdapter {
    all: (sqlText: string, ...params: unknown[]) => KgSqlRow[];
    get: (sqlText: string, ...params: unknown[]) => KgSqlRow | undefined;
    run: (sqlText: string, ...params: unknown[]) => {
        changes?: number;
    } | unknown;
    exec: (sqlText: string) => void;
}
interface KgEntityRef {
    key: string;
    type: string;
    label: string;
    summary: string;
}
interface KgEdgeRef {
    fromKey: string;
    toKey: string;
    relation: string;
}
export declare function createKgStoreInfra(sql: KgSqlAdapter): {
    tigerIndex: TigerTemporalGraphIndex;
    isSchemaReady: () => boolean;
    getSchemaHealth: () => {
        schemaReady: boolean;
        migrationSucceeded: boolean;
        lastMigrationError: string | null;
        lastSnapshotSeqError: string | null;
    };
    isTigerReady: () => boolean;
    resetTigerIndex: () => void;
    verifyKgEpisodeRowProvenance: (row?: KgSqlRow) => {
        ok: boolean;
        tampered: boolean;
        privilegeEscalationDetected: boolean;
        legacy: boolean;
        reason: string;
    } | {
        ok: boolean;
        valid: boolean;
        tampered: boolean;
        missing: boolean;
        privilegeEscalationDetected: boolean;
        reason: string;
        effectiveTrustRole?: undefined;
        trustCeiling?: undefined;
        record?: undefined;
        legacy: boolean;
    } | {
        ok: boolean;
        valid: boolean;
        tampered: boolean;
        missing: boolean;
        privilegeEscalationDetected: boolean;
        reason: string;
        record: {
            version: number;
            artifactKind: string;
            artifactKey: string;
            runId: string;
            jobId: string;
            stepSeq: number;
            round: number;
            toolName: string;
            authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            selfAuthored: boolean;
            tainted: boolean;
            taintReason: string;
            ifcLabel: import("../security/security-ifc.js").IfcLabel;
            inputVarDigests: string[];
            contentDigestSha256: string;
            parentEvidenceHash: string;
            stepEvidenceHash: string;
            endorsed: boolean;
            endorsementId: string;
            endorsedBy: string;
            endorsedAt: string;
            createdAt: string;
            provenanceHash: string;
            expectedProvenanceHash: string;
            hasStoredProvenanceHash: boolean;
        };
        effectiveTrustRole?: undefined;
        trustCeiling?: undefined;
        legacy: boolean;
    } | {
        ok: boolean;
        valid: boolean;
        tampered: boolean;
        missing: boolean;
        privilegeEscalationDetected: boolean;
        reason: string;
        effectiveTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        trustCeiling: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
        record: {
            version: number;
            artifactKind: string;
            artifactKey: string;
            runId: string;
            jobId: string;
            stepSeq: number;
            round: number;
            toolName: string;
            authorRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            trustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            maxTrustRole: "autonomous_routine" | "coordinator" | "external_untrusted" | "self_authored" | "system" | "user_endorsed" | "worker";
            selfAuthored: boolean;
            tainted: boolean;
            taintReason: string;
            ifcLabel: import("../security/security-ifc.js").IfcLabel;
            inputVarDigests: string[];
            contentDigestSha256: string;
            parentEvidenceHash: string;
            stepEvidenceHash: string;
            endorsed: boolean;
            endorsementId: string;
            endorsedBy: string;
            endorsedAt: string;
            createdAt: string;
            provenanceHash: string;
            expectedProvenanceHash: string;
            hasStoredProvenanceHash: boolean;
        };
        legacy: boolean;
    };
    rowToTigerNode: (r: KgSqlRow) => {
        id: string;
        sourceKind: string;
        sourceRef: string;
        title: string;
        summary: string;
        entityKeys: string[];
        salience: number;
        taintStatus: string;
        taintedReason: string;
        occurredAtMs: number;
        validFromMs: number;
        validToMs: null;
        authoredByRunId: string;
        authoredByStepSeq: number;
        authorRole: string;
        trustRole: string;
        maxTrustRole: string;
        selfAuthored: boolean;
        provenanceHash: string;
        evidenceHash: string;
        provenanceVerified: boolean;
        vecKind: string;
        vecDim: number;
        b1Words: Uint32Array<ArrayBufferLike> | null;
        vecI8: string;
        vecScale: number;
    };
    persistTigerEdgesForSources: (sourceIds?: Iterable<string>) => void;
    getSnapshotSeq: () => number;
    bumpSnapshotSeq: (tsMs?: number) => number;
    runKgMutationTx: <T>(fn: () => T) => T;
    ensureSchema: () => void;
    syncEpisodeRememArtifactsTx: (row: KgSqlRow, { entityMap, edges }?: {
        entityMap?: Map<string, KgEntityRef> | null;
        edges?: KgEdgeRef[];
    }) => number;
    rebuildCausalLinksTx: ({ maxEpisodes, nowMs }?: {
        maxEpisodes?: number;
        nowMs?: number;
    }) => number;
    syncRememIndexingForStoreTx: ({ maxEpisodes, nowMs }?: {
        maxEpisodes?: number;
        nowMs?: number;
    }) => {
        episodesIndexed: number;
        factsIndexed: number;
        causalLinksIndexed: number;
    };
    indexEpisodicGistsAndFacts: ({ maxEpisodes, nowMs }?: {
        maxEpisodes?: number;
        nowMs?: number;
    }) => {
        episodesIndexed: number;
        factsIndexed: number;
        causalLinksIndexed: number;
        ok: boolean;
        snapshotSeq: number;
    };
    ensureTigerIndex: () => TigerTemporalGraphIndex;
};
export {};
//# sourceMappingURL=kg-store-schema.d.ts.map