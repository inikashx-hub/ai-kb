#!/usr/bin/env node
/**
 * Out-of-process Credential Broker Daemon over Unix Domain Socket (0600).
 *
 * Isolates sensitive secret material (Gemini API keys, Google Workspace OAuth tokens,
 * MCP connector auth headers/tokens, encrypted Vault payloads, and 1Password SDK/Connect tokens)
 * away from the main agent Express loop, toolCtx, checkpoints, and sandboxes.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import WebSocket from 'ws';
import { GoogleGenAI } from '@google/genai';
import { collectGeminiApiKeys, isVertexExpressKey } from '../web/lib/gemini-cascade-core.mjs';
import {
  buildMcpRequestHeaders,
  MCP_PROTOCOL_LEGACY,
} from '../web/lib/mcp-protocol-core.mjs';
import {
  parseStreamableHttpMcpBody,
  validateMcpEndpointUrl,
} from '../web/lib/mcp-core.mjs';
import {
  executeMorningBriefSync,
  executeWorkspaceProxyAction,
  executeWorkspaceTool,
} from '../web/lib/workspace-core.mjs';
import {
  buildCredentialFillToolResult,
  extractOriginSafe,
  generateTotpCode,
  isOriginAllowedForCredential,
} from '../web/lib/credential-vault-core.mjs';
import { normalizeScopedPaymentIntent } from '../web/lib/financial-policy-core.mjs';
import { decryptSecretPayloadAsync, scrubSecretsFromText } from '../web/lib/security-core.mjs';
import {
  buildIfcDeclassificationRecord,
  buildIfcEndorsementRecord,
  computeIfcAttestationHmacAsync,
  normalizeIfcDeclassificationRecord,
  normalizeIfcEndorsementRecord,
  redactTextForSafeDeclassification,
  verifyIfcAttestationHmacAsync,
} from '../web/lib/fides-ifc-core.mjs';
import { resolveOnePasswordCredential } from '../server-onepassword.mjs';
import { logSwallowed } from '../lib/error-log.mjs';

const args = process.argv.slice(2);
let socketPath = '';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--socket' && args[i + 1]) {
    socketPath = String(args[i + 1]).trim();
    i += 1;
  }
}

function makeOpaqueHandle(prefix = 'cap') {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function timingSafeMatch(expected = '', actual = '') {
  const a = Buffer.from(String(expected || ''), 'utf8');
  const b = Buffer.from(String(actual || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readInitHandshakeFromStdin() {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for credential broker bootstrap handshake.'));
    }, 8000);
    const onData = chunk => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        clearTimeout(timer);
        process.stdin.off('data', onData);
        const line = buf.slice(0, nl).trim();
        try {
          resolve(JSON.parse(line));
        } catch (err) {
          reject(err);
        }
      }
    };
    process.stdin.on('data', onData);
    process.stdin.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function main() {
  const bootstrap = await readInitHandshakeFromStdin();
  const sharedSecret = String(bootstrap?.sharedSecret || '');
  const resolvedSocketPath = path.resolve(String(bootstrap?.socketPath || socketPath || ''));
  if (!sharedSecret || sharedSecret.length < 24 || !resolvedSocketPath) {
    throw new Error('Credential broker requires valid sharedSecret and socketPath.');
  }

  const sockDir = path.dirname(resolvedSocketPath);
  fs.mkdirSync(sockDir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(sockDir, 0o700); } catch (_err) { logSwallowed('credential-broker:L107', _err); }
  try {
    if (fs.existsSync(resolvedSocketPath)) fs.unlinkSync(resolvedSocketPath);
  } catch (_err) { logSwallowed('credential-broker:L110', _err); }

  const knownSecrets = new Set();
  const geminiKeys = collectGeminiApiKeys(process.env);
  for (const k of geminiKeys) knownSecrets.add(k);

  const geminiClients = new Map();
  const workspaceHandles = new Map(); // handle -> { packId, slot, token, expiresAtMs }
  const workspaceSlotToHandle = new Map(); // `${packId}:${slot}` -> handle
  const mcpHandles = new Map(); // handle -> { serverId, endpoint, authToken, headers }
  const mcpServerToHandle = new Map(); // serverId -> handle
  const codingHandles = new Map(); // cap_code_... -> { workspaceId, slotId, provider, apiBaseUrl, token, updatedAtMs }
  const codingSlotToHandle = new Map(); // `${workspaceId}:${slotId}` -> handle
  const usedCdpTickets = new Set(); // single-use CDP injection ticket IDs
  const paymentIntentTokens = new Map(); // cap_pay_... -> { intent, issuedAtMs, expiresAtMs, status, last4 }
  const ifcAttestationKey = crypto.randomBytes(32).toString('hex');
  const ifcEndorsements = new Map();
  const ifcDeclassifications = new Map();

  const registerSecret = val => {
    const s = String(val || '').trim();
    if (s.length >= 6) knownSecrets.add(s);
  };

  async function resolveEntrySecretsInsideBroker(params = {}) {
    const entry = params?.entry && typeof params.entry === 'object' ? params.entry : null;
    const targetUrl = String(params?.targetUrl || '').trim();
    if (!entry) throw new Error('Credential entry is required.');
    if (targetUrl) {
      const parsedOrigin = extractOriginSafe(targetUrl);
      if (!parsedOrigin || !isOriginAllowedForCredential(targetUrl, entry.allowedOrigins || [])) {
        throw new Error(`Origin "${parsedOrigin || targetUrl}" is not permitted for credential "${entry.label || entry.id}".`);
      }
    }
    let username = '';
    let password = '';
    let totp = '';

    if (entry.provider === 'onepassword') {
      const opRes = await resolveOnePasswordCredential({ entry, env: process.env });
      if (opRes?.error && opRes?.ok === false) {
        throw new Error(scrub(opRes.error));
      }
      username = String(opRes?.username || '');
      password = String(opRes?.password || '');
      totp = String(opRes?.totpCode || opRes?.totp || '');
    } else {
      let unlocked = entry;
      if (typeof params?.sealedSecret === 'string' && params?.sealMaterial) {
        const dec = await decryptSecretPayloadAsync(params.sealedSecret, params.sealMaterial);
        if (dec && typeof dec === 'object') unlocked = { ...entry, ...dec };
      }
      username = String(unlocked.username || '');
      password = String(unlocked.password || '');
      const wantTotp = Array.isArray(params?.fieldTypes) && params.fieldTypes.some(f => String(f).toLowerCase() === 'totp');
      if (unlocked.totpSecret && (wantTotp || !password)) {
        const gen = await generateTotpCode(unlocked.totpSecret);
        totp = String(gen?.code || '');
      }
    }
    if (username) registerSecret(username);
    if (password) registerSecret(password);
    if (totp) registerSecret(totp);
    return { entry, username, password, totp };
  }

  function isAllowedLoopbackCdpWsUrl(rawWsUrl = '') {
    try {
      const u = new URL(String(rawWsUrl || '').trim());
      if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return false;
      const h = u.hostname.toLowerCase();
      return h === '127.0.0.1' || h === 'localhost' || h === '::1';
    } catch (_err) { logSwallowed('credential-broker:L182', _err); return false; }
  }

  async function openBrokerCdpConnection(wsUrl, timeoutMs = 8000) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Broker CDP WebSocket open timeout')), timeoutMs);
      ws.once('open', () => { clearTimeout(t); resolve(); });
      ws.once('error', err => { clearTimeout(t); reject(err); });
    });
    let seq = 0;
    const pending = new Map();
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message || 'Broker CDP error'));
        else p.resolve(msg.result);
      }
    });
    ws.once('close', () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('Broker CDP connection closed'));
      }
      pending.clear();
    });
    const send = (method, params = {}, sessionId = undefined) =>
      new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) return reject(new Error(`CDP socket closed for ${method}`));
        seq += 1;
        const id = seq;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Broker CDP timeout calling ${method}`));
        }, 12_000);
        pending.set(id, { resolve, reject, timer });
        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        ws.send(JSON.stringify(payload));
      });
    const close = () => {
      try { ws.close(); } catch (_err) { logSwallowed('credential-broker:L229', _err); }
    };
    return { send, close };
  }

  if (process.env.OP_SERVICE_ACCOUNT_TOKEN) registerSecret(process.env.OP_SERVICE_ACCOUNT_TOKEN);
  if (process.env.OP_CONNECT_TOKEN) registerSecret(process.env.OP_CONNECT_TOKEN);

  const scrub = text => scrubSecretsFromText(text, Array.from(knownSecrets));

  const scrubDeep = (val, depth = 0) => {
    if (depth > 8 || val === null || val === undefined) return val;
    if (typeof val === 'string') return scrub(val);
    if (Array.isArray(val)) return val.map(v => scrubDeep(v, depth + 1));
    if (typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = scrubDeep(v, depth + 1);
      }
      return out;
    }
    return val;
  };

  const getAiClientForSlot = (slotIndex = 0, apiVersion = '', useVertex = false) => {
    const idx = Number(slotIndex);
    const apiKey = geminiKeys[idx];
    if (!apiKey) return null;
    const cacheKey = `${idx}:${apiVersion || ''}:${useVertex ? 'v' : 'g'}`;
    if (!geminiClients.has(cacheKey)) {
      const opts = {
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      };
      if (useVertex && isVertexExpressKey(apiKey) && apiVersion !== 'v1beta') {
        opts.vertexai = true;
      }
      if (apiVersion) opts.apiVersion = apiVersion;
      geminiClients.set(cacheKey, new GoogleGenAI(opts));
    }
    return geminiClients.get(cacheKey);
  };

  const resolveTokensFromHandles = (handlesMap = {}, explicitPackId = '') => {
    const out = {};
    if (!handlesMap || typeof handlesMap !== 'object') return out;
    for (const [slot, val] of Object.entries(handlesMap)) {
      const sVal = String(val || '').trim();
      if (!sVal) continue;
      if (sVal.startsWith('cap_ws_')) {
        const rec = workspaceHandles.get(sVal);
        if (rec && rec.token && (!explicitPackId || !rec.packId || rec.packId === explicitPackId)) {
          out[slot] = rec.token;
        }
      } else {
        // Never allow raw plaintext tokens to overwrite known enclave handles blindly; accept only if brokered or legacy
        registerSecret(sVal);
        out[slot] = sVal;
      }
    }
    return out;
  };

  const handleRpc = async (method, params = {}, writeStreamChunk = null) => {
    switch (method) {
      case 'ping': {
        return {
          ok: true,
          pid: process.pid,
          socketPath: resolvedSocketPath,
          geminiKeyCount: geminiKeys.length,
          workspaceHandleCount: workspaceHandles.size,
          mcpHandleCount: mcpHandles.size,
        };
      }

      case 'gemini.syncKeys': {
        const list = Array.isArray(params?.keys) ? params.keys : [];
        geminiKeys.length = 0;
        geminiClients.clear();
        for (const raw of list) {
          const clean = String(raw || '').trim();
          if (clean) {
            geminiKeys.push(clean);
            registerSecret(clean);
          }
        }
        return {
          ok: true,
          count: geminiKeys.length,
          slots: geminiKeys.map((k, idx) => ({
            idx,
            handle: `cap_gem_${idx}`,
            isVertexExpress: isVertexExpressKey(k),
          })),
        };
      }

      case 'gemini.getSlots': {
        return {
          ok: true,
          count: geminiKeys.length,
          slots: geminiKeys.map((k, idx) => ({
            idx,
            handle: `cap_gem_${idx}`,
            isVertexExpress: isVertexExpressKey(k),
          })),
        };
      }

      case 'gemini.generateContent': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        const resp = await client.models.generateContent({
          model: params.model,
          contents: params.contents,
          config: params.config,
        });
        return scrubDeep({
          text: resp?.text || '',
          candidates: resp?.candidates || [],
          usageMetadata: resp?.usageMetadata || null,
          modelVersion: resp?.modelVersion || '',
          functionCalls: resp?.functionCalls || [],
        });
      }

      case 'gemini.generateContentStream': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        const stream = await client.models.generateContentStream({
          model: params.model,
          contents: params.contents,
          config: params.config,
        });
        for await (const chunk of stream) {
          if (typeof writeStreamChunk === 'function') {
            writeStreamChunk(
              scrubDeep({
                text: chunk?.text || '',
                candidates: chunk?.candidates || [],
                usageMetadata: chunk?.usageMetadata || null,
                functionCalls: chunk?.functionCalls || [],
              })
            );
          }
        }
        return { streamed: true };
      }

      case 'gemini.embedContent': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        const resp = await client.models.embedContent({
          model: params.model,
          contents: params.contents,
          config: params.config,
        });
        return {
          embeddings: resp?.embeddings || [],
          embedding: resp?.embedding || null,
        };
      }

      case 'gemini.decisionsCreate': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion || 'v1beta', Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        const resp = await client.decisions.create(params.payload);
        return scrubDeep(resp);
      }

      case 'gemini.interactionsCreate': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        if (typeof client?.interactions?.create !== 'function') {
          throw new Error('Interactions API unavailable on Gemini SDK client in credential broker.');
        }
        const rawReq = params.req && typeof params.req === 'object' ? params.req : {};
        const allowedKeys = [
          'model',
          'input',
          'tools',
          'store',
          'system_instruction',
          'generation_config',
          'response_format',
          'previous_interaction_id',
          'background',
        ];
        const safeReq = {};
        for (const k of allowedKeys) {
          if (rawReq[k] !== undefined) safeReq[k] = rawReq[k];
        }
        const resp = await client.interactions.create(safeReq);
        return scrubDeep(resp);
      }

      case 'gemini.interactionsGet': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        if (typeof client?.interactions?.get !== 'function') {
          throw new Error('Interactions API get unavailable on Gemini SDK client in credential broker.');
        }
        const id = String(params.id || '').trim();
        if (!id || id.length > 256) throw new Error('Invalid interaction id in credential broker.');
        const resp = await client.interactions.get(id);
        return scrubDeep(resp);
      }

      case 'gemini.interactionsCancel': {
        const client = getAiClientForSlot(params.slotIndex, params.apiVersion, Boolean(params.useVertex));
        if (!client) throw new Error('Invalid Gemini key slot index in credential broker.');
        if (typeof client?.interactions?.cancel !== 'function') {
          throw new Error('Interactions API cancel unavailable on Gemini SDK client in credential broker.');
        }
        const id = String(params.id || '').trim();
        if (!id || id.length > 256) throw new Error('Invalid interaction id in credential broker.');
        const resp = await client.interactions.cancel(id);
        return scrubDeep(resp);
      }

      case 'workspace.syncTokens': {
        const packId = String(params?.packId || 'default').trim() || 'default';
        const tokensMap = params?.tokensMap && typeof params.tokensMap === 'object' ? params.tokensMap : {};
        const handles = {};
        for (const [slot, rawToken] of Object.entries(tokensMap)) {
          const tok = String(rawToken || '').trim();
          if (!tok) continue;
          if (tok.startsWith('cap_ws_') && workspaceHandles.has(tok)) {
            handles[slot] = tok;
            continue;
          }
          registerSecret(tok);
          const mapKey = `${packId}:${slot}`;
          const handle = workspaceSlotToHandle.get(mapKey) || makeOpaqueHandle('cap_ws');
          workspaceSlotToHandle.set(mapKey, handle);
          workspaceHandles.set(handle, {
            packId,
            slot,
            token: tok,
            updatedAtMs: Date.now(),
          });
          handles[slot] = handle;
        }
        return { ok: true, handles };
      }

      case 'workspace.executeProxyAction': {
        const resolvedTokens = resolveTokensFromHandles(params?.tokenHandles, params?.packId || '');
        const res = await executeWorkspaceProxyAction({
          action: params.action || '',
          slot: params.slot || '',
          subject: params.subject || '',
          topicScope: params.topicScope || '',
          args: params.args || {},
          tokensMap: resolvedTokens,
          slotDefs: params.slotDefs || null,
          pack: params.pack || null,
          confirmed: params.confirmed === true,
        });
        return scrubDeep(res);
      }

      case 'workspace.executeTool': {
        const resolvedTokens = resolveTokensFromHandles(params?.tokenHandles, params?.packId || '');
        const res = await executeWorkspaceTool({
          toolName: params.toolName || '',
          args: params.args || {},
          tokensMap: resolvedTokens,
          topicScope: params.topicScope || '',
          citedSources: params.citedSources || [],
          slotDefs: params.slotDefs || null,
          pack: params.pack || null,
          confirmed: params.confirmed === true,
        });
        return scrubDeep(res);
      }

      case 'workspace.morningBrief': {
        const resolvedTokens = resolveTokensFromHandles(params?.tokenHandles, params?.packId || '');
        const brief = await executeMorningBriefSync({
          tokensMap: resolvedTokens,
          focusSlot: String(params.focusSlot || 'all'),
          weakTopics: params.weakTopics || [],
          recentMistakes: params.recentMistakes || [],
          connectedSlotProfiles: params.connectedSlotProfiles || {},
          slotDefs: params.slotDefs || null,
          pack: params.pack || null,
        });
        return scrubDeep(brief);
      }

      case 'mcp.syncConnector': {
        const serverId = String(params?.serverId || '').trim();
        if (!serverId) throw new Error('serverId is required for mcp.syncConnector');
        const authToken = String(params?.authToken || '').trim();
        const customHeaders = params?.headers && typeof params.headers === 'object' ? { ...params.headers } : {};
        if (authToken) registerSecret(authToken);
        for (const hv of Object.values(customHeaders)) {
          registerSecret(hv);
        }
        const handle = mcpServerToHandle.get(serverId) || makeOpaqueHandle('cap_mcp');
        mcpServerToHandle.set(serverId, handle);
        mcpHandles.set(handle, {
          serverId,
          endpoint: String(params?.endpoint || ''),
          authToken,
          headers: customHeaders,
          updatedAtMs: Date.now(),
        });
        return { ok: true, handle };
      }

      case 'mcp.httpRpc': {
        const handle = String(params?.handle || '').trim();
        const stored = handle ? mcpHandles.get(handle) : null;
        const endpoint = String(params?.endpoint || stored?.endpoint || '').trim();
        const urlCheck = validateMcpEndpointUrl(endpoint, { allowLocalhost: params?.allowLocalhost !== false });
        if (!urlCheck.ok) {
          throw new Error(urlCheck.error);
        }
        const headers = buildMcpRequestHeaders({
          protocolVersion: params?.protocolVersion || MCP_PROTOCOL_LEGACY,
          sessionId: params?.sessionId || '',
          customHeaders: stored?.headers || {},
          authToken: stored?.authToken || '',
        });
        const timeoutMs = Math.max(1000, Math.min(30_000, Number(params?.timeoutMs) || 12_000));
        const resp = await fetch(urlCheck.url, {
          method: 'POST',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify(params?.payload || {}),
        });
        const nextSessionId = resp.headers.get('Mcp-Session-Id') || resp.headers.get('mcp-session-id') || params?.sessionId || '';
        const ct = resp.headers.get('content-type') || '';
        const rawText = await resp.text().catch(() => '');
        if (!resp.ok) {
          const err = new Error(scrub(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 240) || resp.statusText}`));
          err.httpStatus = resp.status;
          throw err;
        }
        if (params?.payload?.id === undefined || params?.payload?.id === null) {
          return { ok: true, result: null, sessionId: nextSessionId };
        }
        const parsed = parseStreamableHttpMcpBody(ct, rawText, params.payload.id);
        if (!parsed.ok) {
          throw new Error(scrub(parsed.error || 'Invalid MCP response'));
        }
        return { ok: true, result: scrubDeep(parsed.result), sessionId: nextSessionId };
      }

      case 'coding.syncConnectorToken': {
        const workspaceId = String(params?.workspaceId || 'default').trim().slice(0, 64) || 'default';
        const slotId = String(params?.slotId || 'github').trim().toLowerCase().slice(0, 40) || 'github';
        const token = String(params?.token || '').trim();
        const provider = String(params?.provider || slotId).trim().toLowerCase().slice(0, 32);
        const apiBaseUrl = String(params?.apiBaseUrl || '').trim().slice(0, 240);
        const mapKey = `${workspaceId}:${slotId}`;
        if (!token) {
          const prevHandle = codingSlotToHandle.get(mapKey);
          if (prevHandle) codingHandles.delete(prevHandle);
          codingSlotToHandle.delete(mapKey);
          return { ok: true, handle: '', cleared: true };
        }
        registerSecret(token);
        const handle = codingSlotToHandle.get(mapKey) || makeOpaqueHandle('cap_code');
        codingSlotToHandle.set(mapKey, handle);
        codingHandles.set(handle, {
          workspaceId,
          slotId,
          provider,
          apiBaseUrl,
          token,
          updatedAtMs: Date.now(),
        });
        return { ok: true, handle, provider, slotId };
      }

      case 'coding.githubCreatePr': {
        const handle = String(params?.handle || '').trim();
        const stored = handle ? codingHandles.get(handle) : null;
        if (!stored?.token) {
          throw new Error('Valid brokered GitHub connector handle is required.');
        }
        const owner = String(params?.owner || '').trim();
        const repo = String(params?.repo || '').trim();
        if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
          throw new Error('Invalid GitHub owner/repo slug.');
        }
        const timeoutMs = Math.max(2000, Math.min(30_000, Number(params?.timeoutMs) || 15_000));
        const resp = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Authorization: `Bearer ${stored.token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'ai-kb-coding-agent',
          },
          body: JSON.stringify({
            title: String(params?.title || '').slice(0, 140),
            body: String(params?.body || ''),
            head: String(params?.head || ''),
            base: String(params?.base || 'main'),
            ...(params?.draft ? { draft: true } : {}),
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          return {
            ok: false,
            status: resp.status,
            error: scrub(String(data?.message || `GitHub PR creation failed (${resp.status})`)),
          };
        }
        return {
          ok: true,
          status: resp.status,
          prNumber: Number(data?.number || 0),
          url: String(data?.html_url || data?.url || ''),
          draft: Boolean(params?.draft || data?.draft),
        };
      }

      case 'coding.connectorRequest': {
        const handle = String(params?.handle || '').trim();
        const stored = handle ? codingHandles.get(handle) : null;
        if (!stored?.token) {
          throw new Error('Valid brokered coding connector handle is required.');
        }
        const targetUrl = String(params?.url || '').trim();
        let parsed;
        try {
          parsed = new URL(targetUrl);
        } catch {
          throw new Error('Invalid connector target URL.');
        }
        if (parsed.protocol !== 'https:') {
          throw new Error('Brokered coding connector requests require HTTPS.');
        }
        const allowedHosts = new Set(['api.github.com', 'gitlab.com', 'api.linear.app']);
        if (stored.apiBaseUrl) {
          try {
            const baseU = new URL(stored.apiBaseUrl);
            if (baseU.protocol === 'https:') allowedHosts.add(baseU.hostname.toLowerCase());
          } catch (_err) { logSwallowed('credential-broker:L653', _err); }
        }
        if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
          throw new Error(`Host "${parsed.hostname}" is not allowlisted for coding connector "${stored.slotId}".`);
        }
        const methodName = ['GET', 'POST', 'PUT', 'PATCH'].includes(String(params?.method || 'GET').toUpperCase())
          ? String(params?.method || 'GET').toUpperCase()
          : 'GET';
        const timeoutMs = Math.max(1000, Math.min(25_000, Number(params?.timeoutMs) || 12_000));
        const resp = await fetch(parsed.toString(), {
          method: methodName,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Authorization: `Bearer ${stored.token}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'ai-kb-coding-agent',
          },
          ...(methodName !== 'GET' && params?.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
        });
        const text = await resp.text().catch(() => '');
        return {
          ok: resp.ok,
          status: resp.status,
          body: scrub(text.slice(0, 64_000)),
        };
      }

      case 'vault.injectCredentialIntoCdp': {
        const ticket = params?.ticket && typeof params.ticket === 'object' ? params.ticket : null;
        if (!ticket || !ticket.ticketId || !ticket.wsUrl) {
          throw new Error('Scoped CDP injection ticket is required.');
        }
        if (usedCdpTickets.has(ticket.ticketId)) {
          throw new Error('Scoped CDP injection ticket has already been consumed.');
        }
        if (Number(ticket.expiresAtMs || 0) <= Date.now()) {
          throw new Error('Scoped CDP injection ticket expired.');
        }
        if (!isAllowedLoopbackCdpWsUrl(ticket.wsUrl)) {
          throw new Error('Broker CDP injection rejected: non-loopback DevTools endpoint.');
        }
        usedCdpTickets.add(ticket.ticketId);
        if (usedCdpTickets.size > 500) {
          const oldest = usedCdpTickets.values().next().value;
          if (oldest) usedCdpTickets.delete(oldest);
        }

        const { entry, username, password, totp } = await resolveEntrySecretsInsideBroker(params);
        const targetUrl = String(params?.targetUrl || ticket.expectedOrigin || '').trim();
        const allowedOrigins = Array.isArray(entry.allowedOrigins) ? entry.allowedOrigins : [];
        const requestedFields = Array.isArray(params?.fieldTypes) && params.fieldTypes.length
          ? params.fieldTypes.map(f => String(f).toLowerCase())
          : ['username', 'password'];
        const selectors = params?.selectors && typeof params.selectors === 'object' ? params.selectors : {};
        const submitAfterFill = Boolean(params?.submitAfterFill);

        const cdp = await openBrokerCdpConnection(ticket.wsUrl);
        try {
          let cdpSessionId = String(ticket.cdpSessionId || '').trim();
          if (ticket.targetId) {
            const attached = await cdp.send('Target.attachToTarget', { targetId: ticket.targetId, flatten: true });
            if (attached?.sessionId) cdpSessionId = attached.sessionId;
          }
          if (!cdpSessionId) {
            throw new Error('Unable to attach broker CDP session to target.');
          }
          await cdp.send('Runtime.enable', {}, cdpSessionId).catch(() => {});

          const evalRes = await cdp.send(
            'Runtime.evaluate',
            { expression: 'location.href', returnByValue: true },
            cdpSessionId
          );
          const liveHref = String(evalRes?.result?.value || targetUrl);
          if (!isOriginAllowedForCredential(liveHref, allowedOrigins)) {
            return buildCredentialFillToolResult({
              ok: false,
              entry,
              origin: liveHref,
              error: `Live page origin "${liveHref}" failed broker allowedOrigins verification.`,
            });
          }

          await cdp.send(
            'Runtime.evaluate',
            {
              expression: `(() => { try { document.querySelectorAll('input[name*="pass" i], input[id*="pass" i], input[autocomplete*="password" i]').forEach(el => { if (el.type === 'text') el.type = 'password'; }); } catch {} return true; })()`,
              returnByValue: true,
            },
            cdpSessionId
          ).catch(() => {});

          const focusDomField = async (kind, customSel = '') => {
            const defaults = {
              username: 'input[autocomplete="username"], input[type="email"], input[name*="user" i], input[name*="email" i], input[id*="user" i], input[id*="email" i], input[type="text"]',
              password: 'input[type="password"], input[autocomplete="current-password"], input[name*="pass" i]',
              totp: 'input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="totp" i], input[id*="otp" i], input[id*="2fa" i]',
            };
            const expr = `(() => {
              const custom = ${JSON.stringify(String(customSel || '').trim())};
              const fallback = ${JSON.stringify(defaults[kind] || 'input')};
              const list = [];
              if (custom) { try { const m = document.querySelector(custom); if (m) list.push(m); } catch {} }
              if (!list.length) {
                try {
                  for (const c of Array.from(document.querySelectorAll(fallback))) {
                    const r = c.getBoundingClientRect();
                    if (!c.disabled && !c.readOnly && (r.width > 0 || r.height > 0 || c.offsetParent !== null)) { list.push(c); break; }
                  }
                } catch {}
              }
              const el = list[0];
              if (!el) return false;
              el.focus();
              if (typeof el.select === 'function') { try { el.select(); } catch {} }
              el.value = '';
              return true;
            })()`;
            const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true }, cdpSessionId).catch(() => null);
            return Boolean(res?.result?.value);
          };

          const fieldsInjected = [];
          const reqSet = new Set(requestedFields);
          if (reqSet.has('username') && username && await focusDomField('username', selectors.usernameSelector)) {
            await cdp.send('Input.insertText', { text: username }, cdpSessionId);
            await cdp.send('Runtime.evaluate', { expression: 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))', returnByValue: true }, cdpSessionId).catch(() => {});
            fieldsInjected.push('username');
          }
          if (reqSet.has('password') && password && await focusDomField('password', selectors.passwordSelector)) {
            await cdp.send('Input.insertText', { text: password }, cdpSessionId);
            await cdp.send('Runtime.evaluate', { expression: 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))', returnByValue: true }, cdpSessionId).catch(() => {});
            fieldsInjected.push('password');
          }
          if (reqSet.has('totp') && totp && await focusDomField('totp', selectors.totpSelector)) {
            await cdp.send('Input.insertText', { text: totp }, cdpSessionId);
            await cdp.send('Runtime.evaluate', { expression: 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))', returnByValue: true }, cdpSessionId).catch(() => {});
            fieldsInjected.push('totp');
          }
          if (submitAfterFill && fieldsInjected.length > 0) {
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, cdpSessionId).catch(() => {});
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, cdpSessionId).catch(() => {});
          }

          return {
            ...buildCredentialFillToolResult({
              ok: fieldsInjected.length > 0,
              entry,
              origin: liveHref || targetUrl,
              fieldsInjected,
              totpGenerated: fieldsInjected.includes('totp'),
              error: fieldsInjected.length > 0 ? '' : 'No matching input fields found on page for credential injection.',
            }),
            brokerCdpInjected: true,
          };
        } finally {
          cdp.close();
        }
      }

      case 'vault.resolveCredential': {
        const legacyAllowed =
          process.env.AIKB_ALLOW_LEGACY_PLAINTEXT_BROKER_RESOLVE === '1' ||
          params?.allowPlaintextLegacyForTest === true;
        if (!legacyAllowed) {
          throw new Error('Plaintext credential resolution across host IPC is disabled; use vault.injectCredentialIntoCdp.');
        }
        const { entry, username, password, totp } = await resolveEntrySecretsInsideBroker(params);
        return {
          ok: true,
          username,
          password,
          totp,
          provider: entry.provider || 'vault',
        };
      }

      case 'payment.issueIntentToken': {
        const intentCheck = normalizeScopedPaymentIntent(params?.paymentIntent || params || {}, {
          allowedMerchants: params?.allowedMerchants || [],
          maxCapCents: params?.maxCapCents,
        });
        if (!intentCheck.ok) {
          throw new Error(intentCheck.error);
        }
        const intent = intentCheck.intent;
        const handle = makeOpaqueHandle('cap_pay');
        const last4 = String(crypto.randomInt(1000, 9999));
        const expiresAtMs = Date.parse(intent.expiresAtIso) || (Date.now() + 10 * 60 * 1000);
        const rec = {
          handle,
          intent,
          last4,
          status: 'active',
          custodyMode: process.env.STRIPE_ISSUING_KEY ? 'stripe_issuing_enclave' : 'virtual_card_enclave',
          issuedAtMs: Date.now(),
          expiresAtMs,
        };
        paymentIntentTokens.set(handle, rec);
        return {
          ok: true,
          handle,
          paymentTokenHandle: handle,
          intentId: intent.intentId,
          merchantOrigin: intent.merchantOrigin,
          amountCents: intent.amountCents,
          maxCapCents: intent.maxCapCents,
          currency: intent.currency,
          singleUse: intent.singleUse,
          expiresAtIso: intent.expiresAtIso,
          last4,
          maskedCardHint: `•••• ${last4}`,
          custodyMode: rec.custodyMode,
        };
      }

      case 'payment.revokeIntentToken': {
        const handle = String(params?.handle || '').trim();
        const existing = handle ? paymentIntentTokens.get(handle) : null;
        if (!existing) {
          return { ok: true, revoked: false };
        }
        existing.status = 'revoked';
        paymentIntentTokens.delete(handle);
        return { ok: true, revoked: true, handle };
      }

      case 'payment.status': {
        const now = Date.now();
        let activeCount = 0;
        for (const [k, v] of paymentIntentTokens.entries()) {
          if (v.expiresAtMs <= now || v.status !== 'active') paymentIntentTokens.delete(k);
          else activeCount += 1;
        }
        return {
          ok: true,
          custodyMode: process.env.STRIPE_ISSUING_KEY ? 'stripe_issuing_enclave' : 'virtual_card_enclave',
          activeIntentTokens: activeCount,
        };
      }

      case 'ifc.endorse': {
        const rec = buildIfcEndorsementRecord({
          ...(params && typeof params === 'object' ? params : {}),
          authorizedBy: String(params?.authorizedBy || 'broker_hitl').slice(0, 48),
          brokerSignature: '',
        });
        const signPayload = { ...rec, brokerSignature: '' };
        rec.brokerSignature = await computeIfcAttestationHmacAsync(ifcAttestationKey, signPayload);
        ifcEndorsements.set(rec.endorsementId, rec);
        if (ifcEndorsements.size > 400) {
          const oldest = ifcEndorsements.keys().next().value;
          if (oldest) ifcEndorsements.delete(oldest);
        }
        return {
          ok: true,
          endorsement: rec,
        };
      }

      case 'ifc.declassifySummary': {
        const rawText = String(params?.text ?? params?.summary ?? '');
        const redacted = redactTextForSafeDeclassification(rawText, {
          knownSecrets: Array.from(knownSecrets),
          redactPii: params?.redactPii !== false,
          maxSummaryChars: params?.maxSummaryChars || 2400,
        });
        if (!redacted.ok) {
          return {
            ok: false,
            blocked: true,
            error: redacted.dlpReason || 'Declassification blocked: residual Tier 1 secret present in summary.',
            redactionsCount: redacted.redactionsCount,
            redactedCategories: redacted.redactedCategories,
          };
        }
        const sourceDigestSha256 =
          String(params?.sourceDigestSha256 || '').trim().toLowerCase() ||
          crypto.createHash('sha256').update(rawText, 'utf8').digest('hex');
        const summaryDigestSha256 = crypto.createHash('sha256').update(redacted.safeSummary, 'utf8').digest('hex');
        const rec = buildIfcDeclassificationRecord({
          ...(params && typeof params === 'object' ? params : {}),
          sourceDigestSha256,
          summaryDigestSha256,
          redactionsCount: redacted.redactionsCount,
          authorizedBy: String(params?.authorizedBy || 'broker_dlp_redactor').slice(0, 48),
          brokerSignature: '',
        });
        const signPayload = { ...rec, brokerSignature: '' };
        rec.brokerSignature = await computeIfcAttestationHmacAsync(ifcAttestationKey, signPayload);
        ifcDeclassifications.set(rec.declassificationId, rec);
        if (ifcDeclassifications.size > 400) {
          const oldest = ifcDeclassifications.keys().next().value;
          if (oldest) ifcDeclassifications.delete(oldest);
        }
        return {
          ok: true,
          blocked: false,
          safeSummary: redacted.safeSummary,
          redactionsCount: redacted.redactionsCount,
          redactedCategories: redacted.redactedCategories,
          originalBytes: Buffer.byteLength(rawText, 'utf8'),
          summaryBytes: Buffer.byteLength(redacted.safeSummary, 'utf8'),
          declassification: rec,
        };
      }

      case 'ifc.verifyAttestation': {
        const rawRec = params?.record && typeof params.record === 'object' ? params.record : null;
        if (!rawRec) return { ok: true, valid: false, reason: 'Missing attestation record.' };
        const kind = rawRec.kind === 'declassification' || rawRec.declassificationId ? 'declassification' : 'endorsement';
        const norm =
          kind === 'declassification'
            ? normalizeIfcDeclassificationRecord(rawRec)
            : normalizeIfcEndorsementRecord(rawRec);
        if (!norm || !norm.brokerSignature) {
          return { ok: true, valid: false, kind, reason: 'Missing brokerSignature.' };
        }
        if (norm.expiresAtMs <= Date.now()) {
          return { ok: true, valid: false, kind, reason: 'Attestation expired.' };
        }
        const sig = norm.brokerSignature;
        const valid = await verifyIfcAttestationHmacAsync(ifcAttestationKey, { ...norm, brokerSignature: '' }, sig);
        return { ok: true, valid, kind, expired: false };
      }

      default:
        throw new Error(`Unknown credential broker method: ${String(method || '')}`);
    }
  };

  const server = net.createServer(socket => {
    let buffer = '';
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let nlIdx;
      while ((nlIdx = buffer.indexOf('\n')) >= 0) {
        const rawLine = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!rawLine) continue;
        void (async () => {
          let reqId = '';
          try {
            const msg = JSON.parse(rawLine);
            reqId = String(msg?.id || '');
            if (!timingSafeMatch(sharedSecret, msg?.authToken || '')) {
              socket.write(JSON.stringify({ id: reqId, ok: false, error: 'Unauthorized credential broker IPC call' }) + '\n');
              return;
            }
            const writeStreamChunk = chunkPayload => {
              try {
                socket.write(JSON.stringify({ id: reqId, streamChunk: chunkPayload }) + '\n');
              } catch (_err) { logSwallowed('credential-broker:L1007', _err); }
            };
            const result = await handleRpc(msg?.method, msg?.params || {}, writeStreamChunk);
            socket.write(JSON.stringify({ id: reqId, ok: true, result }) + '\n');
          } catch (err) {
            const safeMsg = scrub(String(err?.message || 'Credential broker error'));
            const status = Number(err?.httpStatus || err?.status || 0);
            try {
              socket.write(JSON.stringify({ id: reqId, ok: false, error: safeMsg, ...(status ? { status } : {}) }) + '\n');
            } catch (_err) { logSwallowed('credential-broker:L1016', _err); }
          }
        })();
      }
    });
    socket.on('error', () => {});
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(resolvedSocketPath, () => {
      server.removeListener('error', reject);
      try { fs.chmodSync(resolvedSocketPath, 0o600); } catch (_err) { logSwallowed('credential-broker:L1028', _err); }
      resolve();
    });
  });

  const cleanupAndExit = (code = 0) => {
    geminiKeys.length = 0;
    geminiClients.clear();
    workspaceHandles.clear();
    mcpHandles.clear();
    knownSecrets.clear();
    try { server.close(); } catch (_err) { logSwallowed('credential-broker:L1039', _err); }
    try {
      if (fs.existsSync(resolvedSocketPath)) fs.unlinkSync(resolvedSocketPath);
    } catch (_err) { logSwallowed('credential-broker:L1042', _err); }
    process.exit(code);
  };

  process.on('SIGTERM', () => cleanupAndExit(0));
  process.on('SIGINT', () => cleanupAndExit(0));
  process.stdin.on('close', () => cleanupAndExit(0));

  process.stdout.write(JSON.stringify({ ready: true, pid: process.pid, socketPath: resolvedSocketPath }) + '\n');
}

main().catch(err => {
  process.stderr.write(`Credential broker fatal: ${String(err?.message || err)}\n`);
  process.exit(1);
});
