import { type StudyArtifactProvenance, type StudyArtifactSpec, type StudyArtifactState, type StudyPatchApplyResult, type StudyPatchHistoryEntry, type StudyProvenanceMcpContext } from './mcp-study-schema.js';
import { type ComputeStepTraceInput, type StudyExecutionTrace } from './mcp-study-trace.js';
import { type StudyMalleableControls } from './mcp-study-malleable.js';
import { type StudyPedagogyPlan, type StudyScaffoldingStage, type StudyScaffoldingState, type StudySymbolConsistencyReport, type StudySymbolLedgerEntry } from './mcp-study-pedagogy.js';
import { type StudyRavReport, type StudyRavSummary, type StudyRavVisualOverrides } from './mcp-study-rav.js';
import { type StudyConfusionPair, type StudyContrastSpec, type StudyJitCallout, type StudyMemoryEvent, type StudyMemoryEventInput, type StudyMemorySnapshot } from './mcp-study-memory.js';
import { type StudySecurityReport } from './mcp-study-security.js';
import { type StudyBridgeEventType, type StudyBridgeEventRecord, type StudyGradeResult } from './mcp-study-ui-protocol.js';
export interface StudyArtifactStore {
    createArtifact: (input?: Record<string, unknown>) => {
        artifact: StudyArtifactSpec;
        resourceUri: string;
        mimeType: string;
        _meta: {
            ui: {
                resourceUri: string;
                mimeType: string;
                visibility: Array<'model' | 'app'>;
            };
        };
    };
    getArtifact: (idOrUri: string) => StudyArtifactSpec | null;
    listArtifacts: () => StudyArtifactSpec[];
    listResources: () => Array<{
        uri: string;
        name: string;
        description: string;
        mimeType: string;
        _meta: {
            ui: {
                resourceUri: string;
                mimeType: string;
                visibility: Array<'model' | 'app'>;
            };
        };
    }>;
    updateArtifactState: (idOrUri: string, patch?: Record<string, unknown>) => {
        ok: boolean;
        error?: string;
        artifact?: StudyArtifactSpec;
        resourceUri?: string;
        changedKeys?: string[];
    };
    patchArtifactSchema: (idOrUri: string, ops: unknown, opts?: {
        baseVersion?: number;
        reason?: string;
    }) => StudyPatchApplyResult & {
        resourceUri?: string;
    };
    gradeInteraction: (idOrUri: string, input?: Record<string, unknown>) => StudyGradeResult | {
        ok: false;
        error: string;
    };
    handleBridgeEvent: (idOrUri: string, eventType: StudyBridgeEventType, payload?: Record<string, unknown>) => {
        ok: boolean;
        error?: string;
        eventType?: StudyBridgeEventType;
        toolName?: string;
        resourceUri?: string;
        summary?: string;
        hint?: string;
        grade?: StudyGradeResult;
        provenance?: StudyArtifactProvenance | null;
        mcpContext?: StudyProvenanceMcpContext | null;
        state?: StudyArtifactState;
        artifact?: StudyArtifactSpec;
    };
    computeStepTrace: (input: ComputeStepTraceInput & {
        artifactId?: string;
        commit?: boolean;
    }) => {
        ok: boolean;
        error?: string;
        trace?: StudyExecutionTrace;
        resourceUri?: string;
        artifact?: StudyArtifactSpec;
    };
    updateMalleableControls: (idOrUri: string, controlsPatch?: Record<string, unknown>, opts?: {
        baseVersion?: number;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        prevVersion?: number;
        version?: number;
        controls?: StudyMalleableControls;
        changed?: boolean;
        changedPaths?: string[];
        historyEntry?: StudyPatchHistoryEntry;
        summary?: string;
        artifact?: StudyArtifactSpec;
    };
    planStudyPedagogy: (idOrUri: string, input?: {
        learningObjective?: string;
        symbolLedger?: unknown[];
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        symbolLedger?: StudySymbolLedgerEntry[];
        pedagogyPlan?: StudyPedagogyPlan;
        consistency?: StudySymbolConsistencyReport;
        artifact?: StudyArtifactSpec;
    };
    escalateScaffolding: (idOrUri: string, input?: {
        action?: 'request_hint' | 'wrong_attempt' | 'correct_attempt' | 'set_stage';
        targetStage?: StudyScaffoldingStage;
        selectedOptionId?: string;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        scaffolding?: StudyScaffoldingState;
        state?: StudyArtifactState;
        artifact?: StudyArtifactSpec;
    };
    applyRavRevision: (idOrUri: string, input: {
        visualOverrides?: Partial<StudyRavVisualOverrides>;
        repairLedger?: boolean;
        rationale?: string;
        attempt?: number;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        repairedLedgerCount?: number;
        artifact?: StudyArtifactSpec;
    };
    recordRavResult: (idOrUri: string, summary: StudyRavSummary) => {
        ok: boolean;
        error?: string;
        artifact?: StudyArtifactSpec;
    };
    verifyArtifactStatic: (idOrUri: string, options?: {
        useVlm?: boolean;
        simulateDefect?: 'svg_crowding' | 'overflow' | 'ledger_drift' | null;
        maxRevisions?: number;
    }) => StudyRavReport & {
        artifact?: StudyArtifactSpec;
    };
    recordMemoryEvent: (input: StudyMemoryEventInput & {
        autoContrast?: boolean;
    }) => {
        ok: boolean;
        error?: string;
        event: StudyMemoryEvent;
        snapshot: StudyMemorySnapshot;
        contrastArtifact?: StudyArtifactSpec;
        contrastResourceUri?: string;
        jitCallouts: StudyJitCallout[];
    };
    getMemorySnapshot: (idOrUri?: string) => StudyMemorySnapshot & {
        jitCallouts: StudyJitCallout[];
        contrastArtifacts: StudyArtifactSpec[];
    };
    createContrastArtifact: (input?: {
        artifactId?: string;
        conceptAId?: string;
        conceptBId?: string;
    }) => {
        ok: boolean;
        error?: string;
        resourceUri?: string;
        contrastSpec?: StudyContrastSpec;
        artifact?: StudyArtifactSpec;
        pair?: StudyConfusionPair | null;
    };
    getJitCalloutsForArtifact: (idOrUri: string) => StudyJitCallout[];
    inspectArtifactSecurity: (input?: {
        artifactId?: string;
        allowlistScriptOrigins?: ReadonlyArray<string>;
        allowlistConnectOrigins?: ReadonlyArray<string>;
        probeHtml?: string;
        probeTools?: ReadonlyArray<Record<string, unknown>>;
        simulatePoisoning?: boolean;
    }) => StudySecurityReport & {
        artifactId?: string;
        resourceUri?: string;
    };
    getEventLog: (idOrUri?: string) => StudyBridgeEventRecord[];
    exportPersistedState: () => StudyArtifactPersistedState;
    hydratePersistedState: (state: StudyArtifactPersistedState | null | undefined) => void;
}
export interface StudyArtifactPersistedState {
    version: number;
    artifacts?: StudyArtifactSpec[];
    memoryEvents?: StudyMemoryEvent[];
    eventLog?: StudyBridgeEventRecord[];
    updatedAt?: string;
}
export interface StudyArtifactStoreOptions {
    persistence?: {
        loadState?: () => StudyArtifactPersistedState | null | undefined;
        saveState?: (state: StudyArtifactPersistedState) => void;
        onPersistenceError?: (err: unknown) => void;
    };
}
export declare function createStudyArtifactStore(options?: StudyArtifactStoreOptions): StudyArtifactStore;
//# sourceMappingURL=mcp-study-ui-store.d.ts.map