'use strict';

/**
 * Admin read endpoints (docs/02_API_CONTRACT.md). Admin only: staff and sales are
 * analyst/admin data in the database roles and the app has no analyst login.
 *   GET /admin/staff                 200 { items } · 400 · 401 · 403 · 503
 *   GET /admin/reports/daily-sales   200 { from, to, items } · 400 · 401 · 403 · 503
 */

const express = require('express');
const { ApiError } = require('../errors/codes');
const { requireAuth } = require('../middleware/auth');
const { validateNoQuery, validateDateRange } = require('../bookings/validation');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function createAdminRouter({ admin, tokens }) {
  const router = express.Router();
  router.use(requireAuth(tokens));
  router.use((req, _res, next) => {
    if (req.auth.role !== 'admin') return next(new ApiError('FORBIDDEN', 'Admin only.'));
    return next();
  });

  router.get('/staff', wrap(async (req, res) => {
    validateNoQuery(req.query);
    res.status(200).json(await admin.staff());
  }));

  router.get('/reports/daily-sales', wrap(async (req, res) => {
    const range = validateDateRange(req.query);
    res.status(200).json(await admin.dailySales(range));
  }));

  return router;
}

module.exports = { createAdminRouter };
