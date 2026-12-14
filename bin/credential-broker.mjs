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
  extractOriginSafe,
  generateTotpCode,
  isOriginAllowedForCredential,
} from '../web/lib/credential-vault-core.mjs';
import { decryptSecretPayloadAsync, scrubSecretsFromText } from '../web/lib/security-core.mjs';
import { resolveOnePasswordCredential } from '../server-onepassword.mjs';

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
  try { fs.chmodSync(sockDir, 0o700); } catch {}
  try {
    if (fs.existsSync(resolvedSocketPath)) fs.unlinkSync(resolvedSocketPath);
  } catch {}

  const knownSecrets = new Set();
  const geminiKeys = collectGeminiApiKeys(process.env);
  for (const k of geminiKeys) knownSecrets.add(k);

  const geminiClients = new Map();
  const workspaceHandles = new Map(); // handle -> { packId, slot, token, expiresAtMs }
  const workspaceSlotToHandle = new Map(); // `${packId}:${slot}` -> handle
  const mcpHandles = new Map(); // handle -> { serverId, endpoint, authToken, headers }
  const mcpServerToHandle = new Map(); // serverId -> handle

  const registerSecret = val => {
    const s = String(val || '').trim();
    if (s.length >= 6) knownSecrets.add(s);
  };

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

      case 'vault.resolveCredential': {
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

        return {
          ok: true,
          username,
          password,
          totp,
          provider: entry.provider || 'vault',
        };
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
              } catch {}
            };
            const result = await handleRpc(msg?.method, msg?.params || {}, writeStreamChunk);
            socket.write(JSON.stringify({ id: reqId, ok: true, result }) + '\n');
          } catch (err) {
            const safeMsg = scrub(String(err?.message || 'Credential broker error'));
            const status = Number(err?.httpStatus || err?.status || 0);
            try {
              socket.write(JSON.stringify({ id: reqId, ok: false, error: safeMsg, ...(status ? { status } : {}) }) + '\n');
            } catch {}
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
      try { fs.chmodSync(resolvedSocketPath, 0o600); } catch {}
      resolve();
    });
  });

  const cleanupAndExit = (code = 0) => {
    geminiKeys.length = 0;
    geminiClients.clear();
    workspaceHandles.clear();
    mcpHandles.clear();
    knownSecrets.clear();
    try { server.close(); } catch {}
    try {
      if (fs.existsSync(resolvedSocketPath)) fs.unlinkSync(resolvedSocketPath);
    } catch {}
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
