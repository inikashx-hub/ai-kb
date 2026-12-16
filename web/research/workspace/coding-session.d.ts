/**
 * Pure runtime-agnostic Git Worktree Coding Session declarations & helpers.
 * Zero Node/DOM globals.
 */
export declare const CODING_TOOL_NAMES: Set<string>;
export declare const CODING_WRITE_TOOL_NAMES: Set<string>;
export interface CodingToolDeclaration {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: Record<string, any>;
        required: string[];
    };
}
export declare function isCodingTool(name?: string): boolean;
export declare function getCodingToolDeclarations(): CodingToolDeclaration[];
//# sourceMappingURL=coding-session.d.ts.map