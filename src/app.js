'use strict';

/**
 * Express application factory and process entry point.
 * Routes are mounted under /api/v1 (contract base path) and /api (alias).
 */

const path = require('node:path');
const express = require('express');
const { createAuthRouter } = require('./routes/auth');
const { createEventsRouter } = require('./routes/events');
const { createSeatsRouter, createBookingsRouter } = require('./routes/bookings');
const { createReviewsRouter, createEventReviewsRouter } = require('./routes/reviews');
const { createDashboardRouter } = require('./routes/dashboard');
const { createAdminRouter } = require('./routes/admin');
const { createDemoRouter } = require('./routes/demo');
const { notFound, errorHandler } = require('./middleware/errors');

/**
 * @param {object} deps
 * @param {object} deps.users   users repository (create, findByEmail, findById)
 * @param {object} deps.tokens  token service (sign, verify, revoke)
 * @param {object} [deps.events] events repository (search, findById, availability)
 * @param {object} [deps.bookings] bookings repository (seats, create, cancel, maxSeats)
 * @param {object} [deps.reviews] reviews repository (create, list, findById, remove)
 * @param {object} [deps.dashboard] dashboard repository (get, listEvents)
 * @param {object} [deps.admin] admin repository (staff, dailySales)
 * @param {object} [deps.demo] { tracer, state }: Under the hood mode, only when DEMO_MODE is on
 * @param {number} [deps.bcryptRounds]
 * @param {object} [deps.logger]
 */
function createApp({ users, tokens, events, bookings, reviews, dashboard, admin, demo, bcryptRounds, logger } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  // After the body parser, so the request's async context is kept.
  if (demo) app.use(demo.tracer.middleware);
  const demoRouter = createDemoRouter({ demo, tokens });
  app.use('/api/v1/demo', demoRouter);
  app.use('/api/demo', demoRouter);

  const auth = createAuthRouter({ users, tokens, bcryptRounds });
  app.use('/api/v1/auth', auth);
  app.use('/api/auth', auth);

  if (bookings) {
    const seatsRouter = createSeatsRouter({ bookings, tokens });
    app.use('/api/v1/events/:eventId/seats', seatsRouter);
    app.use('/api/events/:eventId/seats', seatsRouter);
    const bookingsRouter = createBookingsRouter({ bookings, tokens });
    app.use('/api/v1/bookings', bookingsRouter);
    app.use('/api/bookings', bookingsRouter);
  }

  if (events) {
    const eventsRouter = createEventsRouter({ events });
    app.use('/api/v1/events', eventsRouter);
    app.use('/api/events', eventsRouter);
  }

  if (reviews) {
    const eventReviewsRouter = createEventReviewsRouter({ reviews, tokens });
    app.use('/api/v1/events/:eventId/reviews', eventReviewsRouter);
    app.use('/api/events/:eventId/reviews', eventReviewsRouter);
    const reviewsRouter = createReviewsRouter({ reviews, tokens });
    app.use('/api/v1/reviews', reviewsRouter);
    app.use('/api/reviews', reviewsRouter);
  }

  if (dashboard) {
    const dashboardRouter = createDashboardRouter({ dashboard, tokens });
    app.use('/api/v1/organizer', dashboardRouter);
    app.use('/api/organizer', dashboardRouter);
  }

  if (admin) {
    const adminRouter = createAdminRouter({ admin, tokens });
    app.use('/api/v1/admin', adminRouter);
    app.use('/api/admin', adminRouter);
  }

  serveFrontend(app);

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}

/**
 * Static web frontend: public/ is the single-page app, web/ holds the shared
 * design system (served under /ui). /api paths are never answered from here.
 */
function serveFrontend(app) {
  const root = path.join(__dirname, '..');
  const setHeaders = (res, file) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (file.endsWith('.mjs')) res.type('text/javascript');
  };
  app.use('/ui', express.static(path.join(root, 'web'), { setHeaders }));
  app.use(express.static(path.join(root, 'public'), { setHeaders }));
  app.get(/^(?!\/(api|ui)(\/|$))/, (req, res, next) => {
    if (!(req.get('accept') || '').includes('text/html')) return next();
    return res.sendFile(path.join(root, 'public', 'index.html'));
  });
}

function main() {
  const { config } = require('./config');
  const { defaultLogger } = require('./utils/logger');
  const { createPool } = require('./db/postgres');
  const { createUsersRepo } = require('./repositories/users');
  const { createTokenService } = require('./auth/tokens');
  const { createMongo } = require('./db/mongo');
  const { createEventsRepo } = require('./repositories/events');
  const { createBookingsRepo } = require('./repositories/bookings');
  const { createReviewsRepo } = require('./repositories/reviews');
  const { createDashboardRepo } = require('./repositories/dashboard');
  const { createAdminRepo } = require('./repositories/admin');
  const { startHoldSweeper } = require('./workers/holds');

  const pool = createPool(config);
  pool.on('error', (err) => defaultLogger.error('pg pool error', { err: err.message }));
  const bookings = createBookingsRepo(pool, {
    holdMinutes: config.HOLD_MINUTES, maxSeats: config.MAX_SEATS_PER_BOOKING,
  });
  startHoldSweeper({ bookings, logger: defaultLogger });
  const demoMode = config.DEMO_MODE && config.NODE_ENV !== 'production';
  const mongo = createMongo(config, demoMode ? { monitorCommands: true } : {});
  const mongoDb = mongo.db;
  let demo;
  if (demoMode) {
    const { createTracer } = require('./demo/trace');
    const { createStateRepo } = require('./demo/state');
    const tracer = createTracer();
    tracer.instrumentPool(pool);
    tracer.instrumentMongo(mongo.client);
    demo = { tracer, state: createStateRepo({ pool, mongoDb }) };
    defaultLogger.warn('Under the hood mode is ON: for local demos only');
  }
  const app = createApp({
    users: createUsersRepo(pool),
    tokens: createTokenService({ secret: config.JWT_SECRET, expiresIn: config.JWT_EXPIRES_IN }),
    events: createEventsRepo({ mongoDb, pool }),
    bookings,
    reviews: createReviewsRepo({ mongoDb, pool, logger: defaultLogger }),
    dashboard: createDashboardRepo({ pool, mongoDb, logger: defaultLogger }),
    admin: createAdminRepo({ pool }),
    demo,
    logger: defaultLogger,
  });
  app.listen(config.PORT, () => defaultLogger.info('SeatRush API listening', { port: config.PORT }));
}

if (require.main === module) main();

module.exports = { createApp };
