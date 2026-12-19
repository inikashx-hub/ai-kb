import {
  createAcRouterFeedbackLog,
  evaluatePartialTrajectoryEscalation,
  getAvailableEscalationTargets,
} from '../../research/agents/provider-escalation.js';

export interface ProviderEscalationRuntime {
  createLoopAdapter: (opts: {
    explorationModel?: string;
    minExplorationTurns?: number;
    domainPackId?: string;
    taskQuery?: string;
  }) => {
    explorationModel: string;
    evaluateTurn: (input: any) => any;
    recordFeedback: (entry: any) => any;
  };
  invokeProvider: (opts: {
    provider: 'anthropic' | 'openai';
    model: string;
    baseUrl?: string;
    contents: any[];
    systemInstruction?: string;
    toolDeclarations?: any[];
    signal?: AbortSignal;
  }) => Promise<{ functionCalls: any[]; text: string; content: any; usageMetadata: any }>;
  getFeedbackStats: () => any;
}

let sharedRuntime: ProviderEscalationRuntime | null = null;

function convertGeminiContentsToMessages(contents: any[] = []) {
  const messages: Array<{ role: string; content: string }> = [];
  for (const turn of Array.isArray(contents) ? contents : []) {
    const role = turn?.role === 'model' ? 'assistant' : 'user';
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const textParts: string[] = [];
    for (const p of parts) {
      if (typeof p?.text === 'string' && p.text.trim()) textParts.push(p.text);
      else if (p?.functionResponse) {
        textParts.push(`[Tool ${p.functionResponse.name}]: ${JSON.stringify(p.functionResponse.response).slice(0, 4000)}`);
      }
    }
    if (textParts.length) {
      messages.push({ role, content: textParts.join('\n') });
    }
  }
  return messages;
}

export function getSharedProviderEscalationRuntime(): ProviderEscalationRuntime {
  if (sharedRuntime) return sharedRuntime;
  const feedbackLog = createAcRouterFeedbackLog(400);

  sharedRuntime = {
    createLoopAdapter(opts = {}) {
      const explorationModel = String(opts.explorationModel || 'gemini-4-hydrogen');
      const minExplorationTurns = Number(opts.minExplorationTurns ?? 2);
      return {
        explorationModel,
        evaluateTurn(input: any = {}) {
          const availableTargets = getAvailableEscalationTargets(process.env);
          return evaluatePartialTrajectoryEscalation({
            round: input.round,
            minExplorationTurns,
            currentModel: input.currentModel || explorationModel,
            alreadyEscalated: Boolean(input.alreadyEscalated),
            traceSteps: input.traceSteps,
            taskQuery: input.taskQuery || opts.taskQuery,
            domainPackId: input.domainPackId || opts.domainPackId,
            availableTargets,
            excludedTargetKeys: input.excludedTargetKeys,
          });
        },
        recordFeedback(entry: any) {
          return feedbackLog.record(entry);
        },
      };
    },
    async invokeProvider(opts) {
      const messages = convertGeminiContentsToMessages(opts.contents);
      if (opts.provider === 'anthropic') {
        const apiKey = process.env.ANTHROPIC_API_KEY || '';
        if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not configured for escalation.');
        const base = String(opts.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
        const resp = await fetch(`${base}/v1/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: opts.model,
            max_tokens: 4096,
            ...(opts.systemInstruction ? { system: opts.systemInstruction } : {}),
            messages,
          }),
          signal: opts.signal,
        });
        if (!resp.ok) throw new Error(`Anthropic escalation failed (${resp.status}).`);
        const json: any = await resp.json();
        const text = (Array.isArray(json?.content) ? json.content : [])
          .filter((b: any) => b?.type === 'text')
          .map((b: any) => b.text)
          .join('');
        return {
          functionCalls: [],
          text,
          content: { role: 'model', parts: [{ text }] },
          usageMetadata: {
            promptTokenCount: Number(json?.usage?.input_tokens || 0),
            candidatesTokenCount: Number(json?.usage?.output_tokens || 0),
            totalTokenCount: Number(json?.usage?.input_tokens || 0) + Number(json?.usage?.output_tokens || 0),
          },
        };
      }

      const apiKey = process.env.OPENAI_API_KEY || '';
      if (!apiKey) throw new Error('OPENAI_API_KEY is not configured for escalation.');
      const base = String(opts.baseUrl || 'https://api.openai.com').replace(/\/+$/, '');
      const resp = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: opts.model,
          messages: [
            ...(opts.systemInstruction ? [{ role: 'system', content: opts.systemInstruction }] : []),
            ...messages,
          ],
        }),
        signal: opts.signal,
      });
      if (!resp.ok) throw new Error(`OpenAI escalation failed (${resp.status}).`);
      const json: any = await resp.json();
      const text = String(json?.choices?.[0]?.message?.content || '');
      return {
        functionCalls: [],
        text,
        content: { role: 'model', parts: [{ text }] },
        usageMetadata: {
          promptTokenCount: Number(json?.usage?.prompt_tokens || 0),
          candidatesTokenCount: Number(json?.usage?.completion_tokens || 0),
          totalTokenCount: Number(json?.usage?.total_tokens || 0),
        },
      };
    },
    getFeedbackStats() {
      return feedbackLog.getStats();
    },
  };
  return sharedRuntime;
}
