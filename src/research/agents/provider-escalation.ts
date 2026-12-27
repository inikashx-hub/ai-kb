import { isPrivateOrLocalHostname } from '../security/primitives.js';
import { logSwallowed } from '../error-log.js';

export type EscalationProvider = 'gemini' | 'anthropic' | 'openai';

export const DEFAULT_EXPLORATION_MODEL = 'gemini-4-hydrogen';

export interface EscalationTarget {
  provider: EscalationProvider;
  model: string;
  baseUrl?: string;
  tier?: 'standard' | 'frontier';
  priority?: number;
  passRate?: number;
  attempts?: number;
}

export interface EscalationUsageAcc {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AcRouterFeedbackEntry {
  signature?: string;
  bucket?: string;
  provider?: string;
  model?: string;
  pass?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  escalated?: boolean;
  at?: string;
}

export interface PartialTrajectorySignals {
  round: number;
  recentErrors: number;
  repeatedEditFailures: boolean;
  editFailureCount: number;
  failingTests: boolean;
  growingStackTrace: boolean;
  filesTouchedCount: number;
  filesTouched: string[];
  filesReadCount?: number;
  filesRead?: string[];
}

export interface GeminiContentPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name?: string; response?: Record<string, unknown> };
}

export interface GeminiTurn {
  role?: string;
  parts?: GeminiContentPart[];
}

export interface ToolDeclarationLike {
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (isPrivateOrLocalHostname(h)) return true;
  // Block single-integer, hex, octal, or shorthand IPv4 literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(h)) return true;
  if (/^\d+(?:\.\d+){1,3}$/.test(h)) {
    const parts = h.split('.');
    if (parts.length !== 4 || parts.some(p => p.length > 1 && p.startsWith('0'))) {
      return true;
    }
  }
  if (/^(?:0x[0-9a-f]+|0[0-7]+)(?:\.(?:0x[0-9a-f]+|0[0-7]+|\d+)){1,3}$/i.test(h)) {
    return true;
  }
  return false;
}

export function validateExternalBaseUrl(rawUrl = '', fallbackUrl = ''): string {
  const fallback = String(fallbackUrl || '').replace(/\/+$/, '');
  const candidate = String(rawUrl || '').trim();
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return fallback;
    if (parsed.username || parsed.password) return fallback;
    if (isPrivateOrLocalHost(parsed.hostname)) return fallback;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

export function detectProviderForModel(model = ''): EscalationProvider {
  const m = String(model || '').trim().toLowerCase();
  if (m.includes('claude') || m.includes('sonnet') || m.includes('opus') || m.includes('haiku')) {
    return 'anthropic';
  }
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4') || m.includes('codex')) {
    return 'openai';
  }
  return 'gemini';
}

function stripProviderPrefix(model: string, provider: EscalationProvider): string {
  const clean = String(model || '').trim();
  const prefix = `${provider}/`;
  return clean.toLowerCase().startsWith(prefix) ? clean.slice(prefix.length) : clean;
}

export function collectProviderApiKeys(env: Record<string, unknown> = {}) {
  const geminiKey = String(env.GEMINI_API_KEY || '').trim();
  const anthropicKey = String(env.ANTHROPIC_API_KEY || '').trim();
  const openaiKey = String(env.OPENAI_API_KEY || '').trim();
  const anthropicModel = stripProviderPrefix(
    String(env.ANTHROPIC_ESCALATION_MODEL || 'claude-sonnet-4-5'),
    'anthropic'
  );
  const openaiModel = stripProviderPrefix(
    String(env.OPENAI_ESCALATION_MODEL || 'gpt-4.1'),
    'openai'
  );
  const geminiEscalationModel = stripProviderPrefix(
    String(env.GEMINI_ESCALATION_MODEL || ''),
    'gemini'
  );
  return {
    geminiKey,
    anthropicKey,
    openaiKey,
    hasGemini: Boolean(geminiKey),
    hasAnthropic: Boolean(anthropicKey),
    hasOpenai: Boolean(openaiKey),
    anthropicModel,
    openaiModel,
    geminiEscalationModel,
    anthropicBaseUrl: validateExternalBaseUrl(String(env.ANTHROPIC_BASE_URL || ''), 'https://api.anthropic.com'),
    openaiBaseUrl: validateExternalBaseUrl(String(env.OPENAI_BASE_URL || ''), 'https://api.openai.com/v1'),
  };
}

interface GetTargetsOptions {
  env?: Record<string, unknown>;
  currentModel?: string;
  allowPaidGeminiEscalation?: boolean;
}

export function getAvailableEscalationTargets(
  envOrOpts: Record<string, unknown> | GetTargetsOptions = {}
): EscalationTarget[] {
  const isOptsObj =
    Boolean(envOrOpts) &&
    typeof envOrOpts === 'object' &&
    'env' in envOrOpts &&
    typeof (envOrOpts as GetTargetsOptions).env === 'object';
  const env: Record<string, unknown> = (isOptsObj ? (envOrOpts as GetTargetsOptions).env : (envOrOpts as Record<string, unknown>)) || {};
  const currentModel = isOptsObj ? String((envOrOpts as GetTargetsOptions).currentModel || '') : '';
  const allowPaidGemini = isOptsObj ? Boolean((envOrOpts as GetTargetsOptions).allowPaidGeminiEscalation) : false;

  const cfg = collectProviderApiKeys(env);
  const targets: EscalationTarget[] = [];
  if (cfg.hasAnthropic) {
    targets.push({
      provider: 'anthropic',
      model: cfg.anthropicModel,
      baseUrl: cfg.anthropicBaseUrl,
      tier: 'frontier',
      priority: 1,
    });
  }
  if (cfg.hasOpenai) {
    targets.push({
      provider: 'openai',
      model: cfg.openaiModel,
      baseUrl: cfg.openaiBaseUrl,
      tier: 'frontier',
      priority: 2,
    });
  }
  if (allowPaidGemini && cfg.hasGemini && cfg.geminiEscalationModel && cfg.geminiEscalationModel !== currentModel) {
    targets.push({
      provider: 'gemini',
      model: cfg.geminiEscalationModel,
      tier: 'frontier',
      priority: 3,
    });
  }
  return targets;
}

function lowercaseSchemaTypes(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(lowercaseSchemaTypes);
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === 'type') {
      if (typeof v === 'string') {
        out[k] = v.toLowerCase();
      } else if (Array.isArray(v)) {
        out[k] = v.map(item => (typeof item === 'string' ? item.toLowerCase() : item));
      } else {
        out[k] = v;
      }
    } else if ((k === 'properties' || k === '$defs' || k === 'definitions') && v && typeof v === 'object' && !Array.isArray(v)) {
      const mapOut: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        mapOut[pk] = lowercaseSchemaTypes(pv);
      }
      out[k] = mapOut;
    } else if (k === 'anyOf' || k === 'oneOf' || k === 'allOf' || k === 'prefixItems') {
      out[k] = Array.isArray(v) ? v.map(lowercaseSchemaTypes) : lowercaseSchemaTypes(v);
    } else if (
      (k === 'items' || k === 'additionalProperties' || k === 'not' || k === 'if' || k === 'then' || k === 'else') &&
      v &&
      typeof v === 'object'
    ) {
      out[k] = lowercaseSchemaTypes(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeAnthropicMessages(
  rawMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }>
): Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> {
  const mergeAdjacent = (
    msgs: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }>
  ) => {
    const out: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
    for (const msg of msgs) {
      const blocks = Array.isArray(msg.content) ? msg.content.filter(Boolean) : [];
      if (!blocks.length) continue;
      const last = out[out.length - 1];
      if (last && last.role === msg.role) {
        last.content.push(...blocks);
      } else {
        out.push({ role: msg.role, content: [...blocks] });
      }
    }
    return out;
  };

  let current = mergeAdjacent(rawMessages);
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    const nextList: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
    for (let i = 0; i < current.length; i += 1) {
      const msg = current[i];
      if (msg.role === 'assistant') {
        const nextMsg = current[i + 1];
        const nextResultIds = new Set(
          nextMsg?.role === 'user'
            ? nextMsg.content
                .filter(b => b.type === 'tool_result' && b.tool_use_id)
                .map(b => String(b.tool_use_id))
            : []
        );
        const filtered = msg.content.filter(b => {
          if (b.type === 'tool_use') {
            const keep = nextResultIds.has(String(b.id || ''));
            if (!keep) changed = true;
            return keep;
          }
          return true;
        });
        if (filtered.length > 0) {
          nextList.push({ role: 'assistant', content: filtered });
        } else {
          changed = true;
        }
      } else {
        const prevMsg = current[i - 1];
        const prevToolUseIds = new Set(
          prevMsg?.role === 'assistant'
            ? prevMsg.content
                .filter(b => b.type === 'tool_use' && b.id)
                .map(b => String(b.id))
            : []
        );
        const seenToolResultIds = new Set<string>();
        const transformed = msg.content.map(b => {
          if (b.type === 'tool_result') {
            const tid = String(b.tool_use_id || '');
            if (!tid || !prevToolUseIds.has(tid) || seenToolResultIds.has(tid)) {
              changed = true;
              const rawText = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? {});
              return { type: 'text', text: rawText || `[tool_result:${tid}]` };
            }
            seenToolResultIds.add(tid);
          }
          return b;
        });
        if (transformed.length > 0) {
          nextList.push({ role: 'user', content: transformed });
        }
      }
    }
    current = mergeAdjacent(nextList);
    if (!changed) break;
  }

  if (current.length > 0 && current[0].role !== 'user') {
    current.unshift({ role: 'user', content: [{ type: 'text', text: 'Continue task.' }] });
  }
  return current;
}

export function toAnthropicMessagesPayload(opts: {
  model: string;
  contents?: GeminiTurn[];
  systemInstruction?: string;
  toolDeclarations?: ToolDeclarationLike[];
  maxTokens?: number;
}) {
  const rawMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
  const callIdQueue: string[] = [];
  const usedResponseIds = new Set<string>();
  let seq = 0;

  const pushMsg = (role: 'user' | 'assistant', block: Record<string, unknown>) => {
    const last = rawMessages[rawMessages.length - 1];
    if (last && last.role === role) {
      last.content.push(block);
    } else {
      rawMessages.push({ role, content: [block] });
    }
  };

  for (const turn of Array.isArray(opts.contents) ? opts.contents : []) {
    const role: 'user' | 'assistant' = turn?.role === 'model' ? 'assistant' : 'user';
    for (const part of Array.isArray(turn?.parts) ? turn.parts : []) {
      if (typeof part?.text === 'string' && part.text.length > 0) {
        pushMsg(role, { type: 'text', text: part.text });
      }
      if (part?.inlineData && typeof part.inlineData === 'object') {
        const inline = part.inlineData as Record<string, unknown>;
        const data = typeof inline.data === 'string' ? inline.data : '';
        const mimeType = typeof inline.mimeType === 'string' && inline.mimeType ? inline.mimeType : 'image/png';
        if (data) {
          if (role === 'user' && mimeType.startsWith('image/')) {
            pushMsg('user', {
              type: 'image',
              source: {
                type: 'base64',
                media_type: mimeType,
                data,
              },
            });
          } else {
            pushMsg(role, { type: 'text', text: `[inline media: ${mimeType}]` });
          }
        }
      } else if (part?.functionCall?.name) {
        seq += 1;
        const id = String(part.functionCall.id || `toolu_${seq}`);
        callIdQueue.push(id);
        pushMsg('assistant', {
          type: 'tool_use',
          id,
          name: part.functionCall.name,
          input: part.functionCall.args || {},
        });
      } else if (part?.functionResponse?.name) {
        const explicitId = String(part.functionResponse.id || '').trim();
        let id = explicitId;
        if (explicitId) {
          const qIdx = callIdQueue.indexOf(explicitId);
          if (qIdx !== -1) callIdQueue.splice(qIdx, 1);
        } else {
          while (callIdQueue.length > 0) {
            const candidate = callIdQueue.shift()!;
            if (!usedResponseIds.has(candidate)) {
              id = candidate;
              break;
            }
          }
          while (!id || usedResponseIds.has(id)) {
            id = `toolu_resp_${++seq}`;
          }
        }
        usedResponseIds.add(id);
        const rawResp = part.functionResponse.response;
        pushMsg('user', {
          type: 'tool_result',
          tool_use_id: id,
          content: typeof rawResp === 'string' ? rawResp : JSON.stringify(rawResp ?? {}),
        });
      }
    }
  }

  const messages = sanitizeAnthropicMessages(rawMessages);

  const tools = (Array.isArray(opts.toolDeclarations) ? opts.toolDeclarations : [])
    .filter(d => Boolean(d && typeof d.name === 'string' && d.name.trim()))
    .map(d => ({
      name: String(d.name).trim(),
      description: String(d.description || ''),
      input_schema: (lowercaseSchemaTypes(d.parameters || { type: 'object', properties: {} }) as Record<string, unknown>),
    }));

  const rawMaxTok = Number(opts.maxTokens);
  const clampedMaxTokens =
    opts.maxTokens !== undefined && opts.maxTokens !== null && Number.isFinite(rawMaxTok)
      ? Math.max(1, Math.min(64_000, Math.round(rawMaxTok)))
      : 4096;

  return {
    model: opts.model,
    max_tokens: clampedMaxTokens,
    ...(opts.systemInstruction ? { system: opts.systemInstruction } : {}),
    messages,
    ...(tools.length ? { tools } : {}),
  };
}

export function fromAnthropicResponse(json: Record<string, unknown> = {}) {
  const blocks = Array.isArray(json.content) ? json.content : [];
  const texts: string[] = [];
  const functionCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  const parts: GeminiContentPart[] = [];

  for (const raw of blocks) {
    const b = raw as Record<string, unknown>;
    if (b?.type === 'text' && typeof b.text === 'string') {
      texts.push(b.text);
      parts.push({ text: b.text });
    } else if (b?.type === 'tool_use' && typeof b.name === 'string') {
      const id = String(b.id || `tu_${functionCalls.length + 1}`);
      const args = (b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? b.input : {}) as Record<string, unknown>;
      functionCalls.push({ id, name: b.name, args });
      parts.push({ functionCall: { id, name: b.name, args } });
    }
  }
  const usage = (json.usage && typeof json.usage === 'object' ? json.usage : {}) as Record<string, unknown>;
  const rawIn = Number(usage.input_tokens ?? 0);
  const rawOut = Number(usage.output_tokens ?? 0);
  const input = Number.isFinite(rawIn) && rawIn > 0 ? Math.round(rawIn) : 0;
  const output = Number.isFinite(rawOut) && rawOut > 0 ? Math.round(rawOut) : 0;
  const text = texts.join('');
  return {
    text,
    functionCalls,
    content: { role: 'model', parts: parts.length ? parts : [{ text }] },
    usageMetadata: {
      promptTokenCount: input,
      candidatesTokenCount: output,
      totalTokenCount: input + output,
    },
  };
}

export function toOpenAiChatPayload(opts: {
  model: string;
  contents?: GeminiTurn[];
  systemInstruction?: string;
  toolDeclarations?: ToolDeclarationLike[];
}) {
  const rawMessages: Array<Record<string, unknown>> = [];
  if (opts.systemInstruction) {
    rawMessages.push({ role: 'system', content: opts.systemInstruction });
  }
  const callIdQueue: string[] = [];
  const usedResponseIds = new Set<string>();
  let seq = 0;

  const buildContentValue = (
    textBuf: string[],
    imageBlocks: Array<Record<string, unknown>>
  ): string | Array<Record<string, unknown>> => {
    if (!imageBlocks.length) {
      return textBuf.join('\n');
    }
    const contentArr: Array<Record<string, unknown>> = [];
    if (textBuf.length) {
      contentArr.push({ type: 'text', text: textBuf.join('\n') });
    }
    contentArr.push(...imageBlocks);
    return contentArr;
  };

  for (const turn of Array.isArray(opts.contents) ? opts.contents : []) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const role = turn?.role === 'model' ? 'assistant' : 'user';
    const textBuf: string[] = [];
    const imageBlocks: Array<Record<string, unknown>> = [];
    const toolCalls: Array<Record<string, unknown>> = [];

    for (const part of parts) {
      if (typeof part?.text === 'string' && part.text.length > 0) {
        textBuf.push(part.text);
      }
      if (part?.inlineData && typeof part.inlineData === 'object') {
        const inline = part.inlineData as Record<string, unknown>;
        const data = typeof inline.data === 'string' ? inline.data : '';
        const mimeType = typeof inline.mimeType === 'string' && inline.mimeType ? inline.mimeType : 'image/png';
        if (data) {
          if (role === 'user' && mimeType.startsWith('image/')) {
            imageBlocks.push({
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${data}` },
            });
          } else {
            textBuf.push(`[inline media: ${mimeType}]`);
          }
        }
      } else if (part?.functionCall?.name) {
        seq += 1;
        const id = String(part.functionCall.id || `call_${seq}`);
        callIdQueue.push(id);
        toolCalls.push({
          id,
          type: 'function',
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args || {}),
          },
        });
      } else if (part?.functionResponse?.name) {
        if (textBuf.length || imageBlocks.length) {
          rawMessages.push({ role, content: buildContentValue(textBuf, imageBlocks) });
          textBuf.length = 0;
          imageBlocks.length = 0;
        }
        const explicitId = String(part.functionResponse.id || '').trim();
        let id = explicitId;
        if (explicitId) {
          const qIdx = callIdQueue.indexOf(explicitId);
          if (qIdx !== -1) callIdQueue.splice(qIdx, 1);
        } else {
          while (callIdQueue.length > 0) {
            const candidate = callIdQueue.shift()!;
            if (!usedResponseIds.has(candidate)) {
              id = candidate;
              break;
            }
          }
          while (!id || usedResponseIds.has(id)) {
            id = `call_resp_${++seq}`;
          }
        }
        usedResponseIds.add(id);
        const rawResp = part.functionResponse.response;
        rawMessages.push({
          role: 'tool',
          tool_call_id: id,
          content: typeof rawResp === 'string' ? rawResp : JSON.stringify(rawResp ?? {}),
        });
      }
    }
    if (toolCalls.length > 0) {
      rawMessages.push({
        role: 'assistant',
        ...(textBuf.length ? { content: textBuf.join('\n') } : { content: null }),
        tool_calls: toolCalls,
      });
    } else if (textBuf.length > 0 || imageBlocks.length > 0) {
      rawMessages.push({ role, content: buildContentValue(textBuf, imageBlocks) });
    }
  }

  // Strip dangling assistant tool_calls lacking contiguous following role:'tool' responses
  const messages: Array<Record<string, unknown>> = [];
  const validToolCallIds = new Set<string>();
  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i];
    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      const respondedIds = new Set<string>();
      for (let j = i + 1; j < rawMessages.length && rawMessages[j]?.role === 'tool'; j += 1) {
        const tid = String(rawMessages[j].tool_call_id || '');
        if (tid) respondedIds.add(tid);
      }
      const matchedCalls = (msg.tool_calls as Array<Record<string, unknown>>).filter(tc =>
        respondedIds.has(String(tc.id || ''))
      );
      if (matchedCalls.length > 0) {
        for (const tc of matchedCalls) validToolCallIds.add(String(tc.id || ''));
        messages.push({ ...msg, tool_calls: matchedCalls });
      } else if (typeof msg.content === 'string' && msg.content.length > 0) {
        messages.push({ role: 'assistant', content: msg.content });
      }
    } else if (msg.role === 'tool') {
      const tid = String(msg.tool_call_id || '');
      if (tid && validToolCallIds.has(tid)) {
        validToolCallIds.delete(tid);
        messages.push(msg);
      } else {
        messages.push({ role: 'user', content: String(msg.content || '') });
      }
    } else {
      messages.push(msg);
    }
  }

  const tools = (Array.isArray(opts.toolDeclarations) ? opts.toolDeclarations : [])
    .filter(d => Boolean(d && typeof d.name === 'string' && d.name.trim()))
    .map(d => ({
      type: 'function',
      function: {
        name: String(d.name).trim(),
        description: String(d.description || ''),
        parameters: (lowercaseSchemaTypes(d.parameters || { type: 'object', properties: {} }) as Record<string, unknown>),
      },
    }));

  return {
    model: opts.model,
    messages,
    ...(tools.length ? { tools } : {}),
  };
}

export function fromOpenAiResponse(json: Record<string, unknown> = {}) {
  const choices = Array.isArray(json.choices) ? json.choices : [];
  const first = (choices[0] && typeof choices[0] === 'object' ? choices[0] : {}) as Record<string, unknown>;
  const msg = (first.message && typeof first.message === 'object' ? first.message : {}) as Record<string, unknown>;
  const text = typeof msg.content === 'string' ? msg.content : '';
  const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const functionCalls: Array<{
    id: string;
    name: string;
    args: Record<string, unknown>;
    argsParseError?: boolean;
    rawArguments?: string;
  }> = [];
  const parts: GeminiContentPart[] = [];

  if (text) parts.push({ text });
  for (const rc of rawCalls) {
    const call = rc as Record<string, unknown>;
    const fn = (call.function && typeof call.function === 'object' ? call.function : {}) as Record<string, unknown>;
    const name = String(fn.name || '');
    if (!name) continue;
    let args: Record<string, unknown> = {};
    let argsParseError = false;
    let rawArguments: string | undefined;
    if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
      try {
        const parsed = JSON.parse(fn.arguments);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        } else {
          argsParseError = true;
          rawArguments = fn.arguments;
        }
      } catch (err) {
        argsParseError = true;
        rawArguments = fn.arguments;
        console.warn(`[provider-escalation] Failed to parse OpenAI tool_call arguments for ${name}:`, String((err as Error)?.message || err));
      }
    }
    const id = String(call.id || `call_${functionCalls.length + 1}`);
    const parsedCall = argsParseError
      ? { id, name, args, argsParseError: true as const, rawArguments }
      : { id, name, args };
    functionCalls.push(parsedCall);
    parts.push({ functionCall: parsedCall });
  }
  const usage = (json.usage && typeof json.usage === 'object' ? json.usage : {}) as Record<string, unknown>;
  const rawIn = Number(usage.prompt_tokens ?? 0);
  const rawOut = Number(usage.completion_tokens ?? 0);
  const input = Number.isFinite(rawIn) && rawIn > 0 ? Math.round(rawIn) : 0;
  const output = Number.isFinite(rawOut) && rawOut > 0 ? Math.round(rawOut) : 0;
  const sum = input + output;
  const parsedTotal = usage.total_tokens !== undefined && usage.total_tokens !== null ? Number(usage.total_tokens) : sum;
  const total = Number.isFinite(parsedTotal) && (parsedTotal > 0 || (parsedTotal === 0 && sum === 0)) ? Math.round(parsedTotal) : sum;
  return {
    text,
    functionCalls,
    content: { role: 'model', parts: parts.length ? parts : [{ text }] },
    usageMetadata: {
      promptTokenCount: input,
      candidatesTokenCount: output,
      totalTokenCount: total,
    },
  };
}

export async function invokeExternalProvider(opts: {
  provider: 'anthropic' | 'openai';
  model: string;
  apiKey: string;
  baseUrl?: string;
  contents?: GeminiTurn[];
  systemInstruction?: string;
  toolDeclarations?: ToolDeclarationLike[];
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}) {
  const fetcher = opts.fetchFn || globalThis.fetch;
  if (!opts.apiKey) {
    throw new Error(`${opts.provider} API key is not configured for escalation.`);
  }
  const defaultBase = opts.provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1';
  const base = validateExternalBaseUrl(opts.baseUrl || '', defaultBase);
  const isAnthropic = opts.provider === 'anthropic';
  const cleanBase = isAnthropic
    ? base.replace(/\/v1\/messages\/?$/i, '').replace(/\/v1\/?$/i, '')
    : base.replace(/\/v1\/chat\/completions\/?$/i, '').replace(/\/v1\/?$/i, '');
  const url = isAnthropic
    ? `${cleanBase}/v1/messages`
    : `${cleanBase}/v1/chat/completions`;
  const headers: Record<string, string> = isAnthropic
    ? {
        'Content-Type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': '2023-06-01',
      }
    : {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      };
  const body = isAnthropic
    ? toAnthropicMessagesPayload({
        model: opts.model,
        contents: opts.contents,
        systemInstruction: opts.systemInstruction,
        toolDeclarations: opts.toolDeclarations,
      })
    : toOpenAiChatPayload({
        model: opts.model,
        contents: opts.contents,
        systemInstruction: opts.systemInstruction,
        toolDeclarations: opts.toolDeclarations,
      });

  const resp = await fetcher(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch((err: unknown) => {
      logSwallowed('provider-escalation:readErrorBody', err);
      return '';
    });
    const err = new Error(`${opts.provider} escalation failed (${resp.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  const json = (await resp.json()) as Record<string, unknown>;
  return isAnthropic ? fromAnthropicResponse(json) : fromOpenAiResponse(json);
}

export function accumulateUsageMetadata(
  acc: EscalationUsageAcc,
  usage: Record<string, unknown> | null = null
): EscalationUsageAcc {
  if (!acc || !usage || typeof usage !== 'object') return acc;
  const rawInput = Number(usage.promptTokenCount ?? usage.inputTokens ?? usage.input_tokens ?? 0);
  const rawOutput = Number(usage.candidatesTokenCount ?? usage.outputTokens ?? usage.output_tokens ?? 0);
  const input = Number.isFinite(rawInput) && rawInput > 0 ? rawInput : 0;
  const output = Number.isFinite(rawOutput) && rawOutput > 0 ? rawOutput : 0;
  const rawTotal = usage.totalTokenCount ?? usage.totalTokens ?? usage.total_tokens;
  const sum = input + output;
  const parsedTotal = rawTotal !== undefined && rawTotal !== null ? Number(rawTotal) : sum;
  const total = Number.isFinite(parsedTotal) && (parsedTotal > 0 || (parsedTotal === 0 && sum === 0)) ? parsedTotal : sum;
  acc.inputTokens += input;
  acc.outputTokens += output;
  acc.totalTokens += total;
  return acc;
}

export function buildTaskSignature(input: {
  taskQuery?: string;
  signals?: Partial<PartialTrajectorySignals>;
  domainPackId?: string;
} = {}) {
  const pack = String(input.domainPackId || 'coding').trim().toLowerCase();
  const s = input.signals || {};
  const flags: string[] = [];
  if (s.repeatedEditFailures) flags.push('edit_fail');
  if (s.failingTests) flags.push('test_fail');
  if (s.growingStackTrace) flags.push('stack_grow');
  if ((s.filesTouchedCount || 0) > 3) flags.push('multi_file');
  const bucket = `${pack}|${flags.length ? flags.join('+') : 'general'}`;
  const qNorm = String(input.taskQuery || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  const signature = `${bucket}|${qNorm || 'task'}`;
  return { signature, bucket, flags };
}

export function extractPartialTrajectorySignals(input: {
  activeContents?: GeminiTurn[];
  traceSteps?: Array<{ status?: string }>;
  round?: number;
} = {}): PartialTrajectorySignals {
  const round = Number(input.round || 0);
  const contents = Array.isArray(input.activeContents) ? input.activeContents : [];
  const steps = Array.isArray(input.traceSteps) ? input.traceSteps : [];
  const recentErrors = steps.slice(-4).filter(s => s?.status === 'error' || s?.status === 'blocked').length;

  let editFailureCount = 0;
  let failingTests = false;
  const stackSizes: number[] = [];
  const touched = new Set<string>();
  const readSet = new Set<string>();
  const isMutatingFileTool = (name: string): boolean =>
    /^(?:code_edit_file|code_write_file|code_apply_patch|code_delete_file|code_rename_file|vm_write_file|ws_drive_update_file|ws_drive_create_file)$/i.test(name) ||
    /(?:_edit_|_write_|_patch_|_delete_|_rename_)/i.test(name);

  for (const turn of contents) {
    for (const part of Array.isArray(turn?.parts) ? turn.parts : []) {
      const fc = part?.functionCall;
      if (fc?.name) {
        const args = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
        if (typeof args.path === 'string' && args.path.trim()) {
          const p = args.path.trim();
          if (isMutatingFileTool(fc.name)) {
            touched.add(p);
          } else {
            readSet.add(p);
          }
        }
        if (fc.name === 'code_apply_patch' && typeof args.patch === 'string') {
          for (const m of args.patch.matchAll(/\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+([^\r\n]+)/g)) {
            const p = m[1].trim();
            if (p) touched.add(p);
          }
        }
      }
      const fr = part?.functionResponse;
      if (fr?.name && fr.response && typeof fr.response === 'object') {
        const raw = fr.response as Record<string, unknown>;
        const payload = (raw.result && typeof raw.result === 'object' ? raw.result : raw) as Record<string, unknown>;
        if ((fr.name === 'code_edit_file' || fr.name === 'code_apply_patch') && payload.ok === false) {
          editFailureCount += 1;
        }
        if (fr.name === 'code_exec') {
          if (typeof payload.exitCode === 'number' && payload.exitCode !== 0) {
            failingTests = true;
          }
          const errOut = `${String(payload.stderr || '')}\n${String(payload.stdout || '')}`;
          const frames = (errOut.match(/^\s+at\s+/gm) || []).length;
          if (frames > 0) stackSizes.push(frames);
        }
      }
    }
  }

  let growingStackTrace = false;
  if (stackSizes.length >= 2) {
    growingStackTrace = stackSizes[stackSizes.length - 1] > stackSizes[0];
  }

  const filesTouched = Array.from(touched);
  const filesRead = Array.from(readSet);
  return {
    round,
    recentErrors,
    repeatedEditFailures: editFailureCount >= 2,
    editFailureCount,
    failingTests,
    growingStackTrace,
    filesTouchedCount: filesTouched.length,
    filesTouched,
    filesReadCount: filesRead.length,
    filesRead,
  };
}

export function createAcRouterFeedbackLog(maxEntries = 400, initialEntries: AcRouterFeedbackEntry[] = []) {
  const rawCap = Number(maxEntries);
  const cap = Number.isFinite(rawCap) ? Math.max(20, Math.round(rawCap)) : 400;
  const entries: AcRouterFeedbackEntry[] = Array.isArray(initialEntries) ? initialEntries.slice(-cap) : [];

  return {
    record(entry: AcRouterFeedbackEntry) {
      const inTok = Number(entry?.inputTokens);
      const outTok = Number(entry?.outputTokens);
      const safeIn = Number.isFinite(inTok) && inTok > 0 ? inTok : 0;
      const safeOut = Number.isFinite(outTok) && outTok > 0 ? outTok : 0;
      const rawTotal = entry?.totalTokens !== undefined && entry?.totalTokens !== null ? Number(entry.totalTokens) : safeIn + safeOut;
      const totalTokens = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : safeIn + safeOut;
      const rec: AcRouterFeedbackEntry = {
        ...entry,
        totalTokens,
        at: entry?.at || new Date().toISOString(),
      };
      entries.push(rec);
      if (entries.length > cap) entries.splice(0, entries.length - cap);
      return rec;
    },
    list(): AcRouterFeedbackEntry[] {
      return entries.slice();
    },
    getEntries(): AcRouterFeedbackEntry[] {
      return entries.slice();
    },
    rankTargets(opts: { signature?: string; bucket?: string; candidates?: EscalationTarget[] } = {}): EscalationTarget[] {
      const candidates = Array.isArray(opts.candidates) ? opts.candidates : [];
      const sig = String(opts.signature || '');
      const bucket = String(opts.bucket || '');
      const scored = candidates.map((cand, idx) => {
        const keyMatches = entries.filter(e => e.provider === cand.provider && e.model === cand.model);
        const scoped = keyMatches.filter(e => (sig && e.signature === sig) || (bucket && e.bucket === bucket));
        const pool = scoped.length > 0 ? scoped : keyMatches;
        const attempts = pool.length;
        const wins = pool.filter(e => e.pass).length;
        // Laplace / Beta(1, 1) smoothing: 99/100 beats 1/1 and 0/0 prior (0.5) beats 0/1 (0.333).
        const passRate = (wins + 1) / (attempts + 2);
        return { cand, attempts, passRate, idx };
      });
      scored.sort((a, b) => {
        if (b.passRate !== a.passRate) return b.passRate - a.passRate;
        const pa = a.cand.priority ?? 99;
        const pb = b.cand.priority ?? 99;
        if (pa !== pb) return pa - pb;
        return a.idx - b.idx;
      });
      return scored.map(s => ({ ...s.cand, passRate: s.passRate, attempts: s.attempts }));
    },
    getStats() {
      const total = entries.length;
      const passed = entries.filter(e => e?.pass).length;
      return { total, passed, passRate: total > 0 ? passed / total : 0 };
    },
  };
}

export function evaluatePartialTrajectoryEscalation(input: {
  round?: number;
  minExplorationTurns?: number;
  currentModel?: string;
  alreadyEscalated?: boolean;
  traceSteps?: Array<{ status?: string }>;
  activeContents?: GeminiTurn[];
  taskQuery?: string;
  domainPackId?: string;
  availableTargets?: EscalationTarget[];
  excludedTargetKeys?: Set<string>;
} = {}) {
  const round = Number(input.round || 0);
  const minExplore = Number(input.minExplorationTurns ?? 2);
  const signals = extractPartialTrajectorySignals({
    activeContents: input.activeContents,
    traceSteps: input.traceSteps,
    round,
  });
  const sigInfo = buildTaskSignature({
    taskQuery: input.taskQuery,
    signals,
    domainPackId: input.domainPackId,
  });

  if (round < minExplore && !input.alreadyEscalated) {
    return {
      phase: 'explore',
      shouldEscalate: false,
      target: null,
      reasons: [] as string[],
      signals,
      taskSignature: sigInfo.signature,
      taskBucket: sigInfo.bucket,
    };
  }
  if (input.alreadyEscalated) {
    return {
      phase: 'escalated',
      shouldEscalate: false,
      target: null,
      reasons: [] as string[],
      signals,
      taskSignature: sigInfo.signature,
      taskBucket: sigInfo.bucket,
    };
  }

  const reasons: string[] = [];
  if (signals.repeatedEditFailures) reasons.push(`repeated_edit_failures:${signals.editFailureCount}`);
  if (signals.growingStackTrace) reasons.push('growing_stack_trace');
  if (signals.filesTouchedCount > 3) reasons.push(`files_touched:${signals.filesTouchedCount}>3`);
  if (signals.recentErrors >= 2) reasons.push('repeated_tool_errors');
  if (round >= 6 && (input.traceSteps?.length || 0) >= 6) reasons.push('long_horizon_stall');

  const excluded = input.excludedTargetKeys || new Set<string>();
  const targets = (Array.isArray(input.availableTargets) ? input.availableTargets : []).filter(
    t => !excluded.has(`${t.provider}:${t.model}`)
  );

  if (reasons.length > 0 && targets.length > 0) {
    return {
      phase: 'escalate',
      shouldEscalate: true,
      target: targets[0],
      rankedTargets: targets,
      reasons,
      signals,
      taskSignature: sigInfo.signature,
      taskBucket: sigInfo.bucket,
    };
  }
  return {
    phase: 'continue',
    shouldEscalate: false,
    target: null,
    reasons: [] as string[],
    signals,
    taskSignature: sigInfo.signature,
    taskBucket: sigInfo.bucket,
  };
}
