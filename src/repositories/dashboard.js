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
const { mapBookingError } = require('./bookings');
const { mapMongoError } = require('./events');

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

  async function listVenues() {
    try {
      const { rows } = await pool.query(
        `SELECT v.venue_id, v.name, v.city, COUNT(s.seat_id)::int AS seats
           FROM venues v JOIN seats s ON s.venue_id = v.venue_id
          WHERE v.lat IS NOT NULL AND v.lng IS NOT NULL
          GROUP BY v.venue_id ORDER BY v.name`,
      );
      return { items: rows.map((r) => ({ venueId: r.venue_id, name: r.name, city: r.city, seats: r.seats })) };
    } catch (err) {
      throw mapBookingError(err);
    }
  }

  /**
   * Create an on-sale event: the event and its seats in PostgreSQL, the listing
   * in MongoDB `event_catalog`. The listing is written before COMMIT, so a
   * MongoDB failure rolls PostgreSQL back.
   */
  async function createEvent(organizerId, input) {
    const { title, category, startsAt, venueId, price, seats } = input;
    let client;
    let listed = null;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT create_event($1, $2, $3, $4, $5, $6, $7) AS id',
        [organizerId, venueId, title, category, startsAt, price, seats]);
      const eventId = Number(rows[0].id);
      const venue = (await client.query('SELECT name, city, lat, lng FROM venues WHERE venue_id = $1', [venueId])).rows[0];
      try {
        await mongoDb.collection('event_catalog').insertOne({
          pgEventId: eventId, title, category, city: venue.city, tags: [],
          venue: { pgVenueId: venueId, name: venue.name, location: { type: 'Point', coordinates: [Number(venue.lng), Number(venue.lat)] } },
          startsAt, priceFrom: price, status: 'on_sale', updatedAt: new Date(),
        });
      } catch (err) {
        throw mapMongoError(err);
      }
      listed = eventId;
      await client.query('COMMIT');
      return { eventId, title, seats };
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (listed !== null) {
        await mongoDb.collection('event_catalog').deleteOne({ pgEventId: listed })
          .catch((e) => logger.error('create event: listing not removed', { eventId: listed, err: e.message }));
      }
      throw mapBookingError(err);
    } finally {
      if (client) client.release();
    }
  }

  return { get, listEvents, listVenues, createEvent };
}

module.exports = { createDashboardRepo };
