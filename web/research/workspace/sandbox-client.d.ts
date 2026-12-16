/**
 * Main-thread Sandbox Orchestrator:
 * - Lazily instantiates the dedicated WASM Web Worker
 * - Enforces hard execution watchdog (`worker.terminate()` on timeout or Stop)
 * - Routes per-thread OPFS scratch operations & thread deletion cleanup
 * - Sanitizes all Worker results before passing to Gemini or DOM
 */
export interface SandboxClientState {
    status: 'uninitialized' | 'loading' | 'ready' | 'running' | 'error';
    statusText: string;
    lastLanguage: string;
    lastResult: any;
    lastCode: string;
    lastThreadId: string;
    scratchFiles: any[];
    storageMode: string;
}
export declare function getSandboxClientState(): SandboxClientState;
export declare function subscribeSandboxState(listener: (state: SandboxClientState) => void): () => void;
export declare function loadSandboxAutoRun(): boolean;
export declare function saveSandboxAutoRun(autoRun: boolean): boolean;
export declare function stopSandboxExecution(): boolean;
export declare function executeSandboxCode({ language, code, threadId, inputFiles, timeoutMs, onStatus, }?: any): Promise<any>;
export declare function listThreadScratchFiles(threadId?: string): Promise<{
    storageMode: string;
    files: any[];
}>;
export declare function resetThreadScratch(threadId?: string): Promise<{
    storageMode: string;
    files: any[];
}>;
export declare function removeThreadScratchDirs(threadIds?: string | string[]): Promise<void>;
export declare function writeThreadScratchFile(threadId?: string, filename?: string, content?: string): Promise<{
    storageMode: string;
    files: any[];
}>;
export declare function readThreadScratchFile(threadId?: string, filename?: string): Promise<string | null>;
export declare function executeSandboxToolCall(toolName?: string, rawArgs?: any, { threadId, onStatus }?: any): Promise<any>;
//# sourceMappingURL=sandbox-client.d.ts.map