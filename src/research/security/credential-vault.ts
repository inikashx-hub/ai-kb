/**
 * Pure, runtime-agnostic Zero-Exposure Credential Vault, RFC 6238 TOTP generator,
 * strict origin matcher, and 1Password Connect REST helpers shared across Browser UI,
 * Express (Node.js), and Cloudflare Worker.
 */

import { logSwallowed } from '../error-log.js';
import { randomHexToken } from './primitives.js';

export const CREDENTIAL_VAULT_META_KEY = 'credentialVaultEnc';
export const CREDENTIAL_PROVIDERS = new Set(['builtin', 'onepassword']);
export const CREDENTIAL_FIELD_TYPES = new Set(['username', 'password', 'totp']);

export interface CredentialEntry {
  id: string;
  label: string;
  provider: 'builtin' | 'onepassword';
  allowedOrigins: string[];
  usernameHint: string;
  username: string;
  password: string;
  totpSecret: string;
  opVaultId: string;
  opItemId: string;
  opReference: string;
  createdAt: string;
  updatedAt: string;
}

export interface RedactedCredentialEntry {
  id: string;
  label: string;
  provider: 'builtin' | 'onepassword';
  allowedOrigins: string[];
  usernameHint: string;
  hasUsername: boolean;
  hasPassword: boolean;
  hasTotp: boolean;
  opVaultId: string;
  opItemId: string;
  opReference: string;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialVaultStore {
  version: number;
  updatedAt: string;
  entries: CredentialEntry[];
}

export interface TotpCodeResult {
  code: string;
  validForSec: number;
  periodSec: number;
}

export interface ParsedOpReference {
  valid: boolean;
  vault: string;
  item: string;
  section: string;
  field: string;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function extractOriginSafe(rawUrl = ''): string {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'https:' && proto !== 'http:') return '';
    if (parsed.username || parsed.password) return '';
    return parsed.origin.toLowerCase();
  } catch (err) {
    logSwallowed('credential-vault:extractOriginSafe', err);
    return '';
  }
}

export function normalizeAllowedOrigins(input: string | string[] = []): string[] {
  const rawList = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[\s,;]+/)
        .map(s => s.trim())
        .filter(Boolean);
  const out: string[] = [];
  for (const candidate of rawList) {
    const s = String(candidate || '').trim();
    if (!s || s.includes('*')) continue;
    const normalized = extractOriginSafe(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (normalized && !out.includes(normalized)) {
      out.push(normalized);
    }
    if (out.length >= 16) break;
  }
  return out;
}

export function isOriginAllowedForCredential(targetUrl = '', allowedOrigins: string | string[] = []): boolean {
  const targetOrigin = extractOriginSafe(targetUrl);
  if (!targetOrigin) return false;
  const list = Array.isArray(allowedOrigins) ? allowedOrigins : normalizeAllowedOrigins(allowedOrigins);
  return list.some(o => extractOriginSafe(String(o || '')) === targetOrigin || String(o || '').toLowerCase() === targetOrigin);
}

export function maskUsernameHint(rawUsername = ''): string {
  const clean = String(rawUsername || '').replace(/[\r\n\x00-\x1f]/g, '').trim();
  if (!clean) return '';
  const atIdx = clean.indexOf('@');
  if (atIdx > 0 && atIdx < clean.length - 1) {
    const local = clean.slice(0, atIdx);
    const domain = clean.slice(atIdx + 1);
    const prefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${local.length <= 1 ? '*' : `${prefix}***`}@${domain}`.slice(0, 120);
  }
  const prefix = clean.length <= 1 ? '' : clean.slice(0, Math.min(2, clean.length - 1));
  return `${prefix}***`.slice(0, 120);
}

export function decodeBase32Secret(rawSeed = ''): Uint8Array | null {
  const clean = String(rawSeed || '')
    .toUpperCase()
    .replace(/[\s\-_]+/g, '')
    .replace(/=+$/g, '');
  if (!clean || clean.length < 8) return null;
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  if (!bytes.length) return null;
  return new Uint8Array(bytes);
}

export function isValidBase32TotpSeed(rawSeed = ''): boolean {
  return decodeBase32Secret(rawSeed) !== null;
}

export async function generateTotpCode(
  base32Secret = '',
  { nowMs = Date.now(), periodSec = 30, digits = 6 }: { nowMs?: number; periodSec?: number; digits?: number } = {}
): Promise<TotpCodeResult> {
  const secretBytes = decodeBase32Secret(base32Secret);
  if (!secretBytes) {
    throw new Error('Invalid Base32 TOTP seed.');
  }
  const rawPeriod = Number(periodSec);
  const stepSec = Math.max(10, Math.min(120, Math.trunc(Number.isFinite(rawPeriod) && rawPeriod > 0 ? rawPeriod : 30)));
  const rawDigits = Number(digits);
  const outDigits = Math.max(6, Math.min(8, Math.trunc(Number.isFinite(rawDigits) && rawDigits > 0 ? rawDigits : 6)));
  const rawNow = Number(nowMs);
  const safeNowMs = Number.isFinite(rawNow) && rawNow >= 0 ? rawNow : Date.now();
  const epochSec = Math.floor(safeNowMs / 1000);
  const counter = Math.floor(epochSec / stepSec);
  const validForSec = stepSec - (epochSec % stepSec);

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    secretBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const mod = 10 ** outDigits;
  const code = String(binCode % mod).padStart(outDigits, '0');
  return { code, validForSec, periodSec: stepSec };
}

export function parseOpReference(raw = ''): ParsedOpReference {
  const s = String(raw || '').trim();
  if (!s.startsWith('op://')) {
    return { valid: false, vault: '', item: '', section: '', field: '' };
  }
  const rest = s.slice(5);
  const qIdx = rest.indexOf('?');
  const pathPart = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
  const parts = pathPart.split('/').map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) {
    return { valid: false, vault: '', item: '', section: '', field: '' };
  }
  return {
    valid: true,
    vault: parts[0] || '',
    item: parts[1] || '',
    section: parts.length >= 4 ? parts[2] : '',
    field: parts.length >= 4 ? parts[3] : (parts[2] || ''),
  };
}

function makeCredId(prefix = 'cred'): string {
  return `${prefix}-${Date.now().toString(36)}-${randomHexToken(4)}`;
}

function safeIsoString(ms: unknown): string {
  const raw = Number(ms);
  return new Date(Number.isFinite(raw) ? raw : Date.now()).toISOString();
}

export function createEmptyCredentialVault(nowMs = Date.now()): CredentialVaultStore {
  return {
    version: 1,
    updatedAt: safeIsoString(nowMs),
    entries: [],
  };
}

export function normalizeCredentialEntryInput(
  input: Record<string, any> = {},
  { existing = null, nowMs = Date.now() }: { existing?: Partial<CredentialEntry> | null; nowMs?: number } = {}
): { ok: boolean; error?: string; entry?: CredentialEntry } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Credential entry object is required.' };
  }
  const providerRaw = String(input.provider || existing?.provider || 'builtin').trim().toLowerCase();
  const provider: 'builtin' | 'onepassword' = providerRaw === 'onepassword' ? 'onepassword' : 'builtin';
  const label = String(input.label ?? existing?.label ?? '').replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, 96);
  if (!label) {
    return { ok: false, error: 'Credential label is required.' };
  }
  const allowedOrigins = normalizeAllowedOrigins(
    input.allowedOrigins !== undefined ? input.allowedOrigins : (existing?.allowedOrigins || [])
  );
  if (!allowedOrigins.length) {
    return { ok: false, error: 'At least one valid https:// or http:// origin is required in allowedOrigins.' };
  }

  const cleanId =
    String(input.id || existing?.id || makeCredId())
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64) || makeCredId();
  const nowIso = safeIsoString(nowMs);

  if (provider === 'onepassword') {
    const opVaultId = String(input.opVaultId ?? existing?.opVaultId ?? '').trim().slice(0, 128);
    const opItemId = String(input.opItemId ?? existing?.opItemId ?? '').trim().slice(0, 128);
    const opReference = String(input.opReference ?? existing?.opReference ?? '').trim().slice(0, 260);
    const opHint = String(input.opTitle ?? input.usernameHint ?? existing?.usernameHint ?? '').trim().slice(0, 120);
    if (!opReference && (!opVaultId || !opItemId)) {
      return { ok: false, error: '1Password entry requires either opReference (op://...) or both opVaultId and opItemId.' };
    }
    if (opReference && !parseOpReference(opReference).valid) {
      return { ok: false, error: 'Invalid 1Password op:// reference format.' };
    }
    return {
      ok: true,
      entry: {
        id: cleanId,
        label,
        provider: 'onepassword',
        allowedOrigins,
        usernameHint: opHint || '1Password Vault Item',
        username: '',
        password: '',
        totpSecret: '',
        opVaultId,
        opItemId,
        opReference,
        createdAt: String(existing?.createdAt || nowIso).slice(0, 48),
        updatedAt: nowIso,
      },
    };
  }

  const hasIncomingUser = typeof input.username === 'string' && input.username.trim().length > 0;
  const hasIncomingPass = typeof input.password === 'string' && input.password.length > 0;
  const clearTotp = input.clearTotp === true;
  const hasIncomingTotp = typeof input.totpSecret === 'string' && input.totpSecret.trim().length > 0;

  const username = hasIncomingUser
    ? String(input.username).replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, 256)
    : String(existing?.username || '').slice(0, 256);
  const password = hasIncomingPass
    ? String(input.password).slice(0, 1024)
    : String(existing?.password || '').slice(0, 1024);

  if (!username && !password) {
    return { ok: false, error: 'Built-in credential requires at least a username or password.' };
  }

  let totpSecret = clearTotp ? '' : String(existing?.totpSecret || '');
  if (hasIncomingTotp) {
    const cleanSeed = String(input.totpSecret).toUpperCase().replace(/[\s\-_]+/g, '').replace(/=+$/g, '');
    if (cleanSeed.length > 160 || !isValidBase32TotpSeed(cleanSeed)) {
      return { ok: false, error: 'Optional TOTP seed must be valid Base32 (A-Z, 2-7) up to 160 chars.' };
    }
    totpSecret = cleanSeed;
  }

  const explicitHint = String(input.usernameHint || '').replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, 120);
  const usernameHint = explicitHint || maskUsernameHint(username) || String(existing?.usernameHint || '');

  return {
    ok: true,
    entry: {
      id: cleanId,
      label,
      provider: 'builtin',
      allowedOrigins,
      usernameHint,
      username,
      password,
      totpSecret,
      opVaultId: '',
      opItemId: '',
      opReference: '',
      createdAt: String(existing?.createdAt || nowIso).slice(0, 48),
      updatedAt: nowIso,
    },
  };
}

export function normalizeCredentialVaultStore(
  rawVault: any = null,
  { nowMs = Date.now() }: { nowMs?: number } = {}
): CredentialVaultStore {
  const base = createEmptyCredentialVault(nowMs);
  if (!rawVault || typeof rawVault !== 'object' || Array.isArray(rawVault)) {
    return base;
  }
  if (rawVault.updatedAt) {
    base.updatedAt = String(rawVault.updatedAt).slice(0, 48);
  }
  const list = Array.isArray(rawVault.entries) ? rawVault.entries : [];
  const seenIds = new Set<string>();
  for (const item of list) {
    const res = normalizeCredentialEntryInput(item, { nowMs });
    if (!res.ok || !res.entry || seenIds.has(res.entry.id)) continue;
    seenIds.add(res.entry.id);
    base.entries.push(res.entry);
    if (base.entries.length >= 200) break;
  }
  return base;
}

export function redactCredentialEntryForClient(entry: any = null): RedactedCredentialEntry | null {
  if (!entry || typeof entry !== 'object') return null;
  return {
    id: String(entry.id || ''),
    label: String(entry.label || ''),
    provider: entry.provider === 'onepassword' ? 'onepassword' : 'builtin',
    allowedOrigins: Array.isArray(entry.allowedOrigins) ? [...entry.allowedOrigins] : [],
    usernameHint: String(entry.usernameHint || ''),
    hasUsername: Boolean(entry.username) || entry.provider === 'onepassword',
    hasPassword: Boolean(entry.password) || entry.provider === 'onepassword',
    hasTotp: Boolean(entry.totpSecret) || entry.provider === 'onepassword',
    opVaultId: String(entry.opVaultId || ''),
    opItemId: String(entry.opItemId || ''),
    opReference: String(entry.opReference || ''),
    createdAt: String(entry.createdAt || ''),
    updatedAt: String(entry.updatedAt || ''),
  };
}

export function listRedactedCredentialEntries(
  rawVault: any = null,
  { targetUrl = '' }: { targetUrl?: string } = {}
): RedactedCredentialEntry[] {
  const vault = normalizeCredentialVaultStore(rawVault);
  const rawTarget = String(targetUrl || '').trim();
  const filterOrigin = rawTarget ? extractOriginSafe(rawTarget) : '';
  if (rawTarget && !filterOrigin) return [];
  return vault.entries
    .filter(e => !filterOrigin || isOriginAllowedForCredential(filterOrigin, e.allowedOrigins))
    .map(redactCredentialEntryForClient)
    .filter((item): item is RedactedCredentialEntry => Boolean(item));
}

export function upsertCredentialEntryInVault(
  rawVault: any = null,
  input: Record<string, any> = {},
  { nowMs = Date.now() }: { nowMs?: number } = {}
) {
  const vault = normalizeCredentialVaultStore(rawVault, { nowMs });
  const targetId = String(input?.id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const existingIdx = targetId ? vault.entries.findIndex(e => e.id === targetId) : -1;
  const existing = existingIdx >= 0 ? vault.entries[existingIdx] : null;
  const res = normalizeCredentialEntryInput(input, { existing, nowMs });
  if (!res.ok || !res.entry) {
    return { ok: false, error: res.error, vault };
  }
  if (existingIdx >= 0) {
    vault.entries[existingIdx] = res.entry;
  } else {
    vault.entries.unshift(res.entry);
    if (vault.entries.length > 200) {
      vault.entries.length = 200;
    }
  }
  vault.updatedAt = safeIsoString(nowMs);
  return {
    ok: true,
    entry: res.entry,
    redacted: redactCredentialEntryForClient(res.entry),
    vault,
  };
}

export function deleteCredentialEntryFromVault(
  rawVault: any = null,
  entryId = '',
  { nowMs = Date.now() }: { nowMs?: number } = {}
) {
  const vault = normalizeCredentialVaultStore(rawVault, { nowMs });
  const cleanId = String(entryId || '').trim();
  const prevLen = vault.entries.length;
  vault.entries = vault.entries.filter(e => e.id !== cleanId);
  const removed = vault.entries.length < prevLen;
  if (removed) {
    vault.updatedAt = safeIsoString(nowMs);
  }
  return { ok: true, removed, vault };
}

export function buildCredentialFillToolResult({
  ok = false,
  entry = null,
  origin = '',
  fieldsInjected = [],
  totpGenerated = false,
  error = '',
}: {
  ok?: boolean;
  entry?: Partial<CredentialEntry> | null;
  origin?: string;
  fieldsInjected?: string[];
  totpGenerated?: boolean;
  error?: string;
} = {}) {
  if (!ok) {
    return {
      ok: false,
      injected: false,
      privacyMode: true,
      origin: extractOriginSafe(origin),
      error: String(error || 'Credential injection failed.'),
    };
  }
  return {
    ok: true,
    injected: true,
    privacyMode: true,
    zeroExposure: true,
    entryId: String(entry?.id || ''),
    label: String(entry?.label || ''),
    provider: String(entry?.provider || 'builtin'),
    origin: extractOriginSafe(origin),
    fieldsInjected: Array.isArray(fieldsInjected)
      ? fieldsInjected.filter(f => CREDENTIAL_FIELD_TYPES.has(f))
      : [],
    totpGenerated: Boolean(totpGenerated),
  };
}

export function parseOnePasswordConnectConfig(env: Record<string, any> = {}) {
  const rawHost = String(env?.OP_CONNECT_HOST || '').trim().replace(/\/+$/, '');
  const token = String(env?.OP_CONNECT_TOKEN || '').trim();
  const saToken = String(env?.OP_SERVICE_ACCOUNT_TOKEN || '').trim();
  let validHost = '';
  if (rawHost) {
    try {
      const u = new URL(rawHost);
      const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (u.protocol === 'https:' || (u.protocol === 'http:' && isLocal)) {
        validHost = u.origin;
      }
    } catch (err) {
      logSwallowed('credential-vault:parseOnePasswordConnectConfig', err);
    }
  }
  return {
    serviceAccountConfigured: Boolean(saToken),
    connectConfigured: Boolean(validHost && token),
    connectHost: validHost,
    connectToken: token,
  };
}

async function connectApiFetchJson(
  host: string,
  token: string,
  apiPath: string,
  { fetchImpl = fetch, timeoutMs = 10_000 }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
) {
  if (!host || !token) {
    throw new Error('1Password Connect server (OP_CONNECT_HOST / OP_CONNECT_TOKEN) is not configured.');
  }
  let safeOrigin = '';
  try {
    const parsedHost = new URL(host);
    const isLocal = parsedHost.hostname === 'localhost' || parsedHost.hostname === '127.0.0.1';
    if (parsedHost.protocol === 'https:' || (parsedHost.protocol === 'http:' && isLocal)) {
      if (!parsedHost.username && !parsedHost.password) safeOrigin = parsedHost.origin;
    }
  } catch (err) {
    logSwallowed('credential-vault:connectApiFetchJson:host', err);
  }
  if (!safeOrigin) {
    throw new Error('1Password Connect host must be a valid https:// URL (or http://localhost).');
  }
  const rawTimeout = Number(timeoutMs);
  const safeTimeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.max(100, Math.min(60_000, Math.trunc(rawTimeout)))
      : 10_000;
  const resp = await fetchImpl(`${safeOrigin}${apiPath}`, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(safeTimeoutMs) : undefined,
  });
  const text = await resp.text().catch((err) => {
    logSwallowed('credential-vault:opConnectFetchJson:text', err);
    return '';
  });
  let data: any = null;
  try {
    data = JSON.parse(text || 'null');
  } catch (err) {
    logSwallowed('credential-vault:opConnectFetchJson:json', err);
    data = null;
  }
  if (!resp.ok) {
    const errMsg = data?.message || data?.error || `1Password Connect HTTP ${resp.status}`;
    throw new Error(errMsg);
  }
  return data;
}

export async function listConnectVaults({
  host = '',
  token = '',
  fetchImpl = fetch,
}: { host?: string; token?: string; fetchImpl?: typeof fetch } = {}) {
  const rows = await connectApiFetchJson(host, token, '/v1/vaults', { fetchImpl });
  return (Array.isArray(rows) ? rows : []).map((v: any) => ({
    id: String(v?.id || ''),
    name: String(v?.name || v?.id || 'Vault'),
  }));
}

export async function listConnectItems({
  host = '',
  token = '',
  vaultId = '',
  maxItems = 120,
  fetchImpl = fetch,
}: { host?: string; token?: string; vaultId?: string; maxItems?: number; fetchImpl?: typeof fetch } = {}) {
  const rawLimit = Number(maxItems);
  const itemLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(10_000, Math.trunc(rawLimit)) : 120;
  const vaults = vaultId
    ? [{ id: String(vaultId).trim(), name: String(vaultId).trim() }]
    : await listConnectVaults({ host, token, fetchImpl });
  const itemsOut: Array<{
    id: string;
    title: string;
    category: string;
    vaultId: string;
    vaultName: string;
    allowedOrigins: string[];
  }> = [];
  for (const v of vaults.slice(0, 16)) {
    if (!v.id) continue;
    const rows = await connectApiFetchJson(host, token, `/v1/vaults/${encodeURIComponent(v.id)}/items`, { fetchImpl });
    for (const item of Array.isArray(rows) ? rows : []) {
      const urls: string[] = Array.isArray(item?.urls)
        ? item.urls.map((u: any) => extractOriginSafe(u?.href || '')).filter(Boolean)
        : [];
      itemsOut.push({
        id: String(item?.id || ''),
        title: String(item?.title || 'Untitled Item'),
        category: String(item?.category || ''),
        vaultId: v.id,
        vaultName: v.name,
        allowedOrigins: [...new Set(urls)],
      });
      if (itemsOut.length >= itemLimit) break;
    }
    if (itemsOut.length >= itemLimit) break;
  }
  return itemsOut;
}

export function extractCredentialsFromConnectItem(item: Record<string, any> = {}) {
  const fields = Array.isArray(item?.fields) ? item.fields : [];
  let username = '';
  let password = '';
  let totpSecret = '';
  let totpCode = '';

  for (const f of fields) {
    const purpose = String(f?.purpose || '').toUpperCase();
    const label = String(f?.label || f?.id || '').toLowerCase();
    const type = String(f?.type || '').toUpperCase();
    const val = String(f?.value || '');
    if (!val && !f?.totp) continue;

    const isOtp = type === 'OTP' || purpose === 'OTP' || /otp|totp|one-?time/.test(label);
    if (!username && (purpose === 'USERNAME' || (!isOtp && /^(?:username|user|email|login)$/.test(label)))) {
      username = val;
    } else if (isOtp) {
      if (!totpCode && typeof f?.totp === 'string' && /^\d{6,8}$/.test(f.totp.trim())) {
        totpCode = f.totp.trim();
      } else if (!totpSecret && /^otpauth:/i.test(val)) {
        try {
          const parsed = new URL(val);
          const s = parsed.searchParams.get('secret') || '';
          if (s && isValidBase32TotpSeed(s)) totpSecret = s;
        } catch (err) {
          logSwallowed('credential-vault:extractCredentialsFromConnectItem:otpauth', err);
        }
      } else if (!totpSecret && isValidBase32TotpSeed(val)) {
        totpSecret = val;
      }
    } else if (!password && (purpose === 'PASSWORD' || type === 'CONCEALED' || /password|passphrase/.test(label))) {
      password = val;
    }
  }

  return { username, password, totpSecret, totpCode };
}

export async function resolveConnectItemCredentials({
  host = '',
  token = '',
  vaultId = '',
  itemId = '',
  reference = '',
  fetchImpl = fetch,
}: {
  host?: string;
  token?: string;
  vaultId?: string;
  itemId?: string;
  reference?: string;
  fetchImpl?: typeof fetch;
} = {}) {
  let targetVault = String(vaultId || '').trim();
  let targetItem = String(itemId || '').trim();
  if ((!targetVault || !targetItem) && reference) {
    const parsedRef = parseOpReference(reference);
    if (!parsedRef.valid) throw new Error('Invalid op:// reference.');
    const vaults = await listConnectVaults({ host, token, fetchImpl });
    const matchedVault = vaults.find(v => v.id === parsedRef.vault || v.name.toLowerCase() === parsedRef.vault.toLowerCase());
    if (!matchedVault) throw new Error(`1Password vault "${parsedRef.vault}" not found.`);
    targetVault = matchedVault.id;
    const items = await listConnectItems({ host, token, vaultId: targetVault, maxItems: 5000, fetchImpl });
    const matchedItem = items.find(i => i.id === parsedRef.item || i.title.toLowerCase() === parsedRef.item.toLowerCase());
    if (!matchedItem) throw new Error(`1Password item "${parsedRef.item}" not found in vault.`);
    targetItem = matchedItem.id;
  }
  if (!targetVault || !targetItem || targetVault === '.' || targetVault === '..' || targetItem === '.' || targetItem === '..' || /[\\/]/.test(targetVault) || /[\\/]/.test(targetItem)) {
    throw new Error('Invalid 1Password vault or item identifier.');
  }
  const item = await connectApiFetchJson(
    host,
    token,
    `/v1/vaults/${encodeURIComponent(targetVault)}/items/${encodeURIComponent(targetItem)}`,
    { fetchImpl }
  );
  const creds = extractCredentialsFromConnectItem(item);
  if (!creds.totpCode && creds.totpSecret) {
    const gen = await generateTotpCode(creds.totpSecret);
    creds.totpCode = gen.code;
  }
  return creds;
}
