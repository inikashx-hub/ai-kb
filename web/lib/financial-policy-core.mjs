/**
 * Deterministic Financial Rail & Scoped Payment Intent Policy Core.
 * Unconditionally blocks prohibited high-risk financial rails (wire/ACH/securities/crypto)
 * and binds commerce checkouts to deterministic spend caps & passkey HITL challenges.
 */

const PROHIBITED_RAIL_PATTERNS = [
  {
    railId: 'wire_transfer',
    label: 'Wire / ACH Bank Transfer',
    re: /(?:^|[^a-z0-9])(wire|swift|iban|ach|sepa|routing_number|bank_transfer|send_wire|initiate_wire)(?:$|[^a-z0-9])/i,
  },
  {
    railId: 'securities_trading',
    label: 'Securities & Brokerage Trading',
    re: /(?:^|[^a-z0-9])(brokerage|equity|stock|option|futures|margin|short_sell|place_order|place_order_equity|trade_order)(?:$|[^a-z0-9])/i,
  },
  {
    railId: 'crypto_transfer',
    label: 'Cryptocurrency / On-Chain Transfer',
    re: /(?:^|[^a-z0-9])(crypto|eth_send|btc_send|erc20|solana|spl_transfer|web3_send|wallet_transfer|seed_phrase)(?:$|[^a-z0-9])/i,
  },
];

const COMMERCE_HINT_RE = /\b(checkout|purchase|buy|order|payment|invoice|subscribe|subscription|cart|pay)\b/i;

function canonicalJson(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

async function sha256HexAsync(text = '') {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

function normalizeOrigin(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

export function normalizeScopedPaymentIntent(
  raw = {},
  { allowedMerchants = [], maxCapCents = 25_000 } = {}
) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const merchantOrigin = normalizeOrigin(
    src.merchantOrigin || src.merchantUrl || src.origin || src.url || ''
  );
  if (!merchantOrigin) {
    return { ok: false, error: 'Scoped payment intent requires a valid merchantOrigin URL.' };
  }
  if (Array.isArray(allowedMerchants) && allowedMerchants.length > 0) {
    const normAllowed = allowedMerchants.map(normalizeOrigin).filter(Boolean);
    if (normAllowed.length > 0 && !normAllowed.includes(merchantOrigin)) {
      return { ok: false, error: `Merchant origin "${merchantOrigin}" is not allowlisted.` };
    }
  }

  let amountCents = Number(src.amountCents);
  if (!Number.isFinite(amountCents) && Number.isFinite(Number(src.amount))) {
    amountCents = Math.round(Number(src.amount) * 100);
  }
  amountCents = Math.trunc(amountCents || 0);
  if (amountCents <= 0) {
    return { ok: false, error: 'Payment amountCents must be greater than zero.' };
  }

  const effectiveMaxCap = Math.max(100, Math.trunc(Number(src.maxCapCents ?? maxCapCents) || 25_000));
  if (amountCents > effectiveMaxCap) {
    return {
      ok: false,
      exceededCap: true,
      error: `Payment amount (${amountCents} cents) exceeds scoped maxCapCents (${effectiveMaxCap}).`,
    };
  }

  const currency = String(src.currency || 'USD').trim().toUpperCase().slice(0, 6) || 'USD';
  const ttlMs = Math.max(60_000, Math.min(3_600_000, Number(src.ttlMs) || 10 * 60_000));
  const expiresAtIso = String(src.expiresAtIso || new Date(Date.now() + ttlMs).toISOString());
  const intentId = String(src.intentId || `pi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 80);

  return {
    ok: true,
    intent: {
      intentId,
      merchantOrigin,
      amountCents,
      maxCapCents: effectiveMaxCap,
      currency,
      singleUse: src.singleUse !== false,
      expiresAtIso,
      description: String(src.description || src.item || '').slice(0, 200),
    },
  };
}

export async function evaluateDeterministicFinancialGuardrail({
  toolName = '',
  args = {},
  workspacePolicy = {},
  approvalId = '',
  jobId = '',
} = {}) {
  const safeName = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' ? args : {};
  const haystack = `${safeName} ${Object.keys(safeArgs).join(' ')} ${String(safeArgs.rail || '')} ${String(safeArgs.action || '')}`;

  for (const rail of PROHIBITED_RAIL_PATTERNS) {
    if (rail.re.test(haystack)) {
      return {
        decision: 'unconditional_block',
        blocked: true,
        hardBlocked: true,
        railId: rail.railId,
        reason: `${rail.label} is unconditionally blocked by deterministic custody policy.`,
      };
    }
  }

  const isCommerce =
    COMMERCE_HINT_RE.test(safeName) ||
    Boolean(safeArgs.merchantOrigin || safeArgs.amountCents !== undefined || safeArgs.paymentIntent);

  if (!isCommerce) {
    return {
      decision: 'allow',
      blocked: false,
      requiresPasskey: false,
    };
  }

  const maxCapCents = Number(workspacePolicy?.maxCapCents ?? workspacePolicy?.defaultCapCents ?? 25_000);
  const rawIntent = safeArgs.paymentIntent && typeof safeArgs.paymentIntent === 'object'
    ? safeArgs.paymentIntent
    : {
        merchantOrigin: safeArgs.merchantOrigin || safeArgs.url || safeArgs.origin || '',
        amountCents: safeArgs.amountCents ?? safeArgs.amount,
        currency: safeArgs.currency || 'USD',
        description: safeArgs.description || safeArgs.item || safeName,
        maxCapCents,
      };

  const norm = normalizeScopedPaymentIntent(rawIntent, {
    allowedMerchants: workspacePolicy?.allowedMerchants || [],
    maxCapCents,
  });
  if (!norm.ok) {
    return {
      decision: 'block',
      blocked: true,
      railId: norm.exceededCap ? 'spend_cap_exceeded' : 'invalid_payment_intent',
      reason: norm.error,
    };
  }

  const digest = await sha256HexAsync(
    canonicalJson({
      toolName: safeName,
      paymentIntent: norm.intent,
      approvalId: String(approvalId || ''),
      jobId: String(jobId || ''),
    })
  );

  return {
    decision: 'require_scoped_passkey_hitl',
    blocked: false,
    requiresApproval: true,
    requiresPasskey: true,
    railId: 'scoped_commerce_intent',
    paymentIntent: norm.intent,
    paymentIntentDigestSha256: digest,
  };
}
