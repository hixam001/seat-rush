'use strict';

/**
 * Events read model.
 *  - Catalog search and detail: MongoDB `event_catalog` (docs/03_DATA_MODEL.md).
 *  - Live availability: PostgreSQL `event_seats` grouped by status.
 * Connection failures map to DB_UNAVAILABLE; queries are parameterized.
 */

const { ApiError } = require('../errors/codes');
const { isConnectionError } = require('./users');

const EARTH_RADIUS_KM = 6378.1;
const HIDDEN_STATUSES = ['draft'];
const MONGO_DOWN = new Set([
  'MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError',
  'MongoNotConnectedError', 'MongoTopologyClosedError',
]);

function mapMongoError(err) {
  if (err instanceof ApiError) return err;
  if (err && MONGO_DOWN.has(err.name)) return new ApiError('DB_UNAVAILABLE');
  return err;
}

function mapPgError(err) {
  if (err instanceof ApiError) return err;
  if (isConnectionError(err)) return new ApiError('DB_UNAVAILABLE');
  return err;
}

// Catalog stores cities Title Case ("Lahore") and categories lower case ("music").
// Normalizing here keeps matches exact so the compound indexes are used.
function normalizeCity(s) {
  return s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, sep, ch) => sep + ch.toUpperCase());
}

/** Build the Mongo filter and sort for a validated search (see src/events/validation.js). */
function buildSearchQuery({ city, category, q, near }) {
  const filter = { status: { $nin: HIDDEN_STATUSES } };
  if (city) filter.city = normalizeCity(city);
  if (category) filter.category = category.toLowerCase();
  if (q) filter.$text = { $search: q };
  if (near) {
    // $geoWithin (not $near) so it can combine with $text and countDocuments.
    filter['venue.location'] = {
      $geoWithin: { $centerSphere: [[near.lng, near.lat], near.radiusKm / EARTH_RADIUS_KM] },
    };
  }
  const sort = q ? { score: { $meta: 'textScore' }, startsAt: 1, pgEventId: 1 } : { startsAt: 1, pgEventId: 1 };
  const projection = q ? { score: { $meta: 'textScore' } } : undefined;
  return { filter, sort, projection };
}

function iso(d) {
  return d instanceof Date ? d.toISOString() : d;
}

function toSummary(doc) {
  return {
    eventId: doc.pgEventId,
    title: doc.title,
    category: doc.category,
    city: doc.city,
    venueName: doc.venue ? doc.venue.name : null,
    startsAt: iso(doc.startsAt),
    priceFrom: doc.priceFrom === undefined ? null : doc.priceFrom,
    ratingAvg: doc.rating ? doc.rating.avg : null,
  };
}

function toDetail(doc) {
  const venue = doc.venue || {};
  return {
    eventId: doc.pgEventId,
    title: doc.title,
    description: doc.description || '',
    category: doc.category,
    tags: doc.tags || [],
    venue: { name: venue.name, city: doc.city, location: venue.location },
    startsAt: iso(doc.startsAt),
    status: doc.status,
    priceFrom: doc.priceFrom === undefined ? null : doc.priceFrom,
    lineup: doc.lineup || [],
    attributes: doc.attributes || {},
    media: doc.media || [],
    rating: doc.rating || { avg: 0, count: 0 },
  };
}

/**
 * @param {{ mongoDb: import('mongodb').Db, pool: import('pg').Pool }} deps
 */
function createEventsRepo({ mongoDb, pool }) {
  const catalog = () => mongoDb.collection('event_catalog');

  async function search(params) {
    const { filter, sort, projection } = buildSearchQuery(params);
    const skip = (params.page - 1) * params.limit;
    try {
      const cursor = catalog().find(filter, projection ? { projection } : {}).sort(sort).skip(skip).limit(params.limit);
      const [docs, total] = await Promise.all([cursor.toArray(), catalog().countDocuments(filter)]);
      return { items: docs.map(toSummary), page: params.page, limit: params.limit, total };
    } catch (err) {
      throw mapMongoError(err);
    }
  }

  async function findById(eventId) {
    let doc;
    try {
      doc = await catalog().findOne({ pgEventId: eventId, status: { $nin: HIDDEN_STATUSES } });
    } catch (err) {
      throw mapMongoError(err);
    }
    return doc ? toDetail(doc) : null;
  }

  async function availability(eventId) {
    let rows;
    try {
      ({ rows } = await pool.query(
        'SELECT status, COUNT(*)::int AS n FROM event_seats WHERE event_id = $1 GROUP BY status',
        [eventId],
      ));
    } catch (err) {
      throw mapPgError(err);
    }
    const out = { available: 0, held: 0, sold: 0 };
    for (const r of rows) if (r.status in out) out[r.status] = Number(r.n);
    return out;
  }

  return { search, findById, availability };
}

module.exports = { createEventsRepo, buildSearchQuery, toSummary, toDetail, mapMongoError, normalizeCity };
