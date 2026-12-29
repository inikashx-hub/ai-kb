/**
 * Self-Healing Tool Micro-Loops (arXiv:2606.01416 & arXiv:2603.13404)
 *
 * Provides bounded, deterministic in-loop failure classification, schema-driven
 * argument repair, connector schema-drift circuit breaking, and compact
 * schema-first diagnostic envelopes while strictly honoring security boundaries
 * (Progent, RAC, DLP, CaMeL, auth errors, and write-tool non-idempotency).
 */

import { logSwallowed } from '../error-log.js';

export const SELF_HEALING_VERSION = 1;
export const DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD = 3;
export const DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL = 2;
export const DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN = 6;
export const DEFAULT_MAX_REPAIR_TOKEN_BUDGET = 1200;
export const DEFAULT_REPAIR_BACKOFF_MS = 200;

export type SelfHealingCategory =
  | 'security_blocked'
  | 'auth_error'
  | 'schema_drift'
  | 'transient_timeout'
  | 'rate_limit'
  | 'malformed_args'
  | 'execution_error';

export type SelfHealingTerminalState = 'blocked' | 'exhausted' | 'healed' | 'repair';

export interface SelfHealingPersistedState {
  version: number;
  attemptsByCall: Record<string, number>;
  totalAttempts: number;
  repairTokensUsed: number;
  driftCountsByConnector: Record<string, number>;
  circuitBrokenConnectors: string[];
  stats: {
    detectedCount: number;
    healedCount: number;
    argRepairsCount: number;
    schemaDriftRepairsCount: number;
    transientRetriesCount: number;
    exhaustedCount: number;
    securityBlockedCount: number;
    replanningAvoidedCount: number;
    circuitBrokenCount: number;
    repairTokensUsed: number;
    budgetRemainingTokens: number;
  };
}

export interface JsonSchemaProperty {
  type?: string;
  items?: JsonSchemaProperty;
  enum?: unknown[];
  default?: unknown;
  description?: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

export interface JsonSchemaLike extends JsonSchemaProperty {
  parameters?: JsonSchemaProperty;
}

export interface ToolFailureDiagnostic {
  category: SelfHealingCategory;
  healable: boolean;
  terminalState: SelfHealingTerminalState;
  reason: string;
  compactError: string;
  httpStatus: number;
  accessLevel: 'read' | 'write';
}

export interface ToolRepairResult {
  valid: boolean;
  repaired: boolean;
  argsChanged: boolean;
  args: Record<string, unknown>;
  changes: string[];
  missingRequired: string[];
  invalidFields: string[];
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function clampStr(val: unknown = '', maxLen = 280): string {
  return String(val ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractErrorText(resultObj: unknown): string {
  if (!resultObj) return '';
  if (typeof resultObj === 'string') return resultObj;
  const rec = asRecord(resultObj);
  if (rec) {
    const stringifyValue = (v: unknown): string => {
      if (typeof v === 'string') return v.trim();
      if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      if (typeof v === 'object' && v !== null) {
        try {
          return JSON.stringify(v);
        } catch {
          return String(v);
        }
      }
      return String(v || '');
    };
    const parts = [rec.error, rec.message, rec.reason, rec.code, rec.details, rec.stderr]
      .filter((v) => v !== undefined && v !== null && stringifyValue(v) !== '')
      .map(stringifyValue);
    return parts.join(' | ');
  }
  return String(resultObj);
}

function extractHttpStatus(resultObj: unknown, errText = ''): number {
  const rec = asRecord(resultObj);
  const errRec = asRecord(rec?.error);
  const direct = Number(
    rec?.httpStatus ?? rec?.status ?? rec?.statusCode ?? errRec?.status ?? errRec?.statusCode ?? errRec?.code ?? 0
  );
  if (Number.isFinite(direct) && direct >= 100 && direct <= 599) return Math.round(direct);
  const m = String(errText || '').match(/\b(400|401|403|404|408|409|422|429|500|502|503|504)\b/);
  return m ? Number(m[1]) : 0;
}

export function isToolFailureResult(resultObj: unknown): boolean {
  if (resultObj === null || resultObj === undefined) return false;
  if (typeof resultObj === 'string') {
    return /^(?:error|failed|denied|blocked)[:\s]/i.test(resultObj.trim());
  }
  const rec = asRecord(resultObj);
  if (!rec) return false;
  if (
    rec.error ||
    rec.ok === false ||
    rec.denied ||
    rec.progentBlocked ||
    rec.racBlocked ||
    rec.dlpBlocked ||
    rec.camelBlocked ||
    rec.ifcBlocked ||
    rec.takeoverRequired ||
    rec.authExpired ||
    rec.hardBlocked
  ) {
    return true;
  }
  const status = Number(rec.httpStatus ?? rec.status ?? rec.statusCode ?? 0);
  return Number.isFinite(status) && status >= 400;
}

function toCamelCaseKey(key: string): string {
  return String(key || '').replace(/[_-]+([a-zA-Z0-9])/g, (_m, ch) => String(ch).toUpperCase());
}

function toSnakeCaseKey(key: string): string {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

function normalizeSchemaObject(schema: JsonSchemaLike | null | undefined): {
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  additionalProperties: boolean;
} {
  const root = schema?.parameters && typeof schema.parameters === 'object' ? schema.parameters : schema;
  if (!root || typeof root !== 'object') {
    return { properties: {}, required: [], additionalProperties: true };
  }
  const properties =
    root.properties && typeof root.properties === 'object' && !Array.isArray(root.properties)
      ? root.properties
      : {};
  const required = Array.isArray(root.required) ? root.required.map((r) => String(r)) : [];
  const additionalProperties = root.additionalProperties !== false;
  return { properties, required, additionalProperties };
}

export function classifyToolFailureDiagnostic({
  toolName = '',
  args = {},
  result = {},
  schema: _schema = null,
  accessLevel = 'read',
}: {
  toolName?: string;
  args?: unknown;
  result?: unknown;
  schema?: JsonSchemaLike | null;
  accessLevel?: 'read' | 'write' | string;
} = {}): ToolFailureDiagnostic {
  const errStr = extractErrorText(result);
  const httpStatus = extractHttpStatus(result, errStr);
  const resultRec = asRecord(result);
  const level: 'read' | 'write' = accessLevel === 'write' ? 'write' : 'read';
  const compactError = clampStr(errStr || `Tool ${toolName || 'unknown'} failed`, 280);

  // 1. Security/Policy blocks are strictly terminal & never healable
  const isSecurityBlock = Boolean(
    resultRec?.progentBlocked ||
      resultRec?.racBlocked ||
      resultRec?.dlpBlocked ||
      resultRec?.camelBlocked ||
      resultRec?.ifcBlocked ||
      resultRec?.denied ||
      resultRec?.takeoverRequired ||
      resultRec?.hardBlocked ||
      /\b(?:progent|rac lineage|dlp|camel|hard[-_\s]?blocked|security[-_\s]?block|policy[-_\s]?block)\b/i.test(errStr)
  );
  if (isSecurityBlock) {
    return {
      category: 'security_blocked',
      healable: false,
      terminalState: 'blocked',
      reason: 'security_policy_blocked',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  // 2. Auth errors (401/403) are never auto-retried
  const isAuthError = Boolean(
    resultRec?.authExpired ||
      httpStatus === 401 ||
      httpStatus === 403 ||
      /\b(?:401|403|unauthorized|forbidden|token expired|invalid[_\s]?token|re-?authenticate)\b/i.test(errStr)
  );
  if (isAuthError) {
    return {
      category: 'auth_error',
      healable: false,
      terminalState: 'exhausted',
      reason: 'auth_or_permission_required',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  // 3. Schema drift detection
  const isSchemaDrift = Boolean(
    resultRec?.schemaDrift ||
      /schema[_\s-]?drift|unknown field|additional properties|unexpected property|unrecognized key|deprecated field|unknown parameter|no longer supported/i.test(
        errStr
      )
  );
  if (isSchemaDrift) {
    const canRetry = level === 'read';
    return {
      category: 'schema_drift',
      healable: canRetry,
      terminalState: canRetry ? 'repair' : 'exhausted',
      reason: canRetry ? 'connector_schema_drift' : 'write_tool_no_auto_retry',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  // 4. Rate limit & transient timeouts (healable ONLY on read tools, NEVER auto-retried on write tools)
  const isRateLimit =
    httpStatus === 429 || /429|rate[_\s-]?limit|too many requests|quota[_\s-]?(?:exceeded|exhausted)/i.test(errStr);
  if (isRateLimit) {
    const canRetry = level === 'read';
    return {
      category: 'rate_limit',
      healable: canRetry,
      terminalState: canRetry ? 'repair' : 'exhausted',
      reason: canRetry ? 'read_rate_limit_backoff' : 'write_tool_no_auto_retry',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  const isTransientTimeout =
    httpStatus === 408 ||
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    /502|503|504|timeout|timed out|service unavailable|gateway timeout|econnreset|etimedout|socket hang up/i.test(errStr);
  if (isTransientTimeout) {
    const canRetry = level === 'read';
    return {
      category: 'transient_timeout',
      healable: canRetry,
      terminalState: canRetry ? 'repair' : 'exhausted',
      reason: canRetry ? 'read_transient_timeout_backoff' : 'write_tool_no_auto_retry',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  // 5. Malformed args / validation errors (healable ONLY on read tools, NEVER auto-retried on write tools)
  const isMalformed =
    typeof args === 'string' ||
    httpStatus === 400 ||
    httpStatus === 422 ||
    /\b(?:400|422|bad request|validation(?: error| failed)?|invalid parameter|invalid argument|invalid args|invalid input|missing required|must be (?:a|an|integer|number|string|boolean|array|object)|expected (?:integer|number|string|boolean|array|object|type)|type error|schema(?: mismatch| validation| error| violation))\b/i.test(
      errStr
    );

  if (isMalformed) {
    const canRetry = level === 'read';
    return {
      category: 'malformed_args',
      healable: canRetry,
      terminalState: canRetry ? 'repair' : 'exhausted',
      reason: canRetry ? 'schema_arg_validation_failed' : 'write_tool_no_auto_retry',
      compactError,
      httpStatus,
      accessLevel: level,
    };
  }

  return {
    category: 'execution_error',
    healable: false,
    terminalState: 'exhausted',
    reason: 'non_healable_execution_error',
    compactError,
    httpStatus,
    accessLevel: level,
  };
}

function coerceValueToPropertySchema(
  val: unknown,
  propSchema: JsonSchemaProperty | null | undefined,
  key: string,
  changes: string[]
): unknown {
  if (!propSchema || typeof propSchema !== 'object') return val;
  const rawType = String(propSchema.type || '').trim().toLowerCase();
  let nextVal: unknown = val;

  if (rawType === 'integer' || rawType === 'number') {
    if (typeof nextVal === 'string' && nextVal.trim() !== '') {
      const parsed = Number(nextVal.trim());
      if (Number.isFinite(parsed)) {
        nextVal = rawType === 'integer' ? Math.round(parsed) : parsed;
        changes.push(`coerced_${rawType}:${key}`);
      }
    } else if (typeof nextVal === 'number' && rawType === 'integer' && !Number.isInteger(nextVal)) {
      nextVal = Math.round(nextVal);
      changes.push(`rounded_integer:${key}`);
    }
  } else if (rawType === 'boolean') {
    if (typeof nextVal === 'string') {
      const low = nextVal.trim().toLowerCase();
      if (low === 'true') {
        nextVal = true;
        changes.push(`coerced_boolean:${key}`);
      } else if (low === 'false') {
        nextVal = false;
        changes.push(`coerced_boolean:${key}`);
      }
    }
  } else if (rawType === 'array') {
    if (typeof nextVal === 'string') {
      const trimmed = nextVal.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsedArr: unknown = JSON.parse(trimmed);
          if (Array.isArray(parsedArr)) {
            nextVal = parsedArr;
            changes.push(`parsed_array_json:${key}`);
          }
        } catch (err) {
          logSwallowed('self-healing:parseArrayJson', err);
        }
      }
    }
    if (Array.isArray(nextVal) && propSchema.items) {
      nextVal = nextVal.map((item, idx) =>
        coerceValueToPropertySchema(item, propSchema.items, `${key}[${idx}]`, changes)
      );
    }
  } else if (rawType === 'object') {
    if (typeof nextVal === 'string') {
      const trimmed = nextVal.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsedObj: unknown = JSON.parse(trimmed);
          if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
            nextVal = parsedObj;
            changes.push(`parsed_object_json:${key}`);
          }
        } catch (err) {
          logSwallowed('self-healing:parseObjectJson', err);
        }
      }
    }
    if (
      nextVal &&
      typeof nextVal === 'object' &&
      !Array.isArray(nextVal) &&
      propSchema.properties &&
      typeof propSchema.properties === 'object'
    ) {
      const nestedRec: Record<string, unknown> = {};
      for (const [subKey, subVal] of Object.entries(nextVal as Record<string, unknown>)) {
        if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') {
          changes.push(`stripped_unsafe_key:${key}.${subKey}`);
          continue;
        }
        nestedRec[subKey] = subVal;
      }
      for (const [subKey, subSchema] of Object.entries(propSchema.properties)) {
        if (subKey === '__proto__' || subKey === 'constructor' || subKey === 'prototype') continue;
        if (Object.prototype.hasOwnProperty.call(nestedRec, subKey) && subSchema) {
          nestedRec[subKey] = coerceValueToPropertySchema(
            nestedRec[subKey],
            subSchema,
            `${key}.${subKey}`,
            changes
          );
        }
      }
      nextVal = nestedRec;
    }
  } else if (rawType === 'string') {
    if (nextVal !== null && nextVal !== undefined && typeof nextVal !== 'string' && typeof nextVal !== 'object') {
      nextVal = String(nextVal);
      changes.push(`coerced_string:${key}`);
    }
  }

  // Canonicalize enum case (and untyped stringified number/boolean enum literals)
  if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0 && typeof nextVal === 'string') {
    if (!propSchema.enum.includes(nextVal)) {
      const trimmed = nextVal.trim();
      const low = trimmed.toLowerCase();
      const strMatch = propSchema.enum.find((e) => typeof e === 'string' && e.trim().toLowerCase() === low);
      if (strMatch !== undefined) {
        nextVal = strMatch;
        changes.push(`canonicalized_enum:${key}`);
      } else if (!rawType) {
        if ((low === 'true' || low === 'false') && propSchema.enum.includes(low === 'true')) {
          nextVal = low === 'true';
          changes.push(`canonicalized_enum:${key}`);
        } else if (trimmed !== '') {
          const parsed = Number(trimmed);
          if (Number.isFinite(parsed) && propSchema.enum.includes(parsed)) {
            nextVal = parsed;
            changes.push(`canonicalized_enum:${key}`);
          }
        }
      }
    }
  }

  return nextVal;
}

function matchesSchemaType(val: unknown, propSchema: JsonSchemaProperty | null | undefined, depth = 0): boolean {
  if (!propSchema || typeof propSchema !== 'object' || depth > 8) return true;
  const rawType = String(propSchema.type || '').trim().toLowerCase();
  if (rawType === 'string' && typeof val !== 'string') return false;
  if (rawType === 'integer' && (typeof val !== 'number' || !Number.isInteger(val))) return false;
  if (rawType === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) return false;
  if (rawType === 'boolean' && typeof val !== 'boolean') return false;
  if (rawType === 'array') {
    if (!Array.isArray(val)) return false;
    if (propSchema.items && typeof propSchema.items === 'object') {
      for (const item of val) {
        if (!matchesSchemaType(item, propSchema.items, depth + 1)) return false;
      }
    }
  }
  if (rawType === 'object') {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const rec = val as Record<string, unknown>;
    if (Array.isArray(propSchema.required)) {
      for (const rk of propSchema.required) {
        if (rec[rk] === undefined || rec[rk] === null) return false;
      }
    }
    if (propSchema.properties && typeof propSchema.properties === 'object') {
      for (const [pk, ps] of Object.entries(propSchema.properties)) {
        if (Object.prototype.hasOwnProperty.call(rec, pk) && ps) {
          if (!matchesSchemaType(rec[pk], ps, depth + 1)) return false;
        }
      }
    }
  }
  if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0 && !propSchema.enum.includes(val)) {
    return false;
  }
  return true;
}

function cloneDefaultValue(val: unknown): unknown {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(cloneDefaultValue);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = cloneDefaultValue(v);
  }
  return out;
}

export function repairToolArgumentsFromSchema({
  toolName: _toolName = '',
  args = {},
  schema = null,
  diagnostic: _diagnostic = null,
  allowStripUnknown = true,
}: {
  toolName?: string;
  args?: unknown;
  schema?: JsonSchemaLike | null;
  diagnostic?: Partial<ToolFailureDiagnostic> | null;
  allowStripUnknown?: boolean;
} = {}): ToolRepairResult {
  const changes: string[] = [];
  let workingArgs: Record<string, unknown> = {};
  let parsedFromString = false;
  let stringParseFailed = false;

  if (typeof args === 'string') {
    const trimmed = args.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        const parsedRec = asRecord(parsed);
        if (parsedRec) {
          workingArgs = { ...parsedRec };
          parsedFromString = true;
          changes.push('parsed_stringified_json_args');
        } else {
          stringParseFailed = true;
        }
      } catch (err) {
        logSwallowed('self-healing:parseArgsJson', err);
        workingArgs = {};
        stringParseFailed = true;
      }
    } else if (trimmed !== '') {
      stringParseFailed = true;
    }
  } else if (args !== null && args !== undefined) {
    const argsRec = asRecord(args);
    if (argsRec) {
      workingArgs = { ...argsRec };
    } else {
      stringParseFailed = true;
    }
  }

  const { properties, required, additionalProperties } = normalizeSchemaObject(schema);
  const propKeys = Object.keys(properties);
  const propMapLower = new Map<string, string>();
  const propMapCamel = new Map<string, string>();
  const propMapSnake = new Map<string, string>();

  for (const pk of propKeys) {
    propMapLower.set(pk.toLowerCase(), pk);
    propMapCamel.set(toCamelCaseKey(pk).toLowerCase(), pk);
    propMapSnake.set(toSnakeCaseKey(pk), pk);
  }

  const nextArgs: Record<string, unknown> = {};
  const stripUnknown = allowStripUnknown || additionalProperties === false;

  for (const [rawKey, rawVal] of Object.entries(workingArgs)) {
    if (rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') {
      changes.push(`stripped_unsafe_key:${rawKey}`);
      continue;
    }
    let targetKey = rawKey;
    if (propKeys.length > 0 && !Object.prototype.hasOwnProperty.call(properties, rawKey)) {
      const matched =
        propMapLower.get(rawKey.toLowerCase()) ||
        propMapCamel.get(toCamelCaseKey(rawKey).toLowerCase()) ||
        propMapSnake.get(toSnakeCaseKey(rawKey));
      if (matched) {
        if (
          matched !== rawKey &&
          (Object.prototype.hasOwnProperty.call(workingArgs, matched) ||
            Object.prototype.hasOwnProperty.call(nextArgs, matched))
        ) {
          changes.push(`dropped_conflicting_alias:${rawKey}->${matched}`);
          continue;
        }
        targetKey = matched;
        changes.push(`aliased_key:${rawKey}->${matched}`);
      } else if (stripUnknown) {
        changes.push(`stripped_unknown:${rawKey}`);
        continue;
      }
    }

    if (targetKey === '__proto__' || targetKey === 'constructor' || targetKey === 'prototype') {
      changes.push(`stripped_unsafe_key:${targetKey}`);
      continue;
    }
    const propSchema = properties[targetKey];
    const coerced = propSchema ? coerceValueToPropertySchema(rawVal, propSchema, targetKey, changes) : rawVal;
    nextArgs[targetKey] = coerced;
  }

  const requiresNonEmptyString = (ps: JsonSchemaProperty | undefined) =>
    !ps ||
    String(ps.type || '').trim().toLowerCase() !== 'string' ||
    Number(ps.minLength || 0) > 0 ||
    (Array.isArray(ps.enum) && ps.enum.length > 0);

  // Backfill default values from schema
  for (const pk of propKeys) {
    const propSchema = properties[pk];
    if (
      propSchema &&
      propSchema.default !== undefined &&
      (nextArgs[pk] === undefined ||
        nextArgs[pk] === null ||
        (nextArgs[pk] === '' && requiresNonEmptyString(propSchema)))
    ) {
      nextArgs[pk] = cloneDefaultValue(propSchema.default);
      changes.push(`backfilled_default:${pk}`);
    }
  }

  const missingRequired: string[] = [];
  for (const reqKey of required) {
    const v = nextArgs[reqKey];
    if (v === undefined || v === null || (v === '' && requiresNonEmptyString(properties[reqKey]))) {
      missingRequired.push(reqKey);
    }
  }

  const invalidFields: string[] = [];
  for (const [k, v] of Object.entries(nextArgs)) {
    const propSchema = properties[k];
    if (propSchema && !matchesSchemaType(v, propSchema)) {
      invalidFields.push(k);
    }
  }

  let argsChanged = parsedFromString || changes.length > 0;
  if (!argsChanged) {
    try {
      argsChanged = JSON.stringify(args ?? {}) !== JSON.stringify(nextArgs);
    } catch (err) {
      logSwallowed('self-healing:stringifyArgsDiff', err);
      argsChanged = true;
    }
  }

  if (stringParseFailed) {
    invalidFields.push('$root');
  }

  const valid = !stringParseFailed && missingRequired.length === 0 && invalidFields.length === 0;
  const repaired = valid && argsChanged;

  return {
    valid,
    repaired,
    argsChanged,
    args: nextArgs,
    changes,
    missingRequired,
    invalidFields,
  };
}

export function estimateDiagnosticTokens({
  toolName = '',
  args = {},
  err = '',
  schema = null,
}: {
  toolName?: string;
  args?: unknown;
  err?: string;
  schema?: JsonSchemaLike | null;
} = {}): number {
  let len = String(toolName || '').length + String(err || '').length;
  try {
    len += JSON.stringify(args ?? {}).length;
  } catch (err) {
    logSwallowed('self-healing:estimateArgsTokens', err);
    len += 64;
  }
  if (schema) {
    try {
      len += Math.min(600, JSON.stringify(schema).length);
    } catch (err) {
      logSwallowed('self-healing:estimateSchemaTokens', err);
      len += 64;
    }
  }
  return Math.max(16, Math.ceil(len / 4));
}

export function buildSchemaFirstDiagnosticEnvelope({
  toolName = '',
  args = {},
  schema = null,
  diagnostic = null,
  repairResult = null,
  attempts = 0,
  state = 'exhausted',
  budgetRemainingTokens = 0,
  connectorId = '',
}: {
  toolName?: string;
  args?: unknown;
  schema?: JsonSchemaLike | null;
  diagnostic?: Partial<ToolFailureDiagnostic> | null;
  repairResult?: Partial<ToolRepairResult> | null;
  attempts?: number;
  state?: SelfHealingTerminalState | string;
  budgetRemainingTokens?: number;
  connectorId?: string;
} = {}) {
  const { properties, required } = normalizeSchemaObject(schema);
  const reqSet = new Set(required);
  const argsRec = asRecord(args);

  const allPropEntries = Object.entries(properties);
  const truncatedPropertyCount = Math.max(0, allPropEntries.length - 16);
  const expectedProperties = allPropEntries
    .slice(0, 16)
    .map(([name, prop]) => ({
      name,
      type: String(prop?.type || 'any').toLowerCase(),
      required: reqSet.has(name),
      ...(Array.isArray(prop?.enum)
        ? {
            enum: prop.enum.slice(0, 8),
            ...(prop.enum.length > 8 ? { truncatedEnumCount: prop.enum.length - 8 } : {}),
          }
        : {}),
      ...(prop?.description ? { description: clampStr(prop.description, 100) } : {}),
    }));

  const requiresNonEmptyString = (ps: JsonSchemaProperty | undefined) =>
    !ps ||
    String(ps.type || '').trim().toLowerCase() !== 'string' ||
    Number(ps.minLength || 0) > 0 ||
    (Array.isArray(ps.enum) && ps.enum.length > 0);
  const missingRequired: string[] = Array.isArray(repairResult?.missingRequired)
    ? repairResult.missingRequired
    : required.filter((r) => {
        if (!argsRec) return true;
        const v = argsRec[r];
        return v === undefined || v === null || (v === '' && requiresNonEmptyString(properties[r]));
      });

  const category = String(diagnostic?.category || 'execution_error');
  let nextActionHint = '';
  if (state === 'blocked' || category === 'security_blocked') {
    nextActionHint = `Action blocked by security policy (${diagnostic?.reason || 'policy_guard'}). Do not retry; ask the user or choose a permitted read-only alternative.`;
  } else if (category === 'auth_error') {
    nextActionHint = `Authentication required for ${connectorId || toolName}. Inform the user to reconnect or re-authorize credentials.`;
  } else if (category === 'schema_drift') {
    nextActionHint = `Connector schema drifted on ${toolName}. Align arguments strictly with expectedProperties or refresh connector tools.`;
  } else if (missingRequired.length > 0) {
    nextActionHint = `Provide missing required parameters (${missingRequired.join(', ')}) matching expectedProperties before calling ${toolName}.`;
  } else if (category === 'transient_timeout' || category === 'rate_limit') {
    nextActionHint = `Transient failure on ${toolName}. Retry safely only if read-only, or inform user of temporary upstream unavailability.`;
  } else {
    nextActionHint = `Fix ${toolName} argument types to match expectedProperties and retry with corrected parameters.`;
  }

  return {
    version: SELF_HEALING_VERSION,
    toolName: String(toolName || ''),
    connectorId: String(connectorId || ''),
    state: String(state || 'exhausted'),
    category,
    reason: String(diagnostic?.reason || ''),
    compactError: clampStr(diagnostic?.compactError || 'Tool call failed', 240),
    attempts: Math.max(0, Math.round(Number(attempts) || 0)),
    budgetRemainingTokens: Math.max(0, Math.round(Number(budgetRemainingTokens) || 0)),
    missingRequired,
    expectedProperties,
    truncatedPropertyCount,
    nextActionHint: clampStr(nextActionHint, 240),
  };
}

export function normalizeSelfHealingState(raw: unknown = null): SelfHealingPersistedState {
  const src = asRecord(raw) ?? {};
  const rawStats = asRecord(src.stats) ?? {};

  const attemptsByCall: Record<string, number> = {};
  const rawAttempts = asRecord(src.attemptsByCall);
  if (rawAttempts) {
    for (const [k, v] of Object.entries(rawAttempts).slice(-64)) {
      const cleanKey = clampStr(k, 80);
      if (cleanKey) attemptsByCall[cleanKey] = Math.max(0, Math.round(Number(v) || 0));
    }
  }

  const driftCountsByConnector: Record<string, number> = {};
  const rawDrifts = asRecord(src.driftCountsByConnector);
  if (rawDrifts) {
    for (const [k, v] of Object.entries(rawDrifts).slice(-32)) {
      const cleanKey = clampStr(k, 64);
      if (cleanKey) driftCountsByConnector[cleanKey] = Math.max(0, Math.round(Number(v) || 0));
    }
  }

  const circuitBrokenConnectors: string[] = Array.from(
    new Set<string>(
      (Array.isArray(src.circuitBrokenConnectors) ? src.circuitBrokenConnectors : [])
        .map((c: unknown): string => clampStr(c, 64))
        .filter((c: string): c is string => Boolean(c))
    )
  ).slice(0, 32);

  const repairTokensUsed = Math.max(0, Math.round(Number(src.repairTokensUsed ?? rawStats.repairTokensUsed) || 0));

  return {
    version: SELF_HEALING_VERSION,
    attemptsByCall,
    totalAttempts: Math.max(0, Math.round(Number(src.totalAttempts) || 0)),
    repairTokensUsed,
    driftCountsByConnector,
    circuitBrokenConnectors,
    stats: {
      detectedCount: Math.max(0, Math.round(Number(rawStats.detectedCount) || 0)),
      healedCount: Math.max(0, Math.round(Number(rawStats.healedCount) || 0)),
      argRepairsCount: Math.max(0, Math.round(Number(rawStats.argRepairsCount) || 0)),
      schemaDriftRepairsCount: Math.max(0, Math.round(Number(rawStats.schemaDriftRepairsCount) || 0)),
      transientRetriesCount: Math.max(0, Math.round(Number(rawStats.transientRetriesCount) || 0)),
      exhaustedCount: Math.max(0, Math.round(Number(rawStats.exhaustedCount) || 0)),
      securityBlockedCount: Math.max(0, Math.round(Number(rawStats.securityBlockedCount) || 0)),
      replanningAvoidedCount: Math.max(0, Math.round(Number(rawStats.replanningAvoidedCount) || 0)),
      circuitBrokenCount: Math.max(
        circuitBrokenConnectors.length,
        Math.round(Number(rawStats.circuitBrokenCount) || 0)
      ),
      repairTokensUsed,
      budgetRemainingTokens: Math.max(0, Math.round(Number(rawStats.budgetRemainingTokens) || 0)),
    },
  };
}

export function createSelfHealingController({
  maxAttemptsPerCall = DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL,
  maxAttemptsPerRun = DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN,
  maxRepairTokenBudget = DEFAULT_MAX_REPAIR_TOKEN_BUDGET,
  backoffMs = DEFAULT_REPAIR_BACKOFF_MS,
  connectorDriftCircuitThreshold = DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD,
  initialState = null,
}: {
  maxAttemptsPerCall?: number;
  maxAttemptsPerRun?: number;
  maxRepairTokenBudget?: number;
  backoffMs?: number;
  connectorDriftCircuitThreshold?: number;
  initialState?: Partial<SelfHealingPersistedState> | Record<string, unknown> | null;
} = {}) {
  const parseOptionNum = (val: unknown): number => {
    if (typeof val === 'number') return val;
    if (typeof val === 'string' && val.trim() !== '') return Number(val);
    return NaN;
  };
  const rawPerCall = parseOptionNum(maxAttemptsPerCall);
  const perCallCap = Number.isFinite(rawPerCall)
    ? Math.max(0, Math.min(5, Math.round(rawPerCall)))
    : DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL;
  const rawPerRun = parseOptionNum(maxAttemptsPerRun);
  const perRunCap = Number.isFinite(rawPerRun)
    ? Math.max(0, Math.min(20, Math.round(rawPerRun)))
    : DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN;
  const rawTokenBudget = parseOptionNum(maxRepairTokenBudget);
  const tokenBudget = Number.isFinite(rawTokenBudget)
    ? Math.max(0, Math.round(rawTokenBudget))
    : DEFAULT_MAX_REPAIR_TOKEN_BUDGET;
  const rawBackoff = parseOptionNum(backoffMs);
  const baseBackoffMs = Number.isFinite(rawBackoff)
    ? Math.max(0, Math.min(2000, Math.round(rawBackoff)))
    : DEFAULT_REPAIR_BACKOFF_MS;
  const rawDrift = parseOptionNum(connectorDriftCircuitThreshold);
  const driftThreshold = Number.isFinite(rawDrift)
    ? Math.max(1, Math.min(10, Math.round(rawDrift)))
    : DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD;

  const state = normalizeSelfHealingState(initialState);
  state.stats.budgetRemainingTokens = Math.max(0, tokenBudget - state.repairTokensUsed);

  const syncRemaining = () => {
    state.stats.repairTokensUsed = state.repairTokensUsed;
    state.stats.budgetRemainingTokens = Math.max(0, tokenBudget - state.repairTokensUsed);
  };

  return {
    canAttemptHeal({
      callKey = '',
      connectorId = '',
      category = 'malformed_args',
      estimatedTokens = 0,
    }: {
      callKey?: string;
      connectorId?: string;
      category?: string;
      estimatedTokens?: number;
    } = {}) {
      syncRemaining();
      const budgetRemainingTokens = state.stats.budgetRemainingTokens;
      const key = String(callKey || 'default');
      const conn = String(connectorId || '').trim();
      const callAttempts = state.attemptsByCall[key] || 0;
      const est = Math.max(0, Math.round(Number(estimatedTokens) || 0));

      if (category === 'security_blocked') {
        return {
          allowed: false,
          state: 'blocked' as SelfHealingTerminalState,
          reason: 'security_blocked',
          delayMs: 0,
          attemptIndex: callAttempts,
          budgetRemainingTokens,
        };
      }

      if (conn && state.circuitBrokenConnectors.includes(conn)) {
        return {
          allowed: false,
          state: 'exhausted' as SelfHealingTerminalState,
          reason: 'connector_circuit_open',
          delayMs: 0,
          attemptIndex: callAttempts,
          budgetRemainingTokens,
        };
      }

      if (callAttempts >= perCallCap) {
        return {
          allowed: false,
          state: 'exhausted' as SelfHealingTerminalState,
          reason: 'max_attempts_per_call_reached',
          delayMs: 0,
          attemptIndex: callAttempts,
          budgetRemainingTokens,
        };
      }

      if (state.totalAttempts >= perRunCap) {
        return {
          allowed: false,
          state: 'exhausted' as SelfHealingTerminalState,
          reason: 'max_attempts_per_run_reached',
          delayMs: 0,
          attemptIndex: callAttempts,
          budgetRemainingTokens,
        };
      }

      if (budgetRemainingTokens <= 0 || state.repairTokensUsed + est > tokenBudget) {
        return {
          allowed: false,
          state: 'exhausted' as SelfHealingTerminalState,
          reason: 'repair_token_budget_exhausted',
          delayMs: 0,
          attemptIndex: callAttempts,
          budgetRemainingTokens,
        };
      }

      return {
        allowed: true,
        state: 'repair' as SelfHealingTerminalState,
        reason: 'ok',
        delayMs: baseBackoffMs * (callAttempts + 1),
        attemptIndex: callAttempts + 1,
        budgetRemainingTokens,
      };
    },

    recordDetected(_info: {
      toolName?: string;
      callKey?: string;
      connectorId?: string;
      category?: string;
      round?: number;
      compactError?: string;
    } = {}) {
      state.stats.detectedCount += 1;
      syncRemaining();
    },

    recordHealAttempt({
      callKey = '',
      connectorId = '',
      category = 'malformed_args',
      tokensUsed = 0,
      verifiedOk = false,
    }: {
      toolName?: string;
      callKey?: string;
      connectorId?: string;
      category?: string;
      round?: number;
      repairChanges?: string[];
      tokensUsed?: number;
      schemaRefreshed?: boolean;
      verifiedOk?: boolean;
    } = {}) {
      const key = String(callKey || 'default');
      state.attemptsByCall[key] = (state.attemptsByCall[key] || 0) + 1;
      state.totalAttempts += 1;
      state.repairTokensUsed += Math.max(0, Math.round(Number(tokensUsed) || 0));

      const conn = String(connectorId || '').trim();
      if (category === 'schema_drift' && conn) {
        state.driftCountsByConnector[conn] = (state.driftCountsByConnector[conn] || 0) + 1;
        if (
          state.driftCountsByConnector[conn] >= driftThreshold &&
          !state.circuitBrokenConnectors.includes(conn)
        ) {
          state.circuitBrokenConnectors.push(conn);
          state.stats.circuitBrokenCount = state.circuitBrokenConnectors.length;
        }
      }

      if (verifiedOk) {
        state.stats.healedCount += 1;
        state.stats.replanningAvoidedCount += 1;
        if (category === 'schema_drift') {
          state.stats.schemaDriftRepairsCount += 1;
        } else if (category === 'malformed_args') {
          state.stats.argRepairsCount += 1;
        } else {
          state.stats.transientRetriesCount += 1;
        }
      }
      syncRemaining();
    },

    recordExhausted({
      callKey = '',
      connectorId = '',
      category = 'execution_error',
    }: {
      toolName?: string;
      callKey?: string;
      connectorId?: string;
      category?: string;
      round?: number;
      reason?: string;
    } = {}) {
      if (category === 'security_blocked') {
        state.stats.securityBlockedCount += 1;
      } else {
        state.stats.exhaustedCount += 1;
      }

      const key = String(callKey || '').trim();
      const alreadyCountedDrift = Boolean(key && (state.attemptsByCall[key] || 0) > 0);
      const conn = String(connectorId || '').trim();
      if (category === 'schema_drift' && conn && !alreadyCountedDrift) {
        state.driftCountsByConnector[conn] = (state.driftCountsByConnector[conn] || 0) + 1;
        if (
          state.driftCountsByConnector[conn] >= driftThreshold &&
          !state.circuitBrokenConnectors.includes(conn)
        ) {
          state.circuitBrokenConnectors.push(conn);
          state.stats.circuitBrokenCount = state.circuitBrokenConnectors.length;
        }
      }
      syncRemaining();
    },

    getStats() {
      syncRemaining();
      return { ...state.stats };
    },

    exportState(): SelfHealingPersistedState {
      syncRemaining();
      return normalizeSelfHealingState(state);
    },
  };
}
