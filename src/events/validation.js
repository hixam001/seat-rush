'use strict';

/**
 * Query/param validation for the events endpoints (docs/02_API_CONTRACT.md, Events).
 * Throws ApiError('VALIDATION_ERROR') on bad input; returns normalized values.
 */

const { ApiError } = require('../errors/codes');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_RADIUS_KM = 10;
const MAX_RADIUS_KM = 500;
const MAX_TEXT = 100;
const MAX_PAGE = 10000;

function bad(message) {
  return new ApiError('VALIDATION_ERROR', message);
}

function single(query, name) {
  const v = query[name];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw bad(`${name} must be a single value.`);
  const t = v.trim();
  return t === '' ? undefined : t;
}

function text(query, name) {
  const v = single(query, name);
  if (v !== undefined && v.length > MAX_TEXT) throw bad(`${name} must be at most ${MAX_TEXT} characters.`);
  return v;
}

function intIn(query, name, min, max, dflt) {
  const v = single(query, name);
  if (v === undefined) return dflt;
  if (!/^\d+$/.test(v)) throw bad(`${name} must be an integer.`);
  const n = Number(v);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}.`);
  return n;
}

function numIn(query, name, min, max) {
  const v = single(query, name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!/^-?\d+(\.\d+)?$/.test(v) || !Number.isFinite(n)) throw bad(`${name} must be a number.`);
  if (n < min || n > max) throw bad(`${name} must be between ${min} and ${max}.`);
  return n;
}

/**
 * @returns {{city?: string, category?: string, q?: string,
 *   near?: {lat: number, lng: number, radiusKm: number}, page: number, limit: number}}
 */
function validateSearch(query = {}) {
  const out = {
    city: text(query, 'city'),
    category: text(query, 'category'),
    q: text(query, 'q'),
    page: intIn(query, 'page', 1, MAX_PAGE, 1),
    limit: intIn(query, 'limit', 1, MAX_LIMIT, DEFAULT_LIMIT),
  };
  const lat = numIn(query, 'nearLat', -90, 90);
  const lng = numIn(query, 'nearLng', -180, 180);
  if (query.radiusKm !== undefined && query.radius !== undefined) {
    throw bad('Use either radiusKm or radius, not both.');
  }
  const radiusKm = numIn(query, query.radiusKm !== undefined ? 'radiusKm' : 'radius', 0, MAX_RADIUS_KM);
  if ((lat === undefined) !== (lng === undefined)) throw bad('nearLat and nearLng must be given together.');
  if (lat === undefined && radiusKm !== undefined) throw bad('radiusKm requires nearLat and nearLng.');
  if (radiusKm === 0) throw bad('radiusKm must be greater than 0.');
  if (lat !== undefined) out.near = { lat, lng, radiusKm: radiusKm === undefined ? DEFAULT_RADIUS_KM : radiusKm };
  return out;
}

function validateEventId(raw) {
  if (typeof raw !== 'string' || !/^\d{1,10}$/.test(raw)) throw bad('eventId must be a positive integer.');
  const n = Number(raw);
  if (n < 1 || n > 2147483647) throw bad('eventId must be a positive integer.');
  return n;
}

const CATEGORIES = ['music', 'comedy', 'theatre', 'sports', 'conference', 'festival'];

/** Body of POST /organizer/events. */
function validateNewEvent(body, now = new Date()) {
  const b = body || {};
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title || title.length > 150) throw bad('title must be 1 to 150 characters.');
  if (!CATEGORIES.includes(b.category)) throw bad(`category must be one of: ${CATEGORIES.join(', ')}.`);
  const startsAt = new Date(typeof b.startsAt === 'string' ? b.startsAt : NaN);
  if (!(startsAt > now)) throw bad('startsAt must be a date in the future.');
  if (!Number.isInteger(b.venueId) || b.venueId < 1 || b.venueId > 2147483647) throw bad('venueId must be a positive integer.');
  if (typeof b.price !== 'number' || !(b.price >= 0 && b.price <= 1000000)) throw bad('price must be from 0 to 1000000.');
  if (!Number.isInteger(b.seats) || b.seats < 1 || b.seats > 10000) throw bad('seats must be from 1 to 10000.');
  return { title, category: b.category, startsAt, venueId: b.venueId, price: b.price, seats: b.seats };
}

module.exports = { validateSearch, validateEventId, validateNewEvent };
