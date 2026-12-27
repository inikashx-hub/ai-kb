/**
 * agent-preference-forks.ts
 *
 * Morae preference ambiguity detection and choice selection helpers.
 * Extracted from agent-runtime.ts to keep runtime domains modular.
 */
type UnknownRecord = Record<string, unknown>;
export interface PreferenceChoiceOption {
    id: string;
    label: string;
    description: string;
    argsPatch: UnknownRecord;
    isDefault?: boolean;
}
interface PreferencePendingActionInput {
    choiceOptions?: PreferenceChoiceOption[];
    [key: string]: unknown;
}
export declare function detectPreferenceAmbiguityFork({ toolName, args, meta, }?: {
    toolName?: string;
    args?: unknown;
    meta?: unknown;
}): {
    ambiguous: boolean;
    kind: string;
    question: string;
    detail: string;
    options: PreferenceChoiceOption[];
};
export declare function resolvePreferenceChoiceSelection({ body, pendingAction, pendingArgs, }?: {
    body?: UnknownRecord;
    pendingAction?: PreferencePendingActionInput;
    pendingArgs?: UnknownRecord;
}): {
    choiceApplied: boolean;
    invalidChoice: boolean;
    invalidChoiceId?: string | undefined;
    selectedOption: null;
    resolvedArgs: {};
} | {
    choiceApplied: boolean;
    selectedOption: PreferenceChoiceOption;
    resolvedArgs: UnknownRecord;
};
export {};
//# sourceMappingURL=agent-preference-forks.d.ts.map