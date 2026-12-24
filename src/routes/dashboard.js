'use strict';

/**
 * Organizer dashboard (docs/02_API_CONTRACT.md):
 *   GET /organizer/events/:eventId/dashboard  event owner or admin
 *       200 dashboard · 400 · 401 · 403 · 404 · 503 (PostgreSQL down)
 */

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { validateEventId } = require('../events/validation');

function createDashboardRouter({ dashboard, tokens }) {
  const router = express.Router();

  router.get('/events/:eventId/dashboard', requireAuth(tokens), (req, res, next) => {
    Promise.resolve()
      .then(() => dashboard.get(validateEventId(req.params.eventId), req.auth))
      .then((body) => res.json(body))
      .catch(next);
  });

  return router;
}

module.exports = { createDashboardRouter };
