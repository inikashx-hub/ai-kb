import fs from 'node:fs';
import path from 'node:path';
import {
  createAcRouterFeedbackLog,
  evaluatePartialTrajectoryEscalation,
  getAvailableEscalationTargets,
} from '../../research/agents/provider-escalation.js';

type ExternalProviderId = 'anthropic' | 'openai';

export interface ProviderEscalationRuntime {
  feedbackFilePath: string;
  getFeedbackLog: () => ReturnType<typeof createAcRouterFeedbackLog>;
  getAvailableTargets: (currentModel?: string) => ReturnType<typeof getAvailableEscalationTargets>;
  evaluateTurn: (params: any) => ReturnType<typeof evaluatePartialTrajectoryEscalation>;
  recordOutcome: (params: any) => any;
  invokeProvider: (params: {
    provider: ExternalProviderId;
    model: string;
    baseUrl?: string;
    contents: any[];
    systemInstruction?: string;
    toolDeclarations?: any[];
    maxTokens?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
  }) => Promise<any>;
  createLoopAdapter: (opts?: {
    explorationModel?: string;
    minExplorationTurns?: number;
    domainPackId?: string;
    taskQuery?: string;
  }) => any;
}

export function createProviderEscalationRuntime({
  env = process.env,
  dataDir = path.join(process.cwd(), 'data'),
  feedbackFileName = 'provider-escalation-feedback.json',
}: {
  env?: NodeJS.ProcessEnv | Record<string, any>;
  dataDir?: string;
  feedbackFileName?: string;
  fetchFn?: typeof globalThis.fetch;
} = {}): ProviderEscalationRuntime {
  const feedbackFilePath = path.join(dataDir, feedbackFileName);
  let initialEntries: any[] = [];
  try {
    if (fs.existsSync(feedbackFilePath)) {
      const parsed = JSON.parse(fs.readFileSync(feedbackFilePath, 'utf8'));
      if (Array.isArray(parsed)) initialEntries = parsed;
    }
  } catch {}

  const feedbackLog = createAcRouterFeedbackLog(initialEntries);
  const persist = () => {
    try {
      fs.mkdirSync(path.dirname(feedbackFilePath), { recursive: true });
      fs.writeFileSync(feedbackFilePath, JSON.stringify(feedbackLog.exportState(), null, 2), 'utf8');
    } catch {}
  };

  const getAvailableTargets = (currentModel = '') => getAvailableEscalationTargets(env, currentModel);

  const evaluateTurn = (params: any = {}) =>
    evaluatePartialTrajectoryEscalation({
      ...params,
      availableTargets: getAvailableTargets(params?.currentModel || ''),
    });

  const recordOutcome = (params: any = {}) => {
    const entry = feedbackLog.record(params);
    persist();
    return entry;
  };

  const invokeProvider: ProviderEscalationRuntime['invokeProvider'] = async ({ provider, model }) => {
    throw new Error(`External escalation provider "${provider}:${model}" is not configured in this environment.`);
  };

  const createLoopAdapter: ProviderEscalationRuntime['createLoopAdapter'] = (opts = {}) => ({
    explorationModel: opts.explorationModel || '',
    minExplorationTurns: Math.max(1, Number(opts.minExplorationTurns) || 2),
    evaluateTurn: (params: any = {}) =>
      evaluateTurn({
        minExplorationTurns: opts.minExplorationTurns ?? 2,
        domainPackId: opts.domainPackId || params.domainPackId || '',
        taskQuery: opts.taskQuery || params.taskQuery || '',
        ...params,
      }),
    recordFeedback: (fb: any) => recordOutcome(fb),
  });

  return {
    feedbackFilePath,
    getFeedbackLog: () => feedbackLog,
    getAvailableTargets,
    evaluateTurn,
    recordOutcome,
    invokeProvider,
    createLoopAdapter,
  };
}

let sharedRuntime: ProviderEscalationRuntime | null = null;
export function getSharedProviderEscalationRuntime(): ProviderEscalationRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createProviderEscalationRuntime();
  }
  return sharedRuntime;
}
