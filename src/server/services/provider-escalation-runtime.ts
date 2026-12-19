import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_EXPLORATION_MODEL,
  DEFAULT_MIN_EXPLORATION_TURNS,
  collectProviderApiKeys,
  createAcRouterFeedbackLog,
  evaluatePartialTrajectoryEscalation,
  getAvailableEscalationTargets,
  invokeExternalProvider,
} from '../../../web/lib/provider-escalation-core.mjs';
import { DEPLOY_PATHS, ROOT_REAL } from '../config/env.js';

type ExternalProviderId = 'anthropic' | 'openai';

interface FeedbackSnapshot {
  version: number;
  maxEntries: number;
  updatedAtMs: number;
  entries: any[];
}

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

function readFeedbackSnapshotFromDisk(filePath: string): Partial<FeedbackSnapshot> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeFeedbackSnapshotAtomic(filePath: string, snapshot: FeedbackSnapshot): void {
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal: keep in-memory feedback active even on read-only filesystems
  }
}

export function createProviderEscalationRuntime({
  env = process.env,
  dataDir = DEPLOY_PATHS.dataDir || ROOT_REAL,
  feedbackFileName = 'acrouter-feedback.json',
  fetchFn = globalThis.fetch,
}: {
  env?: NodeJS.ProcessEnv | Record<string, any>;
  dataDir?: string;
  feedbackFileName?: string;
  fetchFn?: typeof globalThis.fetch;
} = {}): ProviderEscalationRuntime {
  const safeBaseDir = path.resolve(dataDir || ROOT_REAL);
  const resolvedFeedbackPath = path.resolve(safeBaseDir, path.basename(feedbackFileName));
  if (!resolvedFeedbackPath.startsWith(safeBaseDir + path.sep)) {
    throw new Error('Invalid feedback log path outside dataDir');
  }

  const feedbackLog = createAcRouterFeedbackLog({
    initialState: readFeedbackSnapshotFromDisk(resolvedFeedbackPath),
    persistFn: (snapshot) => writeFeedbackSnapshotAtomic(resolvedFeedbackPath, snapshot),
  });

  const getAvailableTargets = (currentModel = DEFAULT_EXPLORATION_MODEL) =>
    getAvailableEscalationTargets({
      env,
      currentModel,
      allowPaidGeminiEscalation: String(env?.AIKB_ENABLE_PAID_GEMINI_ESCALATION || '').toLowerCase() === 'true',
    });

  const invokeProvider: ProviderEscalationRuntime['invokeProvider'] = async ({
    provider,
    model,
    baseUrl,
    contents,
    systemInstruction = '',
    toolDeclarations = [],
    maxTokens = 4096,
    signal,
    timeoutMs = 60_000,
  }) => {
    const cfg = collectProviderApiKeys(env);
    const apiKey = provider === 'anthropic' ? cfg.anthropic : cfg.openai;
    const resolvedBaseUrl = baseUrl || (provider === 'anthropic' ? cfg.anthropicBaseUrl : cfg.openaiBaseUrl);
    return invokeExternalProvider({
      provider,
      model,
      apiKey,
      baseUrl: resolvedBaseUrl,
      contents,
      systemInstruction,
      toolDeclarations,
      maxTokens,
      signal,
      timeoutMs,
      fetchFn,
    });
  };

  const evaluateTurn = (params: any) =>
    evaluatePartialTrajectoryEscalation({
      ...params,
      availableTargets: Array.isArray(params?.availableTargets)
        ? params.availableTargets
        : getAvailableTargets(params?.currentModel || DEFAULT_EXPLORATION_MODEL),
      feedbackLog,
    });

  const recordOutcome = (params: any) => feedbackLog.recordFeedback(params);

  const createLoopAdapter = ({
    explorationModel = DEFAULT_EXPLORATION_MODEL,
    minExplorationTurns = DEFAULT_MIN_EXPLORATION_TURNS,
    domainPackId = 'coding',
    taskQuery = '',
  }: {
    explorationModel?: string;
    minExplorationTurns?: number;
    domainPackId?: string;
    taskQuery?: string;
  } = {}) => ({
    explorationModel,
    minExplorationTurns,
    evaluateTurn: (turnParams: any = {}) => {
      const excluded = turnParams.excludedTargetKeys instanceof Set ? turnParams.excludedTargetKeys : new Set<string>();
      const available = getAvailableTargets(turnParams.currentModel || explorationModel).filter(
        t => !excluded.has(`${t.provider}:${t.model}`)
      );
      return evaluateTurn({
        ...turnParams,
        explorationModel,
        minExplorationTurns,
        domainPackId,
        taskQuery: turnParams.taskQuery ?? taskQuery,
        availableTargets: available,
      });
    },
    recordFeedback: (entry: any) => recordOutcome(entry),
  });

  return {
    feedbackFilePath: resolvedFeedbackPath,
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
