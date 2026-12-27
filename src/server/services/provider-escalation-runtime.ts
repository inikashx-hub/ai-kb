import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_EXPLORATION_MODEL,
  createAcRouterFeedbackLog,
  evaluatePartialTrajectoryEscalation,
  getAvailableEscalationTargets,
  invokeExternalProvider,
  type AcRouterFeedbackEntry,
  type EscalationTarget,
  type GeminiTurn,
  type ToolDeclarationLike,
} from '../../research/agents/provider-escalation.js';

export interface ProviderEscalationRuntime {
  createLoopAdapter: (opts?: {
    explorationModel?: string;
    minExplorationTurns?: number;
    domainPackId?: string;
    taskQuery?: string;
  }) => {
    explorationModel: string;
    evaluateTurn: (input?: Record<string, unknown>) => ReturnType<typeof evaluatePartialTrajectoryEscalation>;
    recordFeedback: (entry: AcRouterFeedbackEntry) => AcRouterFeedbackEntry;
  };
  invokeProvider: (opts: {
    provider: 'anthropic' | 'openai';
    model: string;
    baseUrl?: string;
    contents: GeminiTurn[];
    systemInstruction?: string;
    toolDeclarations?: ToolDeclarationLike[];
    signal?: AbortSignal;
  }) => ReturnType<typeof invokeExternalProvider>;
  getAvailableTargets: (currentModel?: string) => EscalationTarget[];
  getFeedbackLog: () => ReturnType<typeof createAcRouterFeedbackLog>;
  recordOutcome: (entry: AcRouterFeedbackEntry) => AcRouterFeedbackEntry;
  getFeedbackStats: () => { total: number; passed: number; passRate: number };
}

export function createProviderEscalationRuntime(opts: {
  env?: Record<string, unknown>;
  dataDir?: string;
  feedbackFileName?: string;
  maxEntries?: number;
} = {}): ProviderEscalationRuntime {
  const env = opts.env || process.env;
  const feedbackPath = opts.dataDir
    ? path.join(opts.dataDir, opts.feedbackFileName || 'acrouter-feedback.json')
    : '';
  let initial: AcRouterFeedbackEntry[] = [];
  if (feedbackPath && fs.existsSync(feedbackPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(feedbackPath, 'utf8'));
      if (Array.isArray(parsed)) initial = parsed as AcRouterFeedbackEntry[];
    } catch (err) {
      console.warn('[provider-escalation-runtime] Failed to read feedback log:', String((err as Error)?.message || err));
    }
  }
  const feedbackLog = createAcRouterFeedbackLog(opts.maxEntries || 400, initial);

  const persist = () => {
    if (!feedbackPath) return;
    try {
      fs.mkdirSync(path.dirname(feedbackPath), { recursive: true });
      fs.writeFileSync(feedbackPath, JSON.stringify(feedbackLog.getEntries(), null, 2), 'utf8');
    } catch (err) {
      console.warn('[provider-escalation-runtime] Failed to persist feedback log:', String((err as Error)?.message || err));
    }
  };

  const recordOutcome = (entry: AcRouterFeedbackEntry) => {
    const rec = feedbackLog.record(entry);
    persist();
    return rec;
  };

  const getTargets = (currentModel = DEFAULT_EXPLORATION_MODEL) =>
    getAvailableEscalationTargets({ env, currentModel });

  return {
    createLoopAdapter(adapterOpts = {}) {
      const explorationModel = String(adapterOpts.explorationModel || DEFAULT_EXPLORATION_MODEL);
      const minExplorationTurns = Number(adapterOpts.minExplorationTurns ?? 2);
      return {
        explorationModel,
        evaluateTurn(input: Record<string, unknown> = {}) {
          const candidates = getTargets(String(input.currentModel || explorationModel));
          const evalRes = evaluatePartialTrajectoryEscalation({
            round: Number(input.round || 0),
            minExplorationTurns,
            currentModel: String(input.currentModel || explorationModel),
            alreadyEscalated: Boolean(input.alreadyEscalated),
            traceSteps: Array.isArray(input.traceSteps) ? (input.traceSteps as Array<{ status?: string }>) : [],
            activeContents: Array.isArray(input.activeContents)
              ? (input.activeContents as GeminiTurn[])
              : Array.isArray(input.contents)
                ? (input.contents as GeminiTurn[])
                : [],
            taskQuery: String(input.taskQuery || adapterOpts.taskQuery || ''),
            domainPackId: String(input.domainPackId || adapterOpts.domainPackId || 'coding'),
            availableTargets: candidates,
            excludedTargetKeys: input.excludedTargetKeys instanceof Set ? (input.excludedTargetKeys as Set<string>) : undefined,
          });
          if (evalRes.shouldEscalate && evalRes.rankedTargets && evalRes.rankedTargets.length > 0) {
            const ranked = feedbackLog.rankTargets({
              signature: evalRes.taskSignature,
              bucket: evalRes.taskBucket,
              candidates: evalRes.rankedTargets,
            });
            return { ...evalRes, target: ranked[0], rankedTargets: ranked };
          }
          return evalRes;
        },
        recordFeedback(entry: AcRouterFeedbackEntry) {
          return recordOutcome(entry);
        },
      };
    },
    async invokeProvider(callOpts) {
      const apiKey =
        callOpts.provider === 'anthropic'
          ? String(env.ANTHROPIC_API_KEY || '')
          : String(env.OPENAI_API_KEY || '');
      return invokeExternalProvider({
        provider: callOpts.provider,
        model: callOpts.model,
        apiKey,
        baseUrl: callOpts.baseUrl,
        contents: callOpts.contents,
        systemInstruction: callOpts.systemInstruction,
        toolDeclarations: callOpts.toolDeclarations,
        signal: callOpts.signal,
      });
    },
    getAvailableTargets: getTargets,
    getFeedbackLog() {
      return feedbackLog;
    },
    recordOutcome,
    getFeedbackStats() {
      return feedbackLog.getStats();
    },
  };
}

let sharedRuntime: ProviderEscalationRuntime | null = null;

export function getSharedProviderEscalationRuntime(): ProviderEscalationRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createProviderEscalationRuntime({ env: process.env });
  }
  return sharedRuntime;
}
