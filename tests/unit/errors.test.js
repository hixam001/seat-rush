'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ERROR_CODES,
  ApiError,
  isErrorCode,
  getErrorCode,
  statusFor,
} = require('../../src/errors/codes.js');

// Exact contract from docs/02_API_CONTRACT.md "Error format" section.
const CONTRACT = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  SEAT_UNAVAILABLE: 409,
  EVENT_NOT_ON_SALE: 409,
  HOLD_EXPIRED: 409,
  INVALID_STATE: 409,
  ALREADY_REVIEWED: 409,
  EMAIL_TAKEN: 409,
  RETRY_LATER: 503,
  DB_UNAVAILABLE: 503,
  INTERNAL: 500,
};

test('every contract error code is defined with the right status', () => {
  for (const [code, status] of Object.entries(CONTRACT)) {
    assert.ok(isErrorCode(code), `${code} must be defined`);
    assert.equal(getErrorCode(code).status, status, `${code} status mismatch`);
  }
});

test('ERROR_CODES has no extra codes beyond the contract', () => {
  assert.deepEqual(
    Object.keys(ERROR_CODES).sort(),
    Object.keys(CONTRACT).sort(),
  );
});

test('every code has a human-readable default message', () => {
  for (const [code, def] of Object.entries(ERROR_CODES)) {
    assert.ok(
      typeof def.message === 'string' && def.message.length > 0,
      `${code} must have a default message`,
    );
  }
});

test('ApiError serializes to the exact contract shape', () => {
  const err = new ApiError('SEAT_UNAVAILABLE', 'One or more seats are no longer available.');
  assert.deepEqual(err.toJSON(), {
    error: { code: 'SEAT_UNAVAILABLE', message: 'One or more seats are no longer available.' },
  });
  assert.equal(err.status, 409);
});

test('ApiError falls back to the default message', () => {
  const err = new ApiError('VALIDATION_ERROR');
  assert.equal(err.message, ERROR_CODES.VALIDATION_ERROR.message);
});

test('ApiError rejects unknown codes', () => {
  assert.throws(() => new ApiError('NOT_A_CODE'), /Unknown error code: NOT_A_CODE/);
});

test('statusFor falls back to 500 for unknown codes', () => {
  assert.equal(statusFor('SOMETHING_ELSE'), 500);
  assert.equal(statusFor('DB_UNAVAILABLE'), 503);
});