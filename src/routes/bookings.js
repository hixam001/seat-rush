'use strict';

/**
 * Booking endpoints (docs/02_API_CONTRACT.md, Bookings section). All require auth.
 *   GET  /events/:eventId/seats      200 { eventId, seats } · 401 · 404
 *   POST /bookings                   201 booking · 400 · 401 · 404 · 409 · 503
 *   POST /bookings/:bookingId/pay    200 { bookingId, status, paymentId, confirmedAt } · 400 · 401 · 403 · 404 · 409
 *   POST /bookings/:bookingId/cancel 200 { bookingId, status } · 401 · 403 · 404 · 409
 *   GET  /bookings                   200 { items, page, limit, total } · 400 · 401 (caller's own, newest first)
 *   GET  /bookings/:bookingId        200 booking · 400 · 401 · 403 · 404 (owner, box_office, admin)
 * userId always comes from the token, never from the body.
 */

const express = require('express');
const { ApiError } = require('../errors/codes');
const { requireAuth } = require('../middleware/auth');
const { validateEventId } = require('../events/validation');
const {
  validateSeatQuery, validateBookingRequest, validateBookingId, validatePaymentRequest, validateListQuery,
} = require('../bookings/validation');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/** Mounted at /events/:eventId/seats (mergeParams). */
function createSeatsRouter({ bookings, tokens }) {
  const router = express.Router({ mergeParams: true });
  router.get('/', requireAuth(tokens), wrap(async (req, res) => {
    const eventId = validateEventId(req.params.eventId);
    const query = validateSeatQuery(req.query);
    const seats = await bookings.seats(eventId, query);
    if (!seats) throw new ApiError('NOT_FOUND', 'Event not found.');
    res.status(200).json({ eventId, seats });
  }));
  return router;
}

/** Mounted at /bookings. */
function createBookingsRouter({ bookings, tokens }) {
  const router = express.Router();
  router.use(requireAuth(tokens));

  router.post('/', wrap(async (req, res) => {
    const input = validateBookingRequest(req.body, bookings.maxSeats);
    const b = await bookings.create({ userId: req.auth.userId, ...input });
    res.status(201).json({
      bookingId: b.bookingId, status: b.status, eventId: b.eventId,
      seats: b.seats, totalAmount: b.totalAmount, expiresAt: b.expiresAt,
    });
  }));

  router.get('/', wrap(async (req, res) => {
    const query = validateListQuery(req.query);
    res.status(200).json(await bookings.listForUser(req.auth.userId, query));
  }));

  router.get('/:bookingId', wrap(async (req, res) => {
    const bookingId = validateBookingId(req.params.bookingId);
    res.status(200).json(await bookings.get(bookingId, req.auth));
  }));

  router.post('/:bookingId/pay', wrap(async (req, res) => {
    const bookingId = validateBookingId(req.params.bookingId);
    const { method } = validatePaymentRequest(req.body);
    res.status(200).json(await bookings.pay(bookingId, req.auth.userId, method));
  }));

  router.post('/:bookingId/cancel', wrap(async (req, res) => {
    const bookingId = validateBookingId(req.params.bookingId);
    res.status(200).json(await bookings.cancel(bookingId, req.auth.userId));
  }));

  return router;
}

module.exports = { createSeatsRouter, createBookingsRouter };
