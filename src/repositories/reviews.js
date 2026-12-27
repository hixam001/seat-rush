'use strict';

/**
 * Reviews repository. Reviews live in MongoDB `reviews` (docs/03_DATA_MODEL.md);
 * the booking that authorizes a review is checked in PostgreSQL. A successful
 * create writes a `review.created` row to the PostgreSQL `outbox` for async
 * processing. MongoDB and PostgreSQL cannot share a transaction, so if the
 * outbox insert fails the review is deleted again (compensation) and the
 * request fails.
 */

const { ObjectId } = require('mongodb');
const { ApiError } = require('../errors/codes');
const { mapMongoError } = require('./events');
const { isConnectionError } = require('./users');

const DUPLICATE_KEY = 11000;

function mapError(err) {
  if (err instanceof ApiError) return err;
  if (isConnectionError(err)) return new ApiError('DB_UNAVAILABLE');
  return mapMongoError(err);
}

function toReview(doc) {
  const out = {
    reviewId: String(doc._id),
    bookingId: doc.pgBookingId === undefined ? null : doc.pgBookingId,
    eventId: doc.pgEventId,
    userId: doc.pgUserId,
    userName: doc.userName,
    rating: doc.rating,
    title: doc.title === undefined ? null : doc.title,
    body: doc.body === undefined ? null : doc.body,
    replies: (doc.replies || []).map((r) => ({ by: r.by, text: r.text, at: new Date(r.at).toISOString() })),
    helpfulVotes: doc.helpfulVotes || 0,
    createdAt: new Date(doc.createdAt).toISOString(),
  };
  return out;
}

function buildFilter({ eventId, userId, rating, minRating }) {
  const filter = {};
  if (eventId !== undefined) filter.pgEventId = eventId;
  if (userId !== undefined) filter.pgUserId = userId;
  if (rating !== undefined) filter.rating = rating;
  if (minRating !== undefined) filter.rating = { $gte: minRating };
  return filter;
}

function createReviewsRepo({ mongoDb, pool, now = () => new Date(), logger }) {
  const col = () => mongoDb.collection('reviews');

  /**
   * Recompute the catalog rating summary (event_catalog.rating) from the
   * event's reviews (docs/ARCHITECTURE.md, docs/05_APP_FLOW.md Flow C). It is
   * a derived read model: a failure is logged and does not undo the review.
   *
   * Refreshes of one event can overlap. Each takes a number (ratingSeq) before
   * it reads the reviews and writes only if no higher-numbered refresh has
   * written (ratingVersion), so an older result cannot replace a newer one.
   * The counters live in MongoDB, so this also holds across API processes.
   */
  async function refreshRating(eventId) {
    try {
      const catalog = mongoDb.collection('event_catalog');
      const claim = await catalog.findOneAndUpdate(
        { pgEventId: eventId },
        { $inc: { ratingSeq: 1 } },
        { returnDocument: 'after', projection: { ratingSeq: 1 } },
      );
      if (!claim) return;
      const seq = claim.ratingSeq;
      const [stats] = await col().aggregate([
        { $match: { pgEventId: eventId } },
        { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]).toArray();
      const rating = stats ? { avg: Math.round(stats.avg * 100) / 100, count: stats.count } : { avg: 0, count: 0 };
      await catalog.updateOne(
        { pgEventId: eventId, ratingVersion: { $not: { $gte: seq } } },
        { $set: { rating, ratingVersion: seq } },
      );
    } catch (err) {
      if (logger) logger.warn('catalog rating refresh failed', { eventId, err: err.message });
    }
  }

  async function loadBooking(bookingId) {
    const { rows } = await pool.query(
      `SELECT b.booking_id, b.user_id, b.event_id, b.status, u.full_name
         FROM bookings b JOIN users u ON u.user_id = b.user_id
        WHERE b.booking_id = $1`,
      [bookingId],
    );
    return rows[0] || null;
  }

  /**
   * @param {{bookingId:number, userId:number, rating:number, title?:string, body:string}} input
   */
  async function create({ bookingId, userId, rating, title, body }) {
    try {
      const b = await loadBooking(bookingId);
      if (!b) throw new ApiError('NOT_FOUND', 'Booking not found.');
      if (Number(b.user_id) !== userId) throw new ApiError('FORBIDDEN', 'Only the booking owner can review it.');
      if (b.status !== 'confirmed') throw new ApiError('FORBIDDEN', 'Only confirmed bookings can be reviewed.');

      const eventId = Number(b.event_id);
      const existing = await col().findOne({
        $or: [{ pgBookingId: bookingId }, { pgEventId: eventId, pgUserId: userId }],
      });
      if (existing) throw new ApiError('ALREADY_REVIEWED');

      const doc = {
        pgBookingId: bookingId, pgEventId: eventId, pgUserId: userId, userName: b.full_name,
        rating, ...(title !== undefined ? { title } : {}), body, replies: [], helpfulVotes: 0, createdAt: now(),
      };
      let insertedId;
      try {
        ({ insertedId } = await col().insertOne(doc));
      } catch (err) {
        if (err && err.code === DUPLICATE_KEY) throw new ApiError('ALREADY_REVIEWED');
        throw err;
      }
      doc._id = insertedId;

      try {
        await pool.query(
          `INSERT INTO outbox (aggregate_type, aggregate_id, event_type, payload)
           VALUES ('review', $1, 'review.created', $2)`,
          [bookingId, JSON.stringify({
            reviewId: String(insertedId), pgBookingId: bookingId, pgEventId: eventId, pgUserId: userId,
            rating, createdAt: doc.createdAt.toISOString(),
          })],
        );
      } catch (err) {
        await col().deleteOne({ _id: insertedId }).catch(() => {});
        // A concurrent refresh may have counted the review that was just removed.
        await refreshRating(eventId);
        throw err;
      }
      await refreshRating(eventId);
      return toReview(doc);
    } catch (err) {
      throw mapError(err);
    }
  }

  /**
   * Review an event (POST /events/:eventId/reviews). The authorizing booking is
   * the caller's oldest confirmed booking for the event, found in PostgreSQL.
   * @param {{eventId:number, userId:number, rating:number, title?:string, body:string}} input
   */
  async function createForEvent({ eventId, userId, ...input }) {
    let row;
    try {
      ({ rows: [row] } = await pool.query(
        `SELECT e.event_id,
                (SELECT bk.booking_id FROM bookings bk
                  WHERE bk.event_id = e.event_id AND bk.user_id = $2 AND bk.status = 'confirmed'
                  ORDER BY bk.booking_id LIMIT 1) AS confirmed_booking_id
           FROM events e WHERE e.event_id = $1`,
        [eventId, userId],
      ));
    } catch (err) {
      throw mapError(err);
    }
    if (!row) throw new ApiError('NOT_FOUND', 'Event not found.');
    if (row.confirmed_booking_id === null || row.confirmed_booking_id === undefined) {
      throw new ApiError('FORBIDDEN', 'A confirmed booking for this event is required to review it.');
    }
    return create({ bookingId: Number(row.confirmed_booking_id), userId, ...input });
  }

  async function list(params) {
    try {
      const filter = buildFilter(params);
      const { page, limit } = params;
      const [docs, total] = await Promise.all([
        col().find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
        col().countDocuments(filter),
      ]);
      return { items: docs.map(toReview), page, limit, total };
    } catch (err) {
      throw mapError(err);
    }
  }

  async function findById(id) {
    try {
      const doc = await col().findOne({ _id: new ObjectId(id) });
      return doc ? toReview(doc) : null;
    } catch (err) {
      throw mapError(err);
    }
  }

  /** @returns {Promise<boolean>} true when a review was deleted */
  async function remove(id) {
    try {
      const _id = new ObjectId(id);
      const doc = await col().findOne({ _id });
      const { deletedCount } = await col().deleteOne({ _id });
      if (deletedCount > 0 && doc) await refreshRating(doc.pgEventId);
      return deletedCount > 0;
    } catch (err) {
      throw mapError(err);
    }
  }

  return { create, createForEvent, list, findById, remove };
}

module.exports = { createReviewsRepo };
