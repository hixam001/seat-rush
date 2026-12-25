'use strict';

/**
 * MongoDB collections for the `seatrush` database (docs/03_DATA_MODEL.md,
 * "MongoDB" section): $jsonSchema validators and indexes.
 *
 * Validators check the shared, required fields only. `event_catalog.attributes`
 * is intentionally open: its shape differs by category (flexible schema).
 */

const num = { bsonType: 'number' };
const int = { bsonType: ['int', 'long'] };
// bigint ids (bookings, outbox) may exceed int32; the driver then writes a double.
const bigId = { bsonType: ['int', 'long', 'double'] };
const str = { bsonType: 'string' };
const date = { bsonType: 'date' };
const bool = { bsonType: 'bool' };

const EVENT_STATUSES = ['draft', 'on_sale', 'sold_out', 'cancelled', 'completed'];
const ACTIVITY_TYPES = ['view_event', 'search', 'seat_hold', 'checkout_start', 'booking_confirmed'];
const BOOKING_STATUSES = ['pending', 'confirmed', 'cancelled', 'expired'];
const OUTBOX_EVENT_TYPES = ['booking.held', 'booking.confirmed', 'booking.cancelled', 'booking.expired'];
const ACTIVITY_TTL_SECONDS = 30 * 24 * 3600; // 30 days ([DECIDE] retention in the data model)

const geoPoint = {
  bsonType: 'object',
  required: ['type', 'coordinates'],
  properties: {
    type: { enum: ['Point'] },
    coordinates: { bsonType: 'array', minItems: 2, maxItems: 2, items: num },
  },
};

const COLLECTIONS = {
  event_catalog: {
    validator: {
      bsonType: 'object',
      required: ['pgEventId', 'title', 'category', 'city', 'venue', 'startsAt', 'status', 'updatedAt'],
      properties: {
        pgEventId: int,
        title: { bsonType: 'string', minLength: 1, maxLength: 150 },
        description: str,
        category: { bsonType: 'string', maxLength: 30 },
        tags: { bsonType: 'array', items: str },
        city: str,
        venue: {
          bsonType: 'object',
          required: ['pgVenueId', 'name', 'location'],
          properties: { pgVenueId: int, name: str, location: geoPoint },
        },
        startsAt: date,
        lineup: {
          bsonType: 'array',
          items: { bsonType: 'object', required: ['name'], properties: { name: str, slot: str } },
        },
        attributes: { bsonType: 'object' },
        media: {
          bsonType: 'array',
          items: { bsonType: 'object', required: ['type', 'url'], properties: { type: str, url: str } },
        },
        priceFrom: { bsonType: 'number', minimum: 0 },
        rating: {
          bsonType: 'object',
          required: ['avg', 'count'],
          properties: { avg: { bsonType: 'number', minimum: 0, maximum: 5 }, count: { bsonType: ['int', 'long'], minimum: 0 } },
        },
        status: { enum: EVENT_STATUSES },
        updatedAt: date,
      },
    },
    indexes: [
      { key: { pgEventId: 1 }, name: 'uq_pgEventId', unique: true },
      { key: { 'venue.location': '2dsphere' }, name: 'geo_venue_location' },
      {
        key: { title: 'text', description: 'text', tags: 'text', 'lineup.name': 'text' },
        name: 'txt_catalog',
        weights: { title: 10, tags: 5, 'lineup.name': 3, description: 1 },
      },
      { key: { city: 1, category: 1, startsAt: 1 }, name: 'city_category_startsAt' },
      // GET /events without city: category-only filter and the default browse order.
      { key: { category: 1, startsAt: 1 }, name: 'category_startsAt' },
      { key: { startsAt: 1, pgEventId: 1 }, name: 'startsAt_pgEventId' },
    ],
  },

  reviews: {
    validator: {
      bsonType: 'object',
      required: ['pgEventId', 'pgUserId', 'userName', 'rating', 'createdAt'],
      properties: {
        pgEventId: int,
        pgUserId: int,
        userName: str,
        rating: { bsonType: ['int', 'long'], minimum: 1, maximum: 5 },
        title: { bsonType: 'string', maxLength: 150 },
        body: { bsonType: 'string', maxLength: 5000 },
        replies: {
          bsonType: 'array',
          items: { bsonType: 'object', required: ['by', 'text', 'at'], properties: { by: str, text: str, at: date } },
        },
        helpfulVotes: { bsonType: ['int', 'long'], minimum: 0 },
        createdAt: date,
      },
    },
    indexes: [
      { key: { pgEventId: 1, pgUserId: 1 }, name: 'uq_event_user', unique: true },
      { key: { pgEventId: 1, createdAt: -1 }, name: 'event_createdAt' },
      { key: { pgEventId: 1, rating: 1 }, name: 'event_rating' },
      // Performance pass (docs/PERFORMANCE.md): the duplicate-review check ($or on
      // pgBookingId) and the GET /reviews sort { createdAt:-1, _id:-1 } use these.
      { key: { pgBookingId: 1 }, name: 'pgBookingId' },
      { key: { pgEventId: 1, createdAt: -1, _id: -1 }, name: 'event_createdAt_id' },
      { key: { pgUserId: 1, createdAt: -1, _id: -1 }, name: 'user_createdAt_id' },
      { key: { createdAt: -1, _id: -1 }, name: 'createdAt_id' },
    ],
  },

  activity_logs: {
    validator: {
      bsonType: 'object',
      required: ['ts', 'sessionId', 'type'],
      properties: {
        ts: date,
        sessionId: str,
        pgUserId: int,
        type: { enum: ACTIVITY_TYPES },
        pgEventId: int,
        meta: { bsonType: 'object' },
      },
    },
    indexes: [
      { key: { ts: -1 }, name: 'ttl_ts', expireAfterSeconds: ACTIVITY_TTL_SECONDS },
      { key: { pgEventId: 1, type: 1, ts: -1 }, name: 'event_type_ts' },
    ],
  },

  booking_snapshots: {
    validator: {
      bsonType: 'object',
      required: ['pgBookingId', 'pgEventId', 'user', 'status', 'timeline', 'createdAt'],
      properties: {
        pgBookingId: bigId,
        pgEventId: int,
        user: { bsonType: 'object', required: ['pgUserId'], properties: { pgUserId: int, name: str } },
        event: { bsonType: 'object', properties: { title: str, startsAt: date } },
        seats: {
          bsonType: 'array',
          items: { bsonType: 'object', required: ['seatId', 'price'], properties: { seatId: int, label: str, price: num } },
        },
        total: { bsonType: 'number', minimum: 0 },
        status: { enum: BOOKING_STATUSES },
        timeline: {
          bsonType: 'array',
          items: {
            bsonType: 'object',
            required: ['outboxId', 'type', 'at'],
            properties: { outboxId: bigId, type: { enum: OUTBOX_EVENT_TYPES }, at: date },
          },
        },
        createdAt: date,
      },
    },
    indexes: [
      { key: { pgBookingId: 1 }, name: 'uq_pgBookingId', unique: true },
      { key: { pgEventId: 1, status: 1 }, name: 'event_status' },
      { key: { 'user.pgUserId': 1, createdAt: -1 }, name: 'user_createdAt' },
    ],
  },

  notifications: {
    validator: {
      bsonType: 'object',
      required: ['pgUserId', 'type', 'message', 'read', 'createdAt'],
      properties: { pgUserId: int, type: str, message: str, read: bool, createdAt: date },
    },
    indexes: [{ key: { pgUserId: 1, read: 1, createdAt: -1 }, name: 'user_read_createdAt' }],
  },
};

/**
 * Create each collection with its validator (or update the validator with
 * collMod when it already exists) and create its indexes. Idempotent.
 *
 * @param {import('mongodb').Db} db
 * @param {Record<string, {validator: object, indexes: object[]}>} [defs]
 */
async function ensureCollections(db, defs = COLLECTIONS) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, def] of Object.entries(defs)) {
    const opts = { validationLevel: 'strict', validationAction: 'error' };
    if (def.validator) opts.validator = { $jsonSchema: def.validator };
    if (existing.has(name)) {
      if (def.validator) await db.command({ collMod: name, ...opts });
    } else {
      await db.createCollection(name, opts);
    }
    if (def.indexes && def.indexes.length > 0) {
      await db.collection(name).createIndexes(def.indexes);
    }
  }
}

module.exports = {
  COLLECTIONS,
  ACTIVITY_TYPES,
  BOOKING_STATUSES,
  OUTBOX_EVENT_TYPES,
  ACTIVITY_TTL_SECONDS,
  ensureCollections,
};
