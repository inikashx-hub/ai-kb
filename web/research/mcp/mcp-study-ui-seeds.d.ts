import { type StudyArtifactSpec } from './mcp-study-schema.js';
import { type StudyBridgeMethod, type StudyBridgeValidationResult } from './mcp-study-ui-protocol.js';
export declare function buildSeedArtifacts(): StudyArtifactSpec[];
export declare function buildDefaultArtifactFromInput(rawInput: Record<string, unknown>, id: string): StudyArtifactSpec;
export declare function cloneArtifact(a: StudyArtifactSpec): StudyArtifactSpec;
export declare function buildStudyBridgeJsonRpcRequest({ id, method, params, nonce, }: {
    id?: string | number | null;
    method: StudyBridgeMethod;
    params?: Record<string, unknown>;
    nonce: string;
}): Record<string, unknown>;
export declare function validateStudyBridgeJsonRpcMessage(data: unknown, expectedNonce?: string): StudyBridgeValidationResult;
//# sourceMappingURL=mcp-study-ui-seeds.d.ts.map