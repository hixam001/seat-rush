'use strict';

/**
 * Organizer dashboard (docs/02_API_CONTRACT.md):
 *   GET /organizer/events                     organizer (own events) or admin (all)
 *       200 { items } · 400 · 401 · 403 · 503
 *   GET /organizer/events/:eventId/dashboard  event owner or admin
 *       200 dashboard · 400 · 401 · 403 · 404 · 503 (PostgreSQL down)
 */

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { validateEventId } = require('../events/validation');
const { validateNoQuery } = require('../bookings/validation');
const { ApiError } = require('../errors/codes');

function createDashboardRouter({ dashboard, tokens }) {
  const router = express.Router();

  router.get('/events', requireAuth(tokens), (req, res, next) => {
    Promise.resolve()
      .then(() => {
        const { role, userId } = req.auth;
        if (role !== 'organizer' && role !== 'admin') {
          throw new ApiError('FORBIDDEN', 'Only organizers and admins can list events they manage.');
        }
        validateNoQuery(req.query);
        return dashboard.listEvents(role === 'admin' ? null : Number(userId));
      })
      .then((body) => res.json(body))
      .catch(next);
  });

  router.get('/events/:eventId/dashboard', requireAuth(tokens), (req, res, next) => {
    Promise.resolve()
      .then(() => dashboard.get(validateEventId(req.params.eventId), req.auth))
      .then((body) => res.json(body))
      .catch(next);
  });

  return router;
}

module.exports = { createDashboardRouter };
