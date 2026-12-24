'use strict';

/**
 * Events endpoints (docs/02_API_CONTRACT.md, Events section):
 *   GET /events            (public)  200 { items, page, limit, total }
 *   GET /events/:eventId   (public)  200 detail + availability · 404 · 503
 */

const express = require('express');
const { ApiError } = require('../errors/codes');
const { validateSearch, validateEventId } = require('../events/validation');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function createEventsRouter({ events }) {
  const router = express.Router();

  router.get('/', wrap(async (req, res) => {
    const params = validateSearch(req.query);
    res.status(200).json(await events.search(params));
  }));

  router.get('/:eventId', wrap(async (req, res) => {
    const eventId = validateEventId(req.params.eventId);
    const event = await events.findById(eventId);
    if (!event) throw new ApiError('NOT_FOUND', 'Event not found.');
    const availability = await events.availability(eventId);
    res.status(200).json({ ...event, availability });
  }));

  return router;
}

module.exports = { createEventsRouter };
