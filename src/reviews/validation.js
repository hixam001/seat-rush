'use strict';

/**
 * Input validation for the reviews endpoints (docs/02_API_CONTRACT.md, reviews;
 * docs/03_DATA_MODEL.md, `reviews` collection). Throws ApiError('VALIDATION_ERROR').
 */

const { ApiError } = require('../errors/codes');

const TITLE_MAX = 150;
const BODY_MAX = 5000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_INT = 2147483647;

const bad = (msg) => new ApiError('VALIDATION_ERROR', msg);

/** Query-string positive integer, or undefined when absent. */
function optInt(raw, name, min, max) {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^\d{1,10}$/.test(raw) || Number(raw) < min || Number(raw) > max) {
    throw bad(`${name} must be an integer between ${min} and ${max}.`);
  }
  return Number(raw);
}

/**
 * POST /reviews/:bookingId body: { rating, body, title? }. `text` is accepted
 * as an alias for `body`.
 * @returns {{rating:number, title?:string, body:string}}
 */
function validateReviewInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('Request body must be a JSON object.');
  const allowed = new Set(['rating', 'title', 'body', 'text']);
  const extra = Object.keys(input).filter((k) => !allowed.has(k));
  if (extra.length) throw bad(`Unknown field(s): ${extra.join(', ')}.`);
  if (input.body !== undefined && input.text !== undefined) throw bad('Send either body or text, not both.');

  const { rating, title } = input;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('rating must be an integer between 1 and 5.');

  const text = input.body !== undefined ? input.body : input.text;
  if (typeof text !== 'string' || text.trim().length === 0) throw bad('Review text (body) is required.');
  if (text.length > BODY_MAX) throw bad(`body must be at most ${BODY_MAX} characters.`);

  const out = { rating, body: text.trim() };
  if (title !== undefined) {
    if (typeof title !== 'string' || title.trim().length === 0 || title.length > TITLE_MAX) {
      throw bad(`title must be a non-empty string of at most ${TITLE_MAX} characters.`);
    }
    out.title = title.trim();
  }
  return out;
}

/** GET /reviews query: page, limit, eventId, userId, rating, minRating. */
function validateReviewQuery(query = {}) {
  const allowed = new Set(['page', 'limit', 'eventId', 'userId', 'rating', 'minRating']);
  const extra = Object.keys(query).filter((k) => !allowed.has(k));
  if (extra.length) throw bad(`Unknown query parameter(s): ${extra.join(', ')}.`);
  const out = {
    page: optInt(query.page, 'page', 1, 100000) || 1,
    limit: optInt(query.limit, 'limit', 1, MAX_LIMIT) || DEFAULT_LIMIT,
    eventId: optInt(query.eventId, 'eventId', 1, MAX_INT),
    userId: optInt(query.userId, 'userId', 1, MAX_INT),
    rating: optInt(query.rating, 'rating', 1, 5),
    minRating: optInt(query.minRating, 'minRating', 1, 5),
  };
  if (out.rating !== undefined && out.minRating !== undefined) throw bad('Send either rating or minRating, not both.');
  return out;
}

/** Path parameter :id (MongoDB ObjectId hex). */
function validateReviewId(raw) {
  if (typeof raw !== 'string' || !/^[0-9a-fA-F]{24}$/.test(raw)) throw bad('id must be a 24-character hex id.');
  return raw.toLowerCase();
}

module.exports = { validateReviewInput, validateReviewQuery, validateReviewId, DEFAULT_LIMIT, MAX_LIMIT };
