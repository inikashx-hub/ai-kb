import { type WorkspaceSlotDef } from '../studio/domain-packs.js';
export declare const WORKSPACE_SLOTS: WorkspaceSlotDef[];
export declare function sanitizeAccessToken(rawToken?: string): string;
export declare function resolveWorkspaceSlots(slotDefsOrPack?: any): WorkspaceSlotDef[];
export declare function extractTransientWorkspaceTokens(rawHeaderOrReq: any, slotDefs?: any): Record<string, string>;
export declare function mergeWorkspaceTokenMaps(transientTokens?: Record<string, any>, vaultedTokens?: Record<string, any>, slotDefs?: any): Record<string, string>;
//# sourceMappingURL=workspace-token-helpers.d.ts.map