'use strict';

/**
 * Reviews endpoints (docs/02_API_CONTRACT.md, reviews section):
 *   POST   /events/:eventId/reviews  auth, caller has a confirmed booking for the event
 *                               201 review · 400 · 401 · 403 · 404 · 409 ALREADY_REVIEWED
 *   POST   /reviews/:bookingId  auth, booking owner, confirmed booking
 *                               201 review · 400 · 401 · 403 · 404 · 409 ALREADY_REVIEWED
 *   GET    /reviews             (public) 200 { items, page, limit, total } · 400
 *   GET    /reviews/:id         (public) 200 review · 400 · 404
 *   DELETE /reviews/:id         admin only 204 · 401 · 403 · 404
 * userId always comes from the token, never from the body.
 */

const express = require('express');
const { ApiError } = require('../errors/codes');
const { requireAuth } = require('../middleware/auth');
const { validateBookingId } = require('../bookings/validation');
const { validateEventId } = require('../events/validation');
const { validateReviewInput, validateReviewQuery, validateReviewId } = require('../reviews/validation');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function requireAdmin(req, _res, next) {
  if (!req.auth || req.auth.role !== 'admin') return next(new ApiError('FORBIDDEN', 'Admin role required.'));
  return next();
}

function createReviewsRouter({ reviews, tokens }) {
  const router = express.Router();
  const auth = requireAuth(tokens);

  router.get('/', wrap(async (req, res) => {
    res.status(200).json(await reviews.list(validateReviewQuery(req.query)));
  }));

  router.get('/:id', wrap(async (req, res) => {
    const review = await reviews.findById(validateReviewId(req.params.id));
    if (!review) throw new ApiError('NOT_FOUND', 'Review not found.');
    res.status(200).json(review);
  }));

  router.post('/:bookingId', auth, wrap(async (req, res) => {
    const bookingId = validateBookingId(req.params.bookingId);
    const input = validateReviewInput(req.body);
    const review = await reviews.create({ bookingId, userId: req.auth.userId, ...input });
    res.status(201).json(review);
  }));

  router.delete('/:id', auth, requireAdmin, wrap(async (req, res) => {
    const id = validateReviewId(req.params.id);
    if (!(await reviews.remove(id))) throw new ApiError('NOT_FOUND', 'Review not found.');
    res.status(204).end();
  }));

  return router;
}

/** Mounted at /events/:eventId/reviews (documented contract path). */
function createEventReviewsRouter({ reviews, tokens }) {
  const router = express.Router({ mergeParams: true });

  router.post('/', requireAuth(tokens), wrap(async (req, res) => {
    const eventId = validateEventId(req.params.eventId);
    const input = validateReviewInput(req.body);
    const review = await reviews.createForEvent({ eventId, userId: req.auth.userId, ...input });
    res.status(201).json(review);
  }));

  return router;
}

module.exports = { createReviewsRouter, createEventReviewsRouter };
