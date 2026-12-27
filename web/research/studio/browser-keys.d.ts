import { DEFAULT_PRIMARY_TEXT_MODEL, DEFAULT_FALLBACK_TEXT_MODELS, isVertexExpressKey, resolveThinkingLevelForModel, unwrapGeminiError, formatGeminiError, isModelUnavailableError, isTransientModelError, isModelWideOverloadError, isKeyAuthOrDisabledError, shouldRotateGeminiKey, findNextCascadeIndex, type CascadeAttemptStep } from '../agents/gemini-cascade.js';
export declare const BROWSER_KEYS_STORAGE_KEY = "ai_kb_browser_gemini_keys_v1";
export declare const BROWSER_TAVILY_KEY_STORAGE_KEY = "ai_kb_browser_tavily_key_v1";
export declare const BROWSER_EXA_KEY_STORAGE_KEY = "ai_kb_browser_exa_key_v1";
export { DEFAULT_PRIMARY_TEXT_MODEL, DEFAULT_FALLBACK_TEXT_MODELS, isVertexExpressKey, resolveThinkingLevelForModel, unwrapGeminiError, formatGeminiError, isModelUnavailableError, isTransientModelError, isModelWideOverloadError, isKeyAuthOrDisabledError, shouldRotateGeminiKey, findNextCascadeIndex, };
export declare function parseBrowserApiKeys(rawText?: string): string[];
export declare function maskApiKey(key?: string): string;
export interface BrowserAttemptOptions {
    keys?: string[];
    workerOffset?: number;
    preferredKeyIndex?: number;
    primaryModel?: string;
    fallbackModels?: string[];
    skippedModels?: Iterable<string>;
    cooldownPairs?: Iterable<string>;
    disabledKeys?: Iterable<number>;
}
export declare function buildBrowserAttemptSequence(opts?: BrowserAttemptOptions): CascadeAttemptStep[];
export declare function extractNonThoughtText(parts: Array<{
    thought?: boolean;
    text?: string;
} | null | undefined>): string;
export declare function buildBrowserGeminiUrl(model: string, method: string, apiKey: string, { useVertex }?: {
    useVertex?: boolean;
}): string;
export declare function buildBrowserLiveWsUrl(apiKey: string): string;
//# sourceMappingURL=browser-keys.d.ts.map