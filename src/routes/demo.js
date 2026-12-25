'use strict';

/**
 * Under the hood endpoints. `GET /demo/config` always exists so the frontend can
 * ask; the rest exist only when DEMO_MODE is on.
 */

const express = require('express');
const { ApiError } = require('../errors/codes');
const { requireAuth } = require('../middleware/auth');

const MAX_IDS = 100;

function createDemoRouter({ demo, tokens }) {
  const router = express.Router();
  router.get('/config', (_req, res) => res.json({ enabled: Boolean(demo) }));
  if (!demo) return router;

  router.get('/traces', (req, res) => {
    const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, MAX_IDS);
    res.json({ items: demo.tracer.byIds(ids) });
  });

  router.get('/events/:eventId/state', requireAuth(tokens), (req, res, next) => {
    const eventId = Number(req.params.eventId);
    if (!Number.isInteger(eventId) || eventId < 1 || eventId > 2147483647) {
      return next(new ApiError('VALIDATION_ERROR', 'eventId must be a positive integer.'));
    }
    return demo.state.get(eventId).then((state) => res.json(state), next);
  });

  return router;
}

module.exports = { createDemoRouter };
