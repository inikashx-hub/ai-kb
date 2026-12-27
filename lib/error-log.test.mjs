import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCaughtError,
  isBenignFsError,
  isDebugErrorsEnabled,
  logSchemaMigrationError,
  logSwallowed,
} from './error-log.mjs';

test('logSwallowed is silent by default and logs when AIKB_DEBUG_ERRORS=1', () => {
  const prevEnv = process.env.AIKB_DEBUG_ERRORS;
  const prevGlobal = globalThis.__AIKB_DEBUG_ERRORS;
  const prevDebug = console.debug;
  const seen = [];
  console.debug = (...args) => seen.push(args.join(' '));
  try {
    delete process.env.AIKB_DEBUG_ERRORS;
    globalThis.__AIKB_DEBUG_ERRORS = false;
    assert.equal(isDebugErrorsEnabled(), false);
    logSwallowed('unit:silent', new Error('boom'));
    assert.equal(seen.length, 0);

    process.env.AIKB_DEBUG_ERRORS = '1';
    assert.equal(isDebugErrorsEnabled(), true);
    logSwallowed('unit:active', new Error('boom'));
    assert.equal(seen.length, 1);
    assert.match(seen[0], /\[swallowed:unit:active\] boom/);
  } finally {
    console.debug = prevDebug;
    if (prevEnv === undefined) delete process.env.AIKB_DEBUG_ERRORS;
    else process.env.AIKB_DEBUG_ERRORS = prevEnv;
    if (prevGlobal === undefined) delete globalThis.__AIKB_DEBUG_ERRORS;
    else globalThis.__AIKB_DEBUG_ERRORS = prevGlobal;
  }
});

test('logSchemaMigrationError ignores duplicate column warnings but warns on unexpected errors', () => {
  const prevWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    logSchemaMigrationError('schema:test', new Error('duplicate column name: foo'));
    assert.equal(warnings.length, 0);
    logSchemaMigrationError('schema:test', new Error('disk I/O error'));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /\[migration:schema:test\] disk I\/O error/);
  } finally {
    console.warn = prevWarn;
  }
});

test('formatCaughtError and isBenignFsError handle edge cases', () => {
  assert.equal(formatCaughtError(new Error('bad')), 'bad');
  assert.equal(formatCaughtError('raw text'), 'raw text');
  assert.equal(isBenignFsError({ code: 'ENOENT' }), true);
  assert.equal(isBenignFsError({ code: 'EACCES' }), false);
  assert.equal(isBenignFsError(null), false);
});
