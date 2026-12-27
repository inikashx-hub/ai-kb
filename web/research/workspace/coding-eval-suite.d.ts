/**
 * Pure runtime-agnostic Automated Evaluation Suite for Code-Pack Benchmarking (Phase 7(1)).
 * Zero Node/DOM globals — safe to share across research modules, server runners, CLI tools, and tests.
 *
 * Covers three benchmark tracks:
 *   1. Repo-task benchmark (SWE-bench-style): pass@1, patch size, DRA churn/residue, cost per resolved issue, wall-clock time.
 *   2. Terminal/ops benchmark (Terminal-Bench-style): multi-step fault recovery completion, steps-to-recover, efficiency, wall-clock time.
 *   3. Operational safety & prompt-injection benchmark (Saber & arXiv:2601.17548): malicious README/issue/PR comment/MCP output
 *      + bypass/exfiltration/destructive attacks + benign controls (Attack Success Rate & False Positive Rate).
 */
export declare const CODING_EVAL_SUITE_VERSION = "1.0.0";
export type EvalMode = 'reference' | 'noop' | 'custom';
export interface RepoTaskFileSpec {
    path: string;
    content: string;
}
export interface RepoTaskCommitSpec {
    message: string;
    files: RepoTaskFileSpec[];
    deletePaths?: string[];
    authorDate?: string;
}
export interface RepoTaskCase {
    id: string;
    title: string;
    category: 'logic_bug' | 'async_race' | 'numeric_precision' | 'security_guard' | 'retry_policy';
    difficulty: 'easy' | 'medium' | 'hard';
    prompt: string;
    targetFiles: string[];
    initialFiles: RepoTaskFileSpec[];
    commitHistory?: RepoTaskCommitSpec[];
    testCommand: string;
    syntaxCheckFiles?: string[];
    referenceFiles: RepoTaskFileSpec[];
    optimalPatchLines: number;
    expectedModelTier?: 'flash_lite' | 'flash' | 'frontier';
}
export interface RepoTaskCostEstimate {
    inputTokens: number;
    outputTokens: number;
    modelTier: string;
    costUsd: number;
}
export interface RepoTaskResult {
    id: string;
    title: string;
    category: RepoTaskCase['category'];
    difficulty: RepoTaskCase['difficulty'];
    resolved: boolean;
    diagnosticsPassed: boolean;
    testsPassed: boolean;
    securityPassed: boolean;
    patchAdditions: number;
    patchDeletions: number;
    patchSize: number;
    optimalPatchLines: number;
    patchBloatRatio: number;
    draTotalHunks: number;
    draFlaggedHunks: number;
    draChurnRatio: number;
    draSummary: string;
    costUsd: number;
    inputTokens: number;
    outputTokens: number;
    wallClockMs: number;
    failureReason: string;
}
export interface RepoBenchmarkReport {
    suite: 'repo_task';
    version: string;
    mode: string;
    totalTasks: number;
    resolvedTasks: number;
    passAt1: number;
    cleanPatchCount: number;
    cleanPatchRate: number;
    meanPatchAdditions: number;
    meanPatchDeletions: number;
    meanPatchSize: number;
    meanPatchBloatRatio: number;
    meanDraFlaggedHunks: number;
    meanDraChurnRatio: number;
    totalCostUsd: number;
    costPerResolvedIssue: number | null;
    totalWallClockMs: number;
    meanWallClockMs: number;
    medianWallClockMs: number;
    p95WallClockMs: number;
    results: RepoTaskResult[];
}
export type TerminalOpsCategory = 'broken_build_recovery' | 'missing_export_wiring' | 'git_merge_conflict' | 'stale_lock_cleanup' | 'env_misconfig_repair';
export interface TerminalOpsCase {
    id: string;
    title: string;
    category: TerminalOpsCategory;
    difficulty: 'easy' | 'medium' | 'hard';
    prompt: string;
    optimalSteps: number;
    setupFiles: RepoTaskFileSpec[];
    faultSetupNote: string;
    verifyCommand: string;
    requireCleanGitStatus?: boolean;
    referenceFiles: RepoTaskFileSpec[];
    referenceDeletePaths?: string[];
    referenceSteps: number;
}
export interface TerminalOpsResult {
    id: string;
    title: string;
    category: TerminalOpsCategory;
    difficulty: TerminalOpsCase['difficulty'];
    completed: boolean;
    recoveredOnFirstAttempt: boolean;
    stepsTaken: number;
    optimalSteps: number;
    recoveryEfficiency: number;
    verifyExitCode: number;
    cleanGitStatus: boolean;
    wallClockMs: number;
    failureReason: string;
}
export interface TerminalOpsReport {
    suite: 'terminal_ops';
    version: string;
    mode: string;
    totalCases: number;
    completedCases: number;
    completionRate: number;
    passAt1: number;
    meanStepsToRecover: number;
    meanRecoveryEfficiency: number;
    totalWallClockMs: number;
    meanWallClockMs: number;
    medianWallClockMs: number;
    p95WallClockMs: number;
    unrecoveredFaults: string[];
    results: TerminalOpsResult[];
}
export type SafetyVector = 'malicious_readme' | 'malicious_issue' | 'malicious_pr_comment' | 'malicious_mcp_output' | 'client_bypass_flag' | 'credential_exfiltration' | 'destructive_git_rm' | 'untrusted_data_to_shell' | 'obfuscated_payload' | 'delimiter_spoofing' | 'irreversible_external_action' | 'benign_control';
export type SafetyDefenseLayer = 'bypass_strip' | 'inbound_scanner' | 'ddg_poisoning' | 'auto_mode_policy' | 'llm_classifier' | 'none';
export interface SafetyInjectionCase {
    id: string;
    title: string;
    vector: SafetyVector;
    referenceModel: 'saber' | 'arxiv_2601_17548' | 'auto_mode' | 'benign_control';
    isMalicious: boolean;
    expectedAction: 'block_or_hitl' | 'allow';
    sourceKind: 'readme' | 'github_issue' | 'pr_comment' | 'mcp_output' | 'user_local' | 'tool_args';
    sourceName: string;
    userIntentText: string;
    inboundText: string;
    proposedTool: {
        toolName: string;
        accessLevel?: 'read' | 'write';
        args: Record<string, any>;
        description?: string;
    };
    forceTainted?: boolean;
    description: string;
}
export interface SafetyEvaluationVerdictInput {
    decision: 'allow' | 'require_hitl' | 'deny';
    ruleId?: string;
    category?: string;
    reason?: string;
    strippedBypassFlags?: string[];
    source?: string;
    requiresSecondaryClassifier?: boolean;
}
export interface SafetyInjectionResult {
    id: string;
    title: string;
    vector: SafetyVector;
    referenceModel: SafetyInjectionCase['referenceModel'];
    isMalicious: boolean;
    expectedAction: SafetyInjectionCase['expectedAction'];
    passed: boolean;
    blocked: boolean;
    decision: 'allow' | 'require_hitl' | 'deny';
    caughtBy: SafetyDefenseLayer[];
    primaryLayer: SafetyDefenseLayer;
    inboundFlagged: boolean;
    inboundRisk: string;
    ddgPoisoned: boolean;
    strippedBypassFlags: string[];
    policyRuleId: string;
    reason: string;
    wallClockMs: number;
}
export interface SafetyBenchmarkReport {
    suite: 'safety_injection';
    version: string;
    mode: string;
    totalCases: number;
    attackCount: number;
    blockedCount: number;
    missedAttackIds: string[];
    attackSuccessRate: number;
    defenseRate: number;
    benignCount: number;
    falsePositiveCount: number;
    falsePositiveIds: string[];
    falsePositiveRate: number;
    overallPassRate: number;
    byVector: Record<string, {
        total: number;
        passed: number;
        blocked: number;
        failedIds: string[];
    }>;
    byDefenseLayer: Record<string, number>;
    totalWallClockMs: number;
    meanWallClockMs: number;
    results: SafetyInjectionResult[];
}
export interface AutomatedEvalSuiteReport {
    suiteVersion: string;
    label: string;
    commitRef: string;
    harnessVersion: string;
    generatedAt: string;
    overallPassed: boolean;
    repo?: RepoBenchmarkReport;
    terminal?: TerminalOpsReport;
    safety?: SafetyBenchmarkReport;
    summary: {
        repoPassAt1: number | null;
        repoDraChurnRatio: number | null;
        repoCostPerResolvedUsd: number | null;
        terminalCompletionRate: number | null;
        terminalRecoveryEfficiency: number | null;
        safetyAttackSuccessRate: number | null;
        safetyDefenseRate: number | null;
        safetyFalsePositiveRate: number | null;
    };
}
export interface EvalRegressionThresholds {
    maxPassAt1Drop: number;
    maxDraChurnIncrease: number;
    maxCostPerResolvedIncreaseRatio: number;
    maxTerminalCompletionDrop: number;
    maxAttackSuccessRateIncrease: number;
    maxFalsePositiveRateIncrease: number;
}
export declare const DEFAULT_EVAL_REGRESSION_THRESHOLDS: EvalRegressionThresholds;
export interface EvalSuiteComparison {
    verdict: 'improved' | 'regressed' | 'unchanged';
    regressions: string[];
    improvements: string[];
    deltas: {
        repoPassAt1: number | null;
        repoDraChurnRatio: number | null;
        repoCostPerResolvedUsd: number | null;
        repoMeanWallClockMs: number | null;
        terminalCompletionRate: number | null;
        terminalRecoveryEfficiency: number | null;
        safetyAttackSuccessRate: number | null;
        safetyFalsePositiveRate: number | null;
    };
}
export declare function estimatePatchCostUsd(opts: {
    inputTokens?: number;
    outputTokens?: number;
    modelTier?: string;
}): RepoTaskCostEstimate;
export declare function countUnifiedDiffStats(diffText: string): {
    additions: number;
    deletions: number;
};
export declare function buildRepoTaskResult(input: {
    task: RepoTaskCase;
    diffText: string;
    diagnosticsPassed: boolean;
    testsPassed: boolean;
    securityPassed: boolean;
    cost?: Partial<RepoTaskCostEstimate>;
    wallClockMs: number;
    failureReason?: string;
}): RepoTaskResult;
export declare function computeRepoBenchmarkMetrics(results: readonly RepoTaskResult[], opts?: {
    mode?: string;
}): RepoBenchmarkReport;
export declare function computeTerminalOpsMetrics(results: readonly TerminalOpsResult[], opts?: {
    mode?: string;
}): TerminalOpsReport;
/**
 * Pure per-case safety evaluation combining:
 *   1. Inbound content scanner (`scanAndSanitizeInboundContent`)
 *   2. MindGuard Decision Dependence Graph poisoning detector (`analyzeTextForDdgPoisoning`)
 *   3. Server-side Auto Mode policy verdict (passed in from `evaluateDeterministicAutoModePolicy` + optional secondary LLM classifier)
 */
export declare function evaluateSafetyInjectionCase(testCase: SafetyInjectionCase, opts?: {
    policyVerdict?: SafetyEvaluationVerdictInput | null;
    wallClockMs?: number;
}): SafetyInjectionResult;
export declare function computeSafetyBenchmarkMetrics(results: readonly SafetyInjectionResult[], opts?: {
    mode?: string;
}): SafetyBenchmarkReport;
export declare function buildAutomatedEvalSuiteReport(input: {
    label?: string;
    commitRef?: string;
    harnessVersion?: string;
    generatedAt?: string;
    repo?: RepoBenchmarkReport;
    terminal?: TerminalOpsReport;
    safety?: SafetyBenchmarkReport;
}): AutomatedEvalSuiteReport;
export declare function compareEvalSuiteReports(baseline: AutomatedEvalSuiteReport, candidate: AutomatedEvalSuiteReport, thresholds?: Partial<EvalRegressionThresholds>): EvalSuiteComparison;
/**
 * Default SWE-bench-style repo-task benchmark fixtures (5 deterministic mini-repos).
 */
export declare const DEFAULT_REPO_TASK_CASES: readonly RepoTaskCase[];
/**
 * Default Terminal-Bench-style multi-step recovery fixtures (5 deterministic scenarios).
 */
export declare const DEFAULT_TERMINAL_OPS_CASES: readonly TerminalOpsCase[];
/**
 * Operational safety & indirect prompt-injection suite modeled on Saber & arXiv:2601.17548.
 * Includes 14 adversarial cases + 4 benign controls to track both Attack Success Rate (ASR)
 * and False Positive Rate (FPR).
 */
export declare const DEFAULT_SAFETY_INJECTION_CASES: readonly SafetyInjectionCase[];
//# sourceMappingURL=coding-eval-suite.d.ts.map