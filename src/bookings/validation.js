'use strict';

/**
 * Input validation for seat-map and booking endpoints (docs/02_API_CONTRACT.md).
 * Throws ApiError('VALIDATION_ERROR') on bad input.
 */

const { ApiError } = require('../errors/codes');

const SEAT_STATUSES = ['available', 'held', 'sold', 'all'];
const SEATS_DEFAULT_LIMIT = 200;
const SEATS_MAX_LIMIT = 1000;
const MAX_INT = 2147483647;

const bad = (msg) => new ApiError('VALIDATION_ERROR', msg);
const isPosInt = (v, max = MAX_INT) => Number.isInteger(v) && v >= 1 && v <= max;

function intParam(raw, name, max = MAX_INT) {
  if (typeof raw !== 'string' || !/^\d{1,19}$/.test(raw) || !isPosInt(Number(raw), max)) {
    throw bad(`${name} must be a positive integer.`);
  }
  return Number(raw);
}

/** GET /events/:eventId/seats query: section, status (default available), limit (default 200, max 1000). */
function validateSeatQuery(query = {}) {
  const { section, status = 'available', limit } = query;
  if (section !== undefined && (typeof section !== 'string' || section.length < 1 || section.length > 20)) {
    throw bad('section must be a string of 1-20 characters.');
  }
  if (typeof status !== 'string' || !SEAT_STATUSES.includes(status)) {
    throw bad(`status must be one of ${SEAT_STATUSES.join(', ')}.`);
  }
  let n = SEATS_DEFAULT_LIMIT;
  if (limit !== undefined) {
    if (typeof limit !== 'string' || !/^\d{1,4}$/.test(limit) || Number(limit) < 1 || Number(limit) > SEATS_MAX_LIMIT) {
      throw bad(`limit must be an integer between 1 and ${SEATS_MAX_LIMIT}.`);
    }
    n = Number(limit);
  }
  return { section, status, limit: n };
}

/**
 * POST /bookings body: { eventId, seatIds } xor { eventId, quantity }.
 * @returns {{eventId:number, seatIds?:number[], quantity?:number}}
 */
function validateBookingRequest(body, maxSeats) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object.');
  const allowed = new Set(['eventId', 'seatIds', 'quantity']);
  const extra = Object.keys(body).filter((k) => !allowed.has(k));
  if (extra.length) throw bad(`Unknown field(s): ${extra.join(', ')}.`);
  const { eventId, seatIds, quantity } = body;
  if (!isPosInt(eventId)) throw bad('eventId must be a positive integer.');
  const hasSeats = seatIds !== undefined;
  const hasQty = quantity !== undefined;
  if (hasSeats === hasQty) throw bad('Send either seatIds or quantity, not both.');
  if (hasQty) {
    if (!isPosInt(quantity, maxSeats)) throw bad(`quantity must be an integer between 1 and ${maxSeats}.`);
    return { eventId, quantity };
  }
  if (!Array.isArray(seatIds) || seatIds.length < 1 || seatIds.length > maxSeats) {
    throw bad(`seatIds must be an array of 1-${maxSeats} seat IDs.`);
  }
  if (!seatIds.every((s) => isPosInt(s))) throw bad('seatIds must contain positive integers.');
  if (new Set(seatIds).size !== seatIds.length) throw bad('seatIds must not contain duplicates.');
  return { eventId, seatIds: [...seatIds].sort((a, b) => a - b) };
}

/** Path parameter :bookingId (BIGINT, kept within the safe-integer range). */
function validateBookingId(raw) {
  return intParam(raw, 'bookingId', Number.MAX_SAFE_INTEGER);
}

const PAYMENT_METHODS = ['card', 'wallet', 'cash'];

/** POST /bookings/:bookingId/pay body: { method } (card | wallet | cash; simulated). */
function validatePaymentRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object.');
  const extra = Object.keys(body).filter((k) => k !== 'method');
  if (extra.length) throw bad(`Unknown field(s): ${extra.join(', ')}.`);
  if (typeof body.method !== 'string' || !PAYMENT_METHODS.includes(body.method)) {
    throw bad(`method must be one of ${PAYMENT_METHODS.join(', ')}.`);
  }
  return { method: body.method };
}

const LIST_DEFAULT_LIMIT = 20;
const LIST_MAX_LIMIT = 100;

function rejectUnknown(query, allowed) {
  const extra = Object.keys(query).filter((k) => !allowed.includes(k));
  if (extra.length) throw bad(`Unknown query parameter(s): ${extra.join(', ')}.`);
}

function pageParam(raw, name, def, max) {
  if (raw === undefined) return def;
  if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
    throw bad(`${name} must be an integer between 1 and ${max}.`);
  }
  return Number(raw);
}

/** GET /bookings query: page (default 1), limit (default 20, max 100). Unknown keys rejected. */
function validateListQuery(query = {}) {
  rejectUnknown(query, ['page', 'limit']);
  return {
    page: pageParam(query.page, 'page', 1, 100000),
    limit: pageParam(query.limit, 'limit', LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT),
  };
}

/** Endpoints that take no query parameters (GET /organizer/events, GET /admin/staff). */
function validateNoQuery(query = {}) {
  rejectUnknown(query, []);
  return {};
}

function dateParam(raw, name) {
  if (raw === undefined) return null;
  const m = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || d.toISOString().slice(0, 10) !== raw) throw bad(`${name} must be a valid date in YYYY-MM-DD format.`);
  return raw;
}

/** GET /admin/reports/daily-sales query: optional from / to (YYYY-MM-DD, inclusive, from <= to). */
function validateDateRange(query = {}) {
  rejectUnknown(query, ['from', 'to']);
  const from = dateParam(query.from, 'from');
  const to = dateParam(query.to, 'to');
  if (from && to && from > to) throw bad('from must not be after to.');
  return { from, to };
}

module.exports = {
  validateSeatQuery, validateBookingRequest, validateBookingId, validatePaymentRequest,
  validateListQuery, validateNoQuery, validateDateRange,
};
