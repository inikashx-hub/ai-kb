/**
 * Client supervisor & IPC wrapper for the out-of-process Credential Broker (0600 Unix socket).
 * Provides brokered Gemini SDK clients, Google Workspace handle sync/execution,
 * MCP HTTP RPC forwarding, and credential vault resolution without keeping raw
 * secrets in agent memory or checkpoints.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logSwallowed } from './lib/error-log.mjs';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const BROKER_SCRIPT = path.resolve(MODULE_DIR, 'bin', 'credential-broker.mjs');

const BROKER_ALLOWED_ENV_KEYS = new Set([
  'PATH',
  'NODE_ENV',
  'HOME',
  'TMPDIR',
  'TEMP',
  'LANG',
  'LC_ALL',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_ENV_PROXY',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'OP_SERVICE_ACCOUNT_TOKEN',
  'OP_CONNECT_HOST',
  'OP_CONNECT_TOKEN',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEYS',
  'AIKB_VAULT_SEAL_SECRET',
  'AIKB_CREDENTIAL_VAULT_SECRET',
  'AIKB_ALLOW_LEGACY_PLAINTEXT_BROKER_RESOLVE',
  'AIKB_PAYMENT_CUSTODY_MODE',
  'STRIPE_ISSUING_KEY',
]);

/**
 * Build a least-privilege environment object for the Credential Broker child process.
 * Strips host database credentials, session/JWT secrets, cloud storage keys, and
 * arbitrary application secrets while retaining only explicit vault/AI/TLS variables.
 */
export function buildBrokerSanitizedEnv(sourceEnv = process.env, extraAllowedKeys = []) {
  const src = sourceEnv && typeof sourceEnv === 'object' ? sourceEnv : {};
  const allowed = new Set(BROKER_ALLOWED_ENV_KEYS);
  for (const k of Array.isArray(extraAllowedKeys) ? extraAllowedKeys : []) {
    const clean = String(k || '').trim();
    if (clean) allowed.add(clean);
  }
  const out = {};
  for (const key of allowed) {
    if (src[key] !== undefined && src[key] !== null) {
      out[key] = String(src[key]);
    }
  }
  for (const [key, val] of Object.entries(src)) {
    if (/^GEMINI_API_KEY_\d+$/i.test(key) && val !== undefined && val !== null) {
      out[key] = String(val);
    }
  }
  if (!out.PATH) {
    out.PATH = '/usr/local/bin:/usr/bin:/bin';
  }
  return out;
}

export function createBrokeredAiClient(brokerClient, slotIndex = 0, apiVersion = '', { useVertex = false } = {}) {
  return {
    models: {
      generateContent: async req =>
        brokerClient.rpc('gemini.generateContent', {
          slotIndex,
          apiVersion,
          useVertex: Boolean(useVertex),
          model: req?.model,
          contents: req?.contents,
          config: req?.config ? { ...req.config, abortSignal: undefined } : undefined,
        }),
      generateContentStream: async function* (req) {
        const chunks = [];
        let wake = null;
        let done = false;
        let streamErr = null;
        brokerClient
          .rpc(
            'gemini.generateContentStream',
            {
              slotIndex,
              apiVersion,
              useVertex: Boolean(useVertex),
              model: req?.model,
              contents: req?.contents,
              config: req?.config ? { ...req.config, abortSignal: undefined } : undefined,
            },
            chunk => {
              chunks.push(chunk);
              if (wake) {
                const w = wake;
                wake = null;
                w();
              }
            }
          )
          .then(() => {
            done = true;
            if (wake) {
              const w = wake;
              wake = null;
              w();
            }
          })
          .catch(err => {
            streamErr = err;
            done = true;
            if (wake) {
              const w = wake;
              wake = null;
              w();
            }
          });

        while (!done || chunks.length > 0) {
          if (chunks.length > 0) {
            yield chunks.shift();
          } else if (!done) {
            await new Promise(resolve => {
              wake = resolve;
            });
          }
        }
        if (streamErr) throw streamErr;
      },
      embedContent: async req =>
        brokerClient.rpc('gemini.embedContent', {
          slotIndex,
          apiVersion,
          useVertex: Boolean(useVertex),
          model: req?.model,
          contents: req?.contents,
          config: req?.config ? { ...req.config, abortSignal: undefined } : undefined,
        }),
    },
    decisions: {
      create: async payload =>
        brokerClient.rpc('gemini.decisionsCreate', {
          slotIndex,
          apiVersion: apiVersion || 'v1beta',
          useVertex: Boolean(useVertex),
          payload,
        }),
    },
    interactions: {
      create: async req => {
        const safeReq = req && typeof req === 'object' ? { ...req } : {};
        delete safeReq.signal;
        delete safeReq.abortSignal;
        return brokerClient.rpc('gemini.interactionsCreate', {
          slotIndex,
          apiVersion,
          useVertex: Boolean(useVertex),
          req: safeReq,
        });
      },
      get: async id =>
        brokerClient.rpc('gemini.interactionsGet', {
          slotIndex,
          apiVersion,
          useVertex: Boolean(useVertex),
          id: String(id || '').trim(),
        }),
      cancel: async id =>
        brokerClient.rpc('gemini.interactionsCancel', {
          slotIndex,
          apiVersion,
          useVertex: Boolean(useVertex),
          id: String(id || '').trim(),
        }),
    },
  };
}

export async function startCredentialBroker({
  runtimeDir = '',
  env = process.env,
  nodeBin = process.execPath || 'node',
  extraAllowedEnvKeys = [],
} = {}) {
  const dir = runtimeDir
    ? path.resolve(runtimeDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-broker-'));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch (_err) { logSwallowed('server-credential-broker:L191', _err); }

  const socketPath = path.join(dir, 'broker.sock');
  const sharedSecret = crypto.randomBytes(32).toString('hex');

  const sanitizedEnv = buildBrokerSanitizedEnv(env, extraAllowedEnvKeys);
  const spawnOpts = {
    env: sanitizedEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  };
  const brokerUid = Number(env?.AIKB_BROKER_UID);
  const brokerGid = Number(env?.AIKB_BROKER_GID);
  if (Number.isInteger(brokerUid) && brokerUid > 0) {
    spawnOpts.uid = brokerUid;
    try { fs.chownSync(dir, brokerUid, Number.isInteger(brokerGid) && brokerGid > 0 ? brokerGid : -1); } catch (_err) { logSwallowed('server-credential-broker:L205', _err); }
  }
  if (Number.isInteger(brokerGid) && brokerGid > 0) {
    spawnOpts.gid = brokerGid;
  }

  const child = spawn(nodeBin, [BROKER_SCRIPT, '--socket', socketPath], spawnOpts);

  let closed = false;
  let readyError = '';

  const readyPromise = new Promise((resolve, reject) => {
    let stdoutBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Credential broker startup timed out: ${readyError || 'no ready signal'}`));
    }, 10_000);

    const onStdout = chunk => {
      stdoutBuf += chunk.toString('utf8');
      const nl = stdoutBuf.indexOf('\n');
      if (nl >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        try {
          const parsed = JSON.parse(line);
          if (parsed?.ready) {
            clearTimeout(timer);
            child.stdout.off('data', onStdout);
            resolve(parsed);
          }
        } catch (_err) { logSwallowed('server-credential-broker:L234', _err); }
      }
    };
    child.stdout.on('data', onStdout);
    child.stderr.on('data', chunk => {
      readyError += chunk.toString('utf8').slice(0, 500);
    });
    child.once('exit', code => {
      if (!closed) {
        clearTimeout(timer);
        reject(new Error(`Credential broker exited prematurely (code=${code}): ${readyError}`));
      }
    });
  });

  // Pass shared secret strictly via stdin pipe (never CLI argv or workspace files)
  child.stdin.write(JSON.stringify({ sharedSecret, socketPath }) + '\n');
  await readyPromise;

  const rpc = (method, params = {}, onStreamChunk = null) => {
    if (closed) {
      return Promise.reject(new Error('Credential broker is closed.'));
    }
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(10).toString('hex');
      const sock = net.createConnection({ path: socketPath });
      let buf = '';
      let settled = false;

      const finish = (err, res) => {
        if (settled) return;
        settled = true;
        try { sock.destroy(); } catch (_err) { logSwallowed('server-credential-broker:L266', _err); }
        if (err) reject(err);
        else resolve(res);
      };

      sock.once('error', err => finish(err));
      sock.once('connect', () => {
        sock.write(JSON.stringify({ id, authToken: sharedSecret, method, params }) + '\n');
      });

      sock.on('data', chunk => {
        buf += chunk.toString('utf8');
        let nlIdx;
        while ((nlIdx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nlIdx).trim();
          buf = buf.slice(nlIdx + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg?.id && msg.id !== id) continue;
          if (msg?.streamChunk !== undefined) {
            if (typeof onStreamChunk === 'function') {
              try { onStreamChunk(msg.streamChunk); } catch (_err) { logSwallowed('server-credential-broker:L292', _err); }
            }
            continue;
          }
          if (msg?.ok) {
            finish(null, msg.result);
          } else {
            const err = new Error(String(msg?.error || 'Credential broker RPC failed'));
            if (msg?.status) err.status = Number(msg.status);
            finish(err);
          }
          return;
        }
      });
    });
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    try { child.stdin.end(); } catch (_err) { logSwallowed('server-credential-broker:L312', _err); }
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch (_err) { logSwallowed('server-credential-broker:L315', _err); }
        resolve();
      }, 1500);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try { child.kill('SIGTERM'); } catch {
        clearTimeout(timer);
        resolve();
      }
    });
    try {
      if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
    } catch (_err) { logSwallowed('server-credential-broker:L329', _err); }
    try {
      if (!runtimeDir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch (_err) { logSwallowed('server-credential-broker:L332', _err); }
  };

  return {
    socketPath,
    pid: child.pid,
    isReady: () => !closed && fs.existsSync(socketPath),
    rpc,
    ping: () => rpc('ping'),
    syncGeminiKeys: keys => rpc('gemini.syncKeys', { keys }),
    getGeminiSlots: () => rpc('gemini.getSlots'),
    createAiClient: (slotIndex = 0, apiVersion = '', opts = {}) =>
      createBrokeredAiClient({ rpc }, slotIndex, apiVersion, opts),
    syncWorkspaceTokens: (packId, tokensMap) => rpc('workspace.syncTokens', { packId, tokensMap }),
    executeWorkspaceProxyAction: params => rpc('workspace.executeProxyAction', params),
    executeWorkspaceTool: params => rpc('workspace.executeTool', params),
    executeMorningBrief: params => rpc('workspace.morningBrief', params),
    syncMcpConnector: params => rpc('mcp.syncConnector', params),
    mcpHttpRpc: params => rpc('mcp.httpRpc', params),
    injectVaultCredentialIntoCdp: params => rpc('vault.injectCredentialIntoCdp', params),
    resolveVaultCredential: params => rpc('vault.resolveCredential', params),
    issuePaymentIntentToken: params => rpc('payment.issueIntentToken', params),
    revokePaymentIntentToken: params => rpc('payment.revokeIntentToken', params),
    getPaymentCustodyStatus: () => rpc('payment.status'),
    endorseIfcFlow: params => rpc('ifc.endorse', params),
    declassifyIfcSummary: params => rpc('ifc.declassifySummary', params),
    verifyIfcAttestation: record => rpc('ifc.verifyAttestation', { record }),
    close,
  };
}
