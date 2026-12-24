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

function createReviewsRepo({ mongoDb, pool, now = () => new Date() }) {
  const col = () => mongoDb.collection('reviews');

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
        throw err;
      }
      return toReview(doc);
    } catch (err) {
      throw mapError(err);
    }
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
      const { deletedCount } = await col().deleteOne({ _id: new ObjectId(id) });
      return deletedCount > 0;
    } catch (err) {
      throw mapError(err);
    }
  }

  return { create, list, findById, remove };
}

module.exports = { createReviewsRepo, toReview, buildFilter };
