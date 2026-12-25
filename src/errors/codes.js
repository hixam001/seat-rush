'use strict';

/**
 * Error codes for the SeatRush API.
 *
 * Single source of truth: docs/02_API_CONTRACT.md ("Error format" section).
 * Every API error response uses the shape:
 *   { "error": { "code": "<CODE>", "message": "<human-readable>" } }
 */

const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: { status: 400, message: 'Request validation failed.' },
  UNAUTHENTICATED: { status: 401, message: 'Authentication is required.' },
  FORBIDDEN: { status: 403, message: 'You do not have permission to access this resource.' },
  NOT_FOUND: { status: 404, message: 'The requested resource was not found.' },
  SEAT_UNAVAILABLE: { status: 409, message: 'One or more seats are no longer available.' },
  EVENT_NOT_ON_SALE: { status: 409, message: 'The event is not currently on sale.' },
  HOLD_EXPIRED: { status: 409, message: 'The seat hold has expired.' },
  INVALID_STATE: { status: 409, message: 'The request is invalid for the current resource state.' },
  ALREADY_REVIEWED: { status: 409, message: 'You have already reviewed this event.' },
  EMAIL_TAKEN: { status: 409, message: 'This email address is already registered.' },
  RETRY_LATER: { status: 503, message: 'Service is temporarily unavailable. Please retry later.' },
  DB_UNAVAILABLE: { status: 503, message: 'A database is temporarily unavailable.' },
  INTERNAL: { status: 500, message: 'Internal server error.' },
});

/** True if `code` is a defined SeatRush error code. */
function isErrorCode(code) {
  return Object.prototype.hasOwnProperty.call(ERROR_CODES, code);
}

/** Return the { status, message } definition for `code`, or undefined. */
function getErrorCode(code) {
  return isErrorCode(code) ? ERROR_CODES[code] : undefined;
}

/** HTTP status for `code`; falls back to 500 for unknown codes. */
function statusFor(code) {
  const def = getErrorCode(code);
  return def ? def.status : 500;
}

/**
 * Structured API error. `toJSON()` produces exactly the contract shape:
 *   { error: { code, message } }
 */
class ApiError extends Error {
  constructor(code, message) {
    if (!isErrorCode(code)) {
      throw new Error(`Unknown error code: ${code}`);
    }
    super(message || ERROR_CODES[code].message);
    this.name = 'ApiError';
    this.code = code;
    this.status = ERROR_CODES[code].status;
  }

  toJSON() {
    return { error: { code: this.code, message: this.message } };
  }
}

module.exports = { ERROR_CODES, ApiError, isErrorCode, getErrorCode, statusFor };