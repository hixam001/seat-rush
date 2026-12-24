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
  return { docs, db: { collection: (name) => { if (name !== 'reviews') throw new Error(name); return collection; } } };
}

/** bookings: Map bookingId -> { user_id, event_id, status, full_name } */
function createFakePool(bookings, { failOutbox } = {}) {
  const outbox = [];
  const pool = {
    async query(sql, params) {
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
