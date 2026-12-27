/**
 * 1Password Secret Resolution & Vault Item Browser Bridge (Express / Node.js)
 *
 * Dual-mode architecture:
 *   1. Official `@1password/sdk` when `OP_SERVICE_ACCOUNT_TOKEN` is configured.
 *   2. 1Password Connect REST API (`OP_CONNECT_HOST` + `OP_CONNECT_TOKEN`) fallback.
 *
 * Security invariant:
 * - Service account / Connect tokens stay strictly in server-side env vars.
 * - Listing endpoints return strictly redacted vault/item metadata (never secrets).
 */

import {
  extractOriginSafe,
  generateTotpCode,
  isValidBase32TotpSeed,
  listConnectItems,
  parseOnePasswordConnectConfig,
  resolveConnectItemCredentials,
} from './web/lib/credential-vault-core.mjs';

let cachedSdkModulePromise = null;
let cachedSdkClientPromise = null;
let cachedSdkToken = '';

async function loadSdkModule() {
  if (!cachedSdkModulePromise) {
    cachedSdkModulePromise = import('@1password/sdk');
  }
  return cachedSdkModulePromise;
}

async function getSdkClient(env = process.env) {
  const token = String(env?.OP_SERVICE_ACCOUNT_TOKEN || '').trim();
  if (!token) return null;
  if (cachedSdkClientPromise && cachedSdkToken === token) {
    return cachedSdkClientPromise;
  }
  cachedSdkToken = token;
  cachedSdkClientPromise = (async () => {
    const sdk = await loadSdkModule();
    return sdk.createClient({
      auth: token,
      integrationName: 'AI KB Workspace',
      integrationVersion: '1.0.0',
    });
  })().catch(err => {
    cachedSdkClientPromise = null;
    throw err;
  });
  return cachedSdkClientPromise;
}

export function getOnePasswordStatus(env = process.env) {
  const cfg = parseOnePasswordConnectConfig(env);
  return {
    configured: cfg.serviceAccountConfigured || cfg.connectConfigured,
    mode: cfg.serviceAccountConfigured ? 'sdk' : (cfg.connectConfigured ? 'connect' : 'unconfigured'),
    serviceAccountConfigured: cfg.serviceAccountConfigured,
    connectConfigured: cfg.connectConfigured,
  };
}

export async function listOnePasswordItems({
  env = process.env,
  vaultId = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const status = getOnePasswordStatus(env);
  if (!status.configured) {
    return {
      configured: false,
      mode: 'unconfigured',
      items: [],
      error: '1Password is not configured (set OP_SERVICE_ACCOUNT_TOKEN or OP_CONNECT_HOST + OP_CONNECT_TOKEN).',
    };
  }

  if (status.serviceAccountConfigured) {
    const client = await getSdkClient(env);
    const vaults = vaultId
      ? [{ id: String(vaultId).trim(), title: String(vaultId).trim() }]
      : await client.vaults.list();
    const items = [];
    for (const v of (Array.isArray(vaults) ? vaults : []).slice(0, 8)) {
      if (!v?.id) continue;
      const list = await client.items.list(v.id);
      for (const item of Array.isArray(list) ? list : []) {
        const origins = Array.isArray(item?.websites)
          ? item.websites.map(w => extractOriginSafe(w?.url || '')).filter(Boolean)
          : [];
        items.push({
          id: String(item?.id || ''),
          title: String(item?.title || 'Untitled Item'),
          category: String(item?.category || ''),
          vaultId: String(v.id),
          vaultName: String(v.title || v.name || v.id),
          allowedOrigins: [...new Set(origins)],
        });
        if (items.length >= 120) break;
      }
      if (items.length >= 120) break;
    }
    return { configured: true, mode: 'sdk', items };
  }

  const cfg = parseOnePasswordConnectConfig(env);
  const items = await listConnectItems({
    host: cfg.connectHost,
    token: cfg.connectToken,
    vaultId,
    fetchImpl,
  });
  return { configured: true, mode: 'connect', items };
}

function extractCredentialsFromSdkItem(item = {}) {
  const fields = Array.isArray(item?.fields) ? item.fields : [];
  let username = '';
  let password = '';
  let totpSecret = '';
  let totpCode = '';

  for (const f of fields) {
    const fieldType = String(f?.fieldType || '');
    const title = String(f?.title || f?.id || '').toLowerCase();
    const val = String(f?.value || '');
    const otpCode = f?.details?.type === 'Otp' ? String(f?.details?.content?.code || '').trim() : '';

    if (!username && (fieldType === 'Email' || (fieldType === 'Text' && /^(?:username|user|email|login)$/.test(title)) || f?.id === 'username')) {
      username = val;
    } else if (!password && (fieldType === 'Concealed' || f?.id === 'password' || /password|passphrase/.test(title))) {
      password = val;
    } else if (fieldType === 'Totp' || f?.details?.type === 'Otp' || /otp|totp|one-?time/.test(title)) {
      if (otpCode) {
        totpCode = otpCode;
      } else if (/^otpauth:/i.test(val)) {
        try {
          const parsed = new URL(val);
          const s = parsed.searchParams.get('secret') || '';
          if (s) totpSecret = s;
        } catch {}
      } else if (isValidBase32TotpSeed(val)) {
        totpSecret = val;
      }
    }
  }

  return { username, password, totpSecret, totpCode };
}

export async function resolveOnePasswordCredential({
  entry = {},
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const status = getOnePasswordStatus(env);
  if (!status.configured) {
    throw new Error('1Password is not configured (set OP_SERVICE_ACCOUNT_TOKEN or OP_CONNECT_HOST + OP_CONNECT_TOKEN).');
  }

  if (status.serviceAccountConfigured) {
    const client = await getSdkClient(env);
    if (entry.opVaultId && entry.opItemId) {
      const item = await client.items.get(entry.opVaultId, entry.opItemId);
      const creds = extractCredentialsFromSdkItem(item);
      if (!creds.totpCode && creds.totpSecret) {
        const gen = await generateTotpCode(creds.totpSecret);
        creds.totpCode = gen.code;
      }
      return creds;
    }
    if (entry.opReference) {
      const resolvedVal = await client.secrets.resolve(entry.opReference);
      const lowerRef = String(entry.opReference).toLowerCase();
      if (/otp|totp/.test(lowerRef)) {
        return { username: '', password: '', totpSecret: '', totpCode: String(resolvedVal || '').trim() };
      }
      if (/user|email|login/.test(lowerRef)) {
        return { username: String(resolvedVal || ''), password: '', totpSecret: '', totpCode: '' };
      }
      return { username: '', password: String(resolvedVal || ''), totpSecret: '', totpCode: '' };
    }
    throw new Error('1Password entry is missing vaultId/itemId or opReference.');
  }

  const cfg = parseOnePasswordConnectConfig(env);
  return resolveConnectItemCredentials({
    host: cfg.connectHost,
    token: cfg.connectToken,
    vaultId: entry.opVaultId || '',
    itemId: entry.opItemId || '',
    reference: entry.opReference || '',
    fetchImpl,
  });
}
