'use strict';

/**
 * Organizer dashboard repository (docs/02_API_CONTRACT.md, dashboard section).
 * Sales figures come from PostgreSQL (view `v_event_revenue`, authoritative);
 * ratings and recent reviews come from MongoDB `reviews`. MongoDB failures are
 * tolerated: the dashboard still returns PostgreSQL data with
 * `sources.mongo = "unavailable"`. PostgreSQL failures are not (503).
 */

const { ApiError } = require('../errors/codes');
const { isConnectionError } = require('./users');

const RECENT_REVIEWS = 5;

function round1(n) {
  return Math.round(n * 10) / 10;
}

function createDashboardRepo({ pool, mongoDb, logger = { error() {} } }) {
  async function loadSales(eventId) {
    try {
      const { rows } = await pool.query(
        `SELECT event_id, title, organizer_id, tickets_sold, seats_held, seats_available, revenue
           FROM v_event_revenue WHERE event_id = $1`,
        [eventId],
      );
      return rows[0] || null;
    } catch (err) {
      if (isConnectionError(err)) throw new ApiError('DB_UNAVAILABLE');
      throw err;
    }
  }

  async function loadRatings(eventId) {
    const col = mongoDb.collection('reviews');
    const [agg, recent] = await Promise.all([
      col.aggregate([
        { $match: { pgEventId: eventId } },
        { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]).toArray(),
      col.find({ pgEventId: eventId }).sort({ createdAt: -1, _id: -1 }).limit(RECENT_REVIEWS).toArray(),
    ]);
    const stats = agg[0];
    return {
      ratings: stats && stats.count > 0
        ? { avg: round1(Number(stats.avg)), count: stats.count }
        : { avg: null, count: 0 },
      recentReviews: recent.map((d) => ({
        reviewId: String(d._id),
        rating: d.rating,
        title: d.title === undefined ? null : d.title,
        body: d.body === undefined ? null : d.body,
        userName: d.userName === undefined ? null : d.userName,
        createdAt: new Date(d.createdAt).toISOString(),
      })),
    };
  }

  /**
   * @param {number} eventId
   * @param {{ userId: number, role: string }} auth
   */
  async function get(eventId, auth) {
    const row = await loadSales(eventId);
    if (!row) throw new ApiError('NOT_FOUND', 'Event not found.');
    const isOwner = auth.role === 'organizer' && Number(row.organizer_id) === Number(auth.userId);
    if (auth.role !== 'admin' && !isOwner) {
      throw new ApiError('FORBIDDEN', 'Only the event organizer or an admin can view this dashboard.');
    }

    const out = {
      eventId: Number(row.event_id),
      title: row.title,
      ticketsSold: Number(row.tickets_sold),
      seatsHeld: Number(row.seats_held),
      seatsAvailable: Number(row.seats_available),
      revenue: Number(row.revenue),
      ratings: null,
      recentReviews: [],
      sources: { postgres: 'ok', mongo: 'ok' },
    };

    try {
      if (!mongoDb) throw new Error('MongoDB not configured');
      Object.assign(out, await loadRatings(eventId));
    } catch (err) {
      logger.error('dashboard: mongo unavailable', { eventId, err: err && err.message });
      out.ratings = null;
      out.recentReviews = [];
      out.sources.mongo = 'unavailable';
    }
    return out;
  }

  /**
   * Events owned by `organizerId` (null = every event, for admin), with sales counts
   * and revenue from `v_event_revenue`. Role checks happen in the route.
   * @param {number|null} organizerId
   */
  async function listEvents(organizerId) {
    let rows;
    try {
      ({ rows } = await pool.query(
        `SELECT event_id, title, category, status, starts_at, venue_name, city, organizer_id,
                total_seats, tickets_sold, seats_held, seats_available, confirmed_bookings, revenue
           FROM v_event_revenue WHERE ($1::int IS NULL OR organizer_id = $1::int)
          ORDER BY starts_at DESC, event_id DESC`,
        [organizerId],
      ));
    } catch (err) {
      if (isConnectionError(err)) throw new ApiError('DB_UNAVAILABLE');
      throw err;
    }
    return {
      items: rows.map((r) => ({
        eventId: Number(r.event_id), title: r.title, category: r.category, status: r.status,
        startsAt: r.starts_at instanceof Date ? r.starts_at.toISOString() : r.starts_at,
        venueName: r.venue_name, city: r.city, organizerId: Number(r.organizer_id),
        totalSeats: Number(r.total_seats), ticketsSold: Number(r.tickets_sold), seatsHeld: Number(r.seats_held),
        seatsAvailable: Number(r.seats_available), confirmedBookings: Number(r.confirmed_bookings),
        revenue: Number(r.revenue),
      })),
    };
  }

  return { get, listEvents };
}

module.exports = { createDashboardRepo };
