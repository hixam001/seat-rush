'use strict';

/**
 * In-memory fakes for the reviews repository: a MongoDB `reviews` collection
 * (only the operations the repo uses) and a pg pool that answers the booking
 * lookup and the outbox insert. No database is needed.
 */

const { ObjectId } = require('mongodb');

const eq = (a, b) => (a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a === b);

function matches(doc, filter) {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$or') return v.some((f) => matches(doc, f));
    if (v && typeof v === 'object' && !(v instanceof ObjectId) && '$gte' in v) return doc[k] >= v.$gte;
    return eq(doc[k], v);
  });
}

function createFakeMongo({ fail } = {}) {
  const docs = [];
  const guard = () => {
    if (fail) { const e = new Error('down'); e.name = 'MongoServerSelectionError'; throw e; }
  };
  const collection = {
    async findOne(filter) { guard(); return docs.find((d) => matches(d, filter)) || null; },
    async insertOne(doc) {
      guard();
      if (docs.some((d) => d.pgEventId === doc.pgEventId && d.pgUserId === doc.pgUserId)) {
        const e = new Error('E11000 duplicate key'); e.code = 11000; throw e;
      }
      const _id = new ObjectId();
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async deleteOne(filter) {
      guard();
      const i = docs.findIndex((d) => matches(d, filter));
      if (i >= 0) docs.splice(i, 1);
      return { deletedCount: i >= 0 ? 1 : 0 };
    },
    aggregate(pipeline) {
      // Only the rating-summary pipeline: [{ $match }, { $group avg/count }].
      return {
        async toArray() {
          guard();
          const hit = docs.filter((d) => matches(d, pipeline[0].$match));
          if (hit.length === 0) return [];
          return [{ _id: null, avg: hit.reduce((n, d) => n + d.rating, 0) / hit.length, count: hit.length }];
        },
      };
    },
    async countDocuments(filter) { guard(); return docs.filter((d) => matches(d, filter)).length; },
    find(filter) {
      let sort = null; let skip = 0; let limit = Infinity;
      const cursor = {
        sort(s) { sort = s; return cursor; },
        skip(n) { skip = n; return cursor; },
        limit(n) { limit = n; return cursor; },
        async toArray() {
          guard();
          let out = docs.filter((d) => matches(d, filter));
          if (sort && sort.createdAt === -1) out = out.sort((a, b) => b.createdAt - a.createdAt);
          return out.slice(skip, skip + limit);
        },
      };
      return cursor;
    },
  };
  const catalog = new Map();
  const eventCatalog = {
    async findOneAndUpdate(filter, update) {
      guard();
      const doc = catalog.get(filter.pgEventId);
      if (!doc) return null;
      const next = { ...doc };
      for (const [k, n] of Object.entries(update.$inc)) next[k] = (next[k] || 0) + n;
      catalog.set(filter.pgEventId, next);
      return { ...next, pgEventId: filter.pgEventId };
    },
    async updateOne(filter, update) {
      guard();
      const doc = catalog.get(filter.pgEventId);
      const newer = filter.ratingVersion?.$not.$gte;
      if (!doc || (newer !== undefined && doc.ratingVersion >= newer)) return { matchedCount: 0 };
      catalog.set(filter.pgEventId, { ...doc, ...update.$set });
      return { matchedCount: 1 };
    },
  };
  const collections = { reviews: collection, event_catalog: eventCatalog };
  return {
    docs,
    catalog,
    db: { collection: (name) => { if (!collections[name]) throw new Error(name); return collections[name]; } },
  };
}

/**
 * bookings: Map bookingId -> { user_id, event_id, status, full_name }
 * events: ids that exist (default: every event_id referenced by a booking).
 */
function createFakePool(bookings, { failOutbox, events } = {}) {
  const eventIds = new Set(events || [...bookings.values()].map((b) => b.event_id));
  const outbox = [];
  const pool = {
    async query(sql, params) {
      if (/FROM events e WHERE e.event_id = \$1/.test(sql)) {
        const [eventId, userId] = params;
        if (!eventIds.has(eventId)) return { rows: [] };
        const ids = [...bookings].filter(([, b]) => b.event_id === eventId && b.user_id === userId
          && b.status === 'confirmed').map(([id]) => id).sort((a, b) => a - b);
        return { rows: [{ event_id: eventId, confirmed_booking_id: ids.length ? ids[0] : null }] };
      }
      if (/FROM bookings b/.test(sql)) {
        const b = bookings.get(params[0]);
        return { rows: b ? [{ booking_id: params[0], ...b }] : [] };
      }
      if (/INSERT INTO outbox/.test(sql)) {
        if (failOutbox) throw new Error('outbox insert failed');
        outbox.push({ aggregateId: params[0], eventType: 'review.created', payload: JSON.parse(params[1]) });
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  };
  return { pool, outbox };
}

module.exports = { createFakeMongo, createFakePool };
