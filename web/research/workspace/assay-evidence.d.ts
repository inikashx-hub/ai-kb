/**
 * Step 6: Assay content-addressed evidence decay (arXiv:2609.36170).
 *
 * Binds verification evidence (diagnostics, tests, security, mutation, JVR, DRA,
 * blind verification) to exact content hashes of the files it inspected so that:
 *   - Unrelated edits do NOT falsely invalidate already-proven evidence.
 *   - Modifying or deleting ANY bound file immediately decays that evidence,
 *     pinpointing the exact files that invalidated it and checks needing rerun.
 *   - Unscoped evidence (empty fileHashes) decays conservatively on epoch bump.
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM dependencies and zero `any`.
 */
export declare const DEFAULT_MAX_ASSAY_RECORDS = 32;
export type AssayCheckKind = 'diagnostics' | 'tests' | 'security' | 'mutation' | 'repro_jvr' | 'blind_verify' | 'dra';
export interface AssayEvidenceRecord {
    id: string;
    kind: AssayCheckKind;
    command: string;
    passed: boolean;
    summary: string;
    manifestHash: string;
    fileHashes: Record<string, string>;
    worktreeEpoch: number;
    decayState: 'fresh' | 'decayed';
    decayedByFiles: string[];
    decayedReason: string;
    recordedAt: string;
    decayedAt?: string;
}
export interface AssayLedgerState {
    version: 1;
    records: AssayEvidenceRecord[];
    updatedAt: string;
}
export interface AssayDecayReport {
    ledger: AssayLedgerState;
    newlyDecayedIds: string[];
    freshRecords: AssayEvidenceRecord[];
    decayedRecords: AssayEvidenceRecord[];
    needsRerunKinds: AssayCheckKind[];
    summary: string;
}
export interface AssayVerificationStatus {
    totalRecords: number;
    freshCount: number;
    decayedCount: number;
    freshPassedKinds: AssayCheckKind[];
    failedKinds: AssayCheckKind[];
    decayedKinds: AssayCheckKind[];
    missingKinds: AssayCheckKind[];
    needsRerunKinds: AssayCheckKind[];
    allRequiredFreshPassed: boolean;
    summary: string;
}
/**
 * Pure deterministic dual-lane 64-bit FNV-1a digest (128-bit hex total).
 * Used when Node's crypto SHA-256 is unavailable (e.g., browser / pure tests).
 */
export declare function computeAssayContentDigest(content: string): string;
/**
 * Order-independent canonical manifest hash over a set of filePath -> digest pairs.
 */
export declare function computeAssayManifestHash(fileHashes: Readonly<Record<string, string>>): string;
export declare function createEmptyAssayLedger(): AssayLedgerState;
export declare function normalizeAssayLedger(raw: unknown): AssayLedgerState;
/**
 * Record fresh verification evidence bound to exact file content hashes.
 * Replaces any older record for the same `(kind, command)` slot so status stays current.
 */
export declare function recordAssayEvidence(ledger: AssayLedgerState | null | undefined, input: {
    kind: AssayCheckKind;
    command?: string;
    passed: boolean;
    summary?: string;
    fileHashes?: Readonly<Record<string, string>>;
    worktreeEpoch?: number;
    nowIso?: string;
}, opts?: {
    maxRecords?: number;
}): {
    ledger: AssayLedgerState;
    record: AssayEvidenceRecord;
};
/**
 * Evaluate content-addressed decay on all fresh records against live file hashes.
 * Once a record decays, it stays decayed until a fresh check replaces it (fail-closed).
 */
export declare function evaluateAssayEvidenceDecay(ledger: AssayLedgerState | null | undefined, currentFileHashes: Readonly<Record<string, string>>, opts?: {
    currentWorktreeEpoch?: number;
    strictAddedFiles?: boolean;
    nowIso?: string;
}): AssayDecayReport;
export declare function getAssayVerificationStatus(ledger: AssayLedgerState | null | undefined, requiredKinds?: readonly AssayCheckKind[]): AssayVerificationStatus;
export declare function formatAssayEvidencePromptBlock(ledger: AssayLedgerState | null | undefined, maxChars?: number): string;
//# sourceMappingURL=assay-evidence.d.ts.map