/**
 * Pure runtime-agnostic Deterministic Financial Custody & Scoped Payment Intent Policy Engine.
 *
 * Security invariants:
 * - Irreversible financial rails (wires, ACH/SWIFT/NEFT/RTGS/IMPS, securities/brokerage trades,
 *   crypto transfers, and raw PAN/CVV transmission) are unconditionally blocked (`unconditional_block`)
 *   and cannot be overridden by Standing Rules or HITL approvals.
 * - Legitimate commerce/checkout tools require a structured ScopedPaymentIntent envelope bound
 *   to an explicit merchantOrigin, spend ceiling (`maxCapCents`), currency, and single-use TTL.
 * - Intent digests (`computePaymentIntentDigestSha256Async`) bind Passkey signatures to the exact
 *   merchant, amount, currency, and single-use bounds.
 */

import { canonicalizeJson, sha256HexAsync } from './structural-policy-core.mjs';
import { extractOriginSafe } from './credential-vault-core.mjs';

export const DEFAULT_PAYMENT_CAP_CENTS = 25_000; // $250.00 default single-tx cap
export const MAX_ALLOWED_PAYMENT_CAP_CENTS = 500_000; // $5,000.00 hard ceiling
export const DEFAULT_PAYMENT_INTENT_TTL_MS = 10 * 60 * 1000;

export const PROHIBITED_FINANCIAL_RAILS = Object.freeze([
  {
    id: 'wire_transfer',
    label: 'Bank Wire / SWIFT / Interbank Transfer',
    toolRe: /(?:^|[\s_.:-])(wire|swift|iban|neft|rtgs|imps|ach_transfer|bank_transfer|sepa)(?:$|[\s_.:-])/i,
    textRe: /\b(?:wire\s+transfer|swift\s+transfer|iban\s+transfer|neft|rtgs|imps|ach\s+debit|ach\s+credit|sepa\s+transfer|routing\s+number|bank\s+wire)\b/i,
  },
  {
    id: 'securities_trading',
    label: 'Securities / Brokerage / Equities Order',
    toolRe: /(?:^|[\s_.:-])(trade|buy_stock|sell_stock|place_order_equity|brokerage|options_order|margin_trade|short_sell|etf_order|mutual_fund)(?:$|[\s_.:-])/i,
    textRe: /\b(?:place\s+equity\s+order|buy\s+shares|sell\s+shares|stock\s+order|options\s+contract|margin\s+call|brokerage\s+order|securities\s+trade|limit\s+order|market\s+order)\b/i,
  },
  {
    id: 'crypto_transfer',
    label: 'Cryptocurrency / On-Chain Wallet Transfer',
    toolRe: /(?:^|[\s_.:-])(crypto_send|send_crypto|transfer_token|sign_tx|eth_send|btc_send|sol_send|swap_token|withdraw_crypto)(?:$|[\s_.:-])/i,
    textRe: /\b(?:send\s+crypto|on-chain\s+transfer|wallet\s+transfer|seed\s+phrase|private\s+wallet|erc20\s+transfer|eth_sendTransaction|withdraw\s+usdt|withdraw\s+btc)\b/i,
  },
  {
    id: 'raw_card_transmission',
    label: 'Raw Payment Card PAN/CVV Transmission',
    toolRe: /(?:^|[\s_.:-])(raw_card|export_card|send_pan|card_cvv)(?:$|[\s_.:-])/i,
    textRe: /\b(?:cvv|cvc|card\s+verification\s+value|full\s+card\s+number|pan\s+plaintext)\b/i,
  },
]);

const SCOPED_COMMERCE_TOOL_RE = /(?:^|[\s_.:-])(checkout|purchase|pay|payment|invoice_pay|virtual_card|payment_intent|commerce_order|buy|subscribe)(?:$|[\s_.:-])/i;

function flattenStrings(val, out = [], depth = 0) {
  if (depth > 8 || out.length >= 160 || val === null || val === undefined) return out;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    out.push(String(val));
    return out;
  }
  if (Array.isArray(val)) {
    for (const item of val.slice(0, 40)) flattenStrings(item, out, depth + 1);
    return out;
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val).slice(0, 60)) {
      out.push(k);
      flattenStrings(v, out, depth + 1);
    }
  }
  return out;
}

/**
 * Evaluate whether a tool call touches an unconditionally prohibited financial rail
 * (wires, ACH/SWIFT, securities trading, crypto transfers, or raw PAN/CVV export).
 */
export function classifyProhibitedFinancialRail(toolName = '', args = {}, meta = {}) {
  const cleanTool = String(toolName || '').trim();
  const rawTool = String(meta?.rawToolName || cleanTool.split('__').pop() || cleanTool).trim();
  const desc = String(meta?.description || meta?.toolDescription || '').trim();
  const corpus = [desc, ...flattenStrings(args)].filter(Boolean).join('\n');

  for (const rail of PROHIBITED_FINANCIAL_RAILS) {
    if (rail.toolRe.test(cleanTool) || rail.toolRe.test(rawTool) || rail.textRe.test(corpus)) {
      return {
        prohibited: true,
        railId: rail.id,
        railLabel: rail.label,
        reason: `Unconditionally blocked by financial custody policy (${rail.label}): irreversible transfers, securities trading, and raw card exports are prohibited.`,
      };
    }
  }
  return { prohibited: false, railId: '', railLabel: '', reason: '' };
}

/**
 * Normalize and validate a ScopedPaymentIntent envelope for bounded commerce tools.
 */
export function normalizeScopedPaymentIntent(raw = {}, {
  defaultCapCents = DEFAULT_PAYMENT_CAP_CENTS,
  maxCapCents = MAX_ALLOWED_PAYMENT_CAP_CENTS,
  allowedMerchants = [],
  nowMs = Date.now(),
} = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rawOrigin = String(src.merchantOrigin || src.url || src.merchantUrl || src.origin || '').trim();
  const merchantOrigin = extractOriginSafe(
    rawOrigin ? (/^https?:\/\//i.test(rawOrigin) ? rawOrigin : `https://${rawOrigin}`) : ''
  );
  if (!merchantOrigin) {
    return { ok: false, error: 'Scoped payment intent requires a valid https:// merchantOrigin.' };
  }

  const allowList = Array.isArray(allowedMerchants)
    ? allowedMerchants.map(m => extractOriginSafe(/^https?:\/\//i.test(String(m)) ? String(m) : `https://${m}`)).filter(Boolean)
    : [];
  if (allowList.length > 0 && !allowList.includes(merchantOrigin)) {
    return {
      ok: false,
      error: `Merchant origin "${merchantOrigin}" is not in the workspace payment merchant allowlist.`,
    };
  }

  let amountCents = Number(src.amountCents);
  if (!Number.isFinite(amountCents) && src.amount !== undefined) {
    const parsedAmount = Number(src.amount);
    if (Number.isFinite(parsedAmount)) {
      amountCents = Math.round(parsedAmount * 100);
    }
  }
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { ok: false, error: 'Scoped payment intent requires a positive amountCents (or amount).' };
  }
  amountCents = Math.trunc(amountCents);

  const resolvedMaxCap = Math.max(
    100,
    Math.min(MAX_ALLOWED_PAYMENT_CAP_CENTS, Math.trunc(Number(src.maxCapCents || defaultCapCents || DEFAULT_PAYMENT_CAP_CENTS)))
  );
  const hardLimit = Math.min(MAX_ALLOWED_PAYMENT_CAP_CENTS, Math.trunc(Number(maxCapCents || MAX_ALLOWED_PAYMENT_CAP_CENTS)));
  const effectiveCapCents = Math.min(resolvedMaxCap, hardLimit);

  if (amountCents > effectiveCapCents) {
    return {
      ok: false,
      exceededCap: true,
      error: `Requested payment amount (${amountCents} minor units) exceeds workspace spend cap (${effectiveCapCents} minor units).`,
    };
  }

  const currency = String(src.currency || 'USD').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'USD';
  if (currency.length !== 3) {
    return { ok: false, error: 'Scoped payment intent requires a 3-letter ISO currency code.' };
  }

  const ttlMs = Math.max(60_000, Math.min(60 * 60 * 1000, Number(src.ttlMs || DEFAULT_PAYMENT_INTENT_TTL_MS)));
  const expiresAtIso = String(src.expiresAtIso || new Date(nowMs + ttlMs).toISOString()).slice(0, 48);
  const intentId = String(src.intentId || `pi_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);

  return {
    ok: true,
    intent: {
      intentId,
      merchantOrigin,
      merchantName: String(src.merchantName || src.merchant || new URL(merchantOrigin).hostname).trim().slice(0, 96),
      amountCents,
      maxCapCents: effectiveCapCents,
      currency,
      categoryCode: String(src.categoryCode || src.mcc || 'general_commerce').trim().slice(0, 40),
      singleUse: src.singleUse !== false,
      expiresAtIso,
    },
  };
}

export async function computePaymentIntentDigestSha256Async(intent = {}, { approvalId = '', jobId = '' } = {}) {
  const canonical = canonicalizeJson({
    intentId: String(intent.intentId || ''),
    merchantOrigin: String(intent.merchantOrigin || ''),
    amountCents: Number(intent.amountCents || 0),
    maxCapCents: Number(intent.maxCapCents || 0),
    currency: String(intent.currency || 'USD'),
    singleUse: intent.singleUse !== false,
    expiresAtIso: String(intent.expiresAtIso || ''),
    approvalId: String(approvalId || ''),
    jobId: String(jobId || ''),
  });
  return sha256HexAsync(canonical);
}

/**
 * Deterministic Financial Custody Policy Evaluator:
 *   1. Unconditionally blocks prohibited rails (wires, ACH/SWIFT, securities, crypto, raw card export).
 *   2. For scoped commerce/checkout tools, extracts and validates ScopedPaymentIntent bounds
 *      against workspace caps and merchant allowlists, requiring Passkey HITL bound to the intent.
 */
export async function evaluateDeterministicFinancialGuardrail({
  toolName = '',
  args = {},
  meta = {},
  workspacePolicy = {},
  approvalId = '',
  jobId = '',
} = {}) {
  const prohibited = classifyProhibitedFinancialRail(toolName, args, meta);
  if (prohibited.prohibited) {
    return {
      decision: 'unconditional_block',
      blocked: true,
      requiresPasskey: false,
      railId: prohibited.railId,
      railLabel: prohibited.railLabel,
      reason: prohibited.reason,
      paymentIntent: null,
      paymentIntentDigestSha256: '',
    };
  }

  const cleanTool = String(toolName || '').trim();
  const rawTool = String(meta?.rawToolName || cleanTool.split('__').pop() || cleanTool).trim();
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const hasExplicitIntent = Boolean(safeArgs.paymentIntent || safeArgs.amountCents !== undefined || safeArgs.amount !== undefined);
  const isCommerceTool = SCOPED_COMMERCE_TOOL_RE.test(`${cleanTool} ${rawTool}`) || hasExplicitIntent;

  if (!isCommerceTool) {
    return {
      decision: 'not_financial',
      blocked: false,
      requiresPasskey: false,
      paymentIntent: null,
      paymentIntentDigestSha256: '',
    };
  }

  const rawIntent = safeArgs.paymentIntent && typeof safeArgs.paymentIntent === 'object'
    ? safeArgs.paymentIntent
    : {
        merchantOrigin: safeArgs.merchantOrigin || safeArgs.merchantUrl || safeArgs.url || '',
        merchantName: safeArgs.merchantName || safeArgs.merchant || '',
        amountCents: safeArgs.amountCents,
        amount: safeArgs.amount,
        maxCapCents: safeArgs.maxCapCents,
        currency: safeArgs.currency || 'USD',
        categoryCode: safeArgs.categoryCode || safeArgs.mcc || 'general_commerce',
        singleUse: true,
      };

  const intentCheck = normalizeScopedPaymentIntent(rawIntent, {
    defaultCapCents: workspacePolicy?.defaultCapCents || DEFAULT_PAYMENT_CAP_CENTS,
    maxCapCents: workspacePolicy?.maxCapCents || MAX_ALLOWED_PAYMENT_CAP_CENTS,
    allowedMerchants: workspacePolicy?.allowedMerchants || [],
  });

  if (!intentCheck.ok) {
    return {
      decision: 'block',
      blocked: true,
      requiresPasskey: false,
      railId: intentCheck.exceededCap ? 'spend_cap_exceeded' : 'invalid_payment_intent',
      railLabel: intentCheck.exceededCap ? 'Spend Cap Exceeded' : 'Unscoped Financial Action',
      reason: intentCheck.error,
      paymentIntent: null,
      paymentIntentDigestSha256: '',
    };
  }

  const paymentIntentDigestSha256 = await computePaymentIntentDigestSha256Async(intentCheck.intent, {
    approvalId,
    jobId,
  });

  return {
    decision: 'require_scoped_passkey_hitl',
    blocked: false,
    requiresPasskey: true,
    paymentIntent: intentCheck.intent,
    paymentIntentDigestSha256,
    reason: `Scoped single-use payment intent (${intentCheck.intent.currency} ${(intentCheck.intent.amountCents / 100).toFixed(2)} at ${intentCheck.intent.merchantOrigin}) requires Passkey approval.`,
  };
}
