'use strict';

/**
 * End-to-end user flows A-D from docs/05_APP_FLOW.md, run over HTTP against
 * the real app process (see e2e/harness.js). Tests in this file share one
 * stack and run in order; each flow builds on the previous one.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startStack } = require('./harness');

const PASSWORD = 'S3cure-pass';

describe('e2e: documented user flows', { concurrency: false }, () => {
  let s;
  const st = {};
  const expectError = (res, status, code) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    if (code) assert.equal(res.code, code, JSON.stringify(res.body));
  };

  before(async () => {
    s = await startStack();
    st.organizer = await s.user('organizer');
    st.otherOrganizer = await s.user('organizer');
    st.boxOffice = await s.user('box_office');
    st.admin = await s.user('admin');
    st.event = (await s.event({ title: 'Qawwali Night', organizerId: st.organizer.userId })).eventId;
    st.draft = (await s.event({ title: 'Secret Draft', organizerId: st.organizer.userId, status: 'draft' })).eventId;
    st.cancelled = (await s.event({ title: 'Cancelled Comedy', organizerId: st.organizer.userId,
      status: 'cancelled', category: 'comedy', city: 'Karachi' })).eventId;
  });

  after(async () => { if (s) await s.stop(); });

  test('Flow A: register, log in, use the token', async () => {
    const reg = await s.http('POST', '/auth/register', {
      body: { email: `ayesha.${s.tag}@example.com`, password: PASSWORD, fullName: 'Ayesha Khan', city: 'Lahore' },
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    assert.equal(reg.body.role, 'customer');
    assert.ok(Number.isInteger(reg.body.userId));
    const dup = await s.http('POST', '/auth/register', {
      body: { email: `AYESHA.${s.tag}@example.com`, password: PASSWORD, fullName: 'Ayesha Again', city: 'Lahore' },
    });
    expectError(dup, 409, 'EMAIL_TAKEN');
    expectError(await s.http('POST', '/auth/register', { body: { email: 'nope', password: 'short', fullName: '' } }),
      400, 'VALIDATION_ERROR');
    expectError(await s.http('POST', '/auth/register', { raw: '{bad json' }), 400);

    const login = await s.http('POST', '/auth/login', { body: { email: `ayesha.${s.tag}@example.com`, password: PASSWORD } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.expiresIn, 3600);
    assert.deepEqual(login.body.user, { userId: reg.body.userId, role: 'customer' });
    st.ayesha = { userId: reg.body.userId, token: login.body.token };
    expectError(await s.http('POST', '/auth/login', { body: { email: `ayesha.${s.tag}@example.com`, password: 'wrong-pass' } }),
      401, 'UNAUTHENTICATED');
    expectError(await s.http('POST', '/auth/login', { body: { email: 'ayesha' } }), 400, 'VALIDATION_ERROR');

    const seats = await s.http('GET', `/events/${st.event}/seats`, { token: st.ayesha.token });
    assert.equal(seats.status, 200);
    expectError(await s.http('GET', `/events/${st.event}/seats`), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', `/events/${st.event}/seats`, { token: 'not.a.jwt' }), 401, 'UNAUTHENTICATED');

    const bilal = await s.http('POST', '/auth/register', {
      body: { email: `bilal.${s.tag}@example.com`, password: PASSWORD, fullName: 'Bilal Raza', city: 'Lahore' },
    });
    assert.equal(bilal.status, 201);
    const bl = await s.http('POST', '/auth/login', { body: { email: `bilal.${s.tag}@example.com`, password: PASSWORD } });
    st.bilal = { userId: bilal.body.userId, token: bl.body.token };
  });

  test('Flow B: find an event, hold seats, pay, see it confirmed', async () => {
    const found = await s.http('GET', '/events?city=lahore&q=qawwali');
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.equal(found.body.total, 1);
    assert.equal(found.body.items[0].eventId, st.event);
    assert.equal(found.body.items[0].venueName, 'Qawwali Night Hall');
    const all = await s.http('GET', '/events?page=1&limit=10');
    assert.deepEqual(all.body.items.map((e) => e.eventId).sort((a, b) => a - b), [st.event, st.cancelled]);
    const near = await s.http('GET', '/events?nearLat=31.52&nearLng=74.35&radiusKm=5&category=music');
    assert.deepEqual(near.body.items.map((e) => e.eventId), [st.event]);
    assert.deepEqual((await s.http('GET', '/events?city=Quetta')).body.items, []);
    expectError(await s.http('GET', '/events?limit=1000'), 400, 'VALIDATION_ERROR');

    const detail = await s.http('GET', `/events/${st.event}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.title, 'Qawwali Night');
    assert.deepEqual(detail.body.availability, { available: 12, held: 0, sold: 0 });
    expectError(await s.http('GET', `/events/${st.draft}`), 404, 'NOT_FOUND');
    expectError(await s.http('GET', '/events/999999'), 404, 'NOT_FOUND');
    expectError(await s.http('GET', '/events/abc'), 400, 'VALIDATION_ERROR');

    const seats = await s.http('GET', `/events/${st.event}/seats?section=A`, { token: st.ayesha.token });
    assert.equal(seats.status, 200);
    assert.equal(seats.body.seats.length, 6);
    assert.ok(seats.body.seats.every((x) => x.section === 'A' && x.status === 'available'));
    st.seatIds = seats.body.seats.map((x) => x.seatId);
    expectError(await s.http('GET', '/events/999999/seats', { token: st.ayesha.token }), 404, 'NOT_FOUND');
    expectError(await s.http('GET', `/events/${st.event}/seats?status=lost`, { token: st.ayesha.token }),
      400, 'VALIDATION_ERROR');

    const token = st.ayesha.token;
    const hold = await s.http('POST', '/bookings', { token, body: { eventId: st.event, seatIds: st.seatIds.slice(0, 2) } });
    assert.equal(hold.status, 201, JSON.stringify(hold.body));
    assert.equal(hold.body.status, 'pending');
    assert.equal(hold.body.totalAmount, 5000);
    assert.ok(Date.parse(hold.body.expiresAt) > Date.now());
    st.booking = hold.body.bookingId;
    expectError(await s.http('POST', '/bookings', { token: st.bilal.token, body: { eventId: st.event, seatIds: [st.seatIds[1]] } }),
      409, 'SEAT_UNAVAILABLE');
    expectError(await s.http('POST', '/bookings', { token, body: { eventId: st.event, seatIds: [st.seatIds[2]], quantity: 1 } }),
      400, 'VALIDATION_ERROR');
    expectError(await s.http('POST', '/bookings', { token, body: { eventId: st.event, quantity: 7 } }), 400, 'VALIDATION_ERROR');
    expectError(await s.http('POST', '/bookings', { token, body: { eventId: 999999, quantity: 1 } }), 404, 'NOT_FOUND');
    expectError(await s.http('POST', '/bookings', { token, body: { eventId: st.cancelled, quantity: 1 } }), 409, 'EVENT_NOT_ON_SALE');
    expectError(await s.http('POST', '/bookings', { body: { eventId: st.event, quantity: 1 } }), 401, 'UNAUTHENTICATED');

    const pay = `/bookings/${st.booking}/pay`;
    expectError(await s.http('POST', pay, { token: st.bilal.token, body: { method: 'card' } }), 403, 'FORBIDDEN');
    expectError(await s.http('POST', pay, { token, body: { method: 'bitcoin' } }), 400, 'VALIDATION_ERROR');
    expectError(await s.http('POST', pay, { body: { method: 'card' } }), 401, 'UNAUTHENTICATED');
    expectError(await s.http('POST', '/bookings/999999/pay', { token, body: { method: 'card' } }), 404, 'NOT_FOUND');
    const paid = await s.http('POST', pay, { token, body: { method: 'card' } });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.status, 'confirmed');
    assert.ok(paid.body.paymentId && paid.body.confirmedAt);
    expectError(await s.http('POST', pay, { token, body: { method: 'card' } }), 409, 'INVALID_STATE');

    const view = await s.http('GET', `/bookings/${st.booking}`, { token });
    assert.equal(view.status, 200);
    assert.equal(view.body.status, 'confirmed');
    assert.equal(view.body.payment.status, 'succeeded');
    assert.equal((await s.http('GET', `/bookings/${st.booking}`, { token: st.boxOffice.token })).status, 200);
    assert.equal((await s.http('GET', `/bookings/${st.booking}`, { token: st.admin.token })).status, 200);
    expectError(await s.http('GET', `/bookings/${st.booking}`, { token: st.bilal.token }), 403, 'FORBIDDEN');
    expectError(await s.http('GET', `/bookings/${st.booking}`), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', '/bookings/999999', { token }), 404, 'NOT_FOUND');
    expectError(await s.http('GET', '/bookings/abc', { token }), 400, 'VALIDATION_ERROR');
    assert.deepEqual((await s.http('GET', `/events/${st.event}`)).body.availability, { available: 10, held: 0, sold: 2 });

    // Step 6: the outbox worker mirrors the booking and creates a notification.
    const snap = await s.eventually(() => s.mongoDb.collection('booking_snapshots')
      .findOne({ pgBookingId: st.booking, status: 'confirmed' }));
    assert.equal(snap.user.pgUserId, st.ayesha.userId);
    await s.eventually(() => s.mongoDb.collection('notifications')
      .findOne({ pgUserId: st.ayesha.userId, type: 'booking.confirmed' }));
  });

  test('Flow B: a late payment gets 409 HOLD_EXPIRED', async () => {
    const hold = await s.http('POST', '/bookings', { token: st.bilal.token, body: { eventId: st.event, quantity: 1 } });
    assert.equal(hold.status, 201, JSON.stringify(hold.body));
    await s.admin.query("UPDATE bookings SET expires_at = now() - INTERVAL '1 minute' WHERE booking_id = $1",
      [hold.body.bookingId]);
    expectError(await s.http('POST', `/bookings/${hold.body.bookingId}/pay`, { token: st.bilal.token, body: { method: 'wallet' } }),
      409, 'HOLD_EXPIRED');
  });

  test('Flow C: cancel bookings and review the event', async () => {
    const hold = await s.http('POST', '/bookings', { token: st.bilal.token, body: { eventId: st.event, quantity: 2 } });
    assert.equal(hold.status, 201, JSON.stringify(hold.body));
    const cancel = `/bookings/${hold.body.bookingId}/cancel`;
    expectError(await s.http('POST', cancel, { token: st.ayesha.token }), 403, 'FORBIDDEN');
    expectError(await s.http('POST', cancel), 401, 'UNAUTHENTICATED');
    expectError(await s.http('POST', '/bookings/999999/cancel', { token: st.bilal.token }), 404, 'NOT_FOUND');
    const before = (await s.http('GET', `/events/${st.event}`)).body.availability.available;
    const done = await s.http('POST', cancel, { token: st.bilal.token });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body, { bookingId: hold.body.bookingId, status: 'cancelled' });
    assert.equal((await s.http('GET', `/events/${st.event}`)).body.availability.available, before + 2);
    expectError(await s.http('POST', cancel, { token: st.bilal.token }), 409, 'INVALID_STATE');

    // A confirmed booking can be cancelled too; its payment is refunded.
    const h2 = await s.http('POST', '/bookings', { token: st.bilal.token, body: { eventId: st.event, quantity: 1 } });
    assert.equal((await s.http('POST', `/bookings/${h2.body.bookingId}/pay`, { token: st.bilal.token, body: { method: 'cash' } })).status, 200);
    assert.equal((await s.http('POST', `/bookings/${h2.body.bookingId}/cancel`, { token: st.bilal.token })).status, 200);
    const { rows } = await s.admin.query('SELECT status FROM payments WHERE booking_id = $1', [h2.body.bookingId]);
    assert.equal(rows[0].status, 'refunded');

    const review = { rating: 5, title: 'Unforgettable', body: 'Great sound and seating.' };
    const path = `/events/${st.event}/reviews`;
    expectError(await s.http('POST', path, { token: st.bilal.token, body: review }), 403, 'FORBIDDEN');
    expectError(await s.http('POST', path, { body: review }), 401, 'UNAUTHENTICATED');
    expectError(await s.http('POST', path, { token: st.ayesha.token, body: { rating: 6, body: 'x' } }), 400, 'VALIDATION_ERROR');
    expectError(await s.http('POST', '/events/999999/reviews', { token: st.ayesha.token, body: review }), 404, 'NOT_FOUND');
    const created = await s.http('POST', path, { token: st.ayesha.token, body: review });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.eventId, st.event);
    assert.equal(created.body.rating, 5);
    assert.ok(created.body.reviewId && created.body.createdAt);
    expectError(await s.http('POST', path, { token: st.ayesha.token, body: review }), 409, 'ALREADY_REVIEWED');
    assert.deepEqual((await s.http('GET', `/events/${st.event}`)).body.rating, { avg: 5, count: 1 });
  });

  test('Flow D: organizer dashboard combines both databases', async () => {
    const path = `/organizer/events/${st.event}/dashboard`;
    const dash = await s.http('GET', path, { token: st.organizer.token });
    assert.equal(dash.status, 200, JSON.stringify(dash.body));
    assert.equal(dash.body.eventId, st.event);
    assert.equal(dash.body.title, 'Qawwali Night');
    assert.equal(dash.body.ticketsSold, 2);
    assert.equal(dash.body.revenue, 5000);
    assert.deepEqual(dash.body.ratings, { avg: 5, count: 1 });
    assert.equal(dash.body.recentReviews[0].title, 'Unforgettable');
    assert.deepEqual(dash.body.sources, { postgres: 'ok', mongo: 'ok' });
    assert.equal((await s.http('GET', path, { token: st.admin.token })).status, 200);
    expectError(await s.http('GET', path, { token: st.otherOrganizer.token }), 403, 'FORBIDDEN');
    expectError(await s.http('GET', path, { token: st.ayesha.token }), 403, 'FORBIDDEN');
    expectError(await s.http('GET', path), 401, 'UNAUTHENTICATED');
    expectError(await s.http('GET', '/organizer/events/999999/dashboard', { token: st.admin.token }), 404, 'NOT_FOUND');
    expectError(await s.http('GET', '/organizer/events/abc/dashboard', { token: st.admin.token }), 400, 'VALIDATION_ERROR');
  });

  test('Flow D/E: MongoDB down degrades, PostgreSQL down returns 503', async () => {
    const noMongo = await s.extraApp({ MONGO_URI: `mongodb://127.0.0.1:${await s.freePort()}` });
    const dash = await s.http('GET', `/organizer/events/${st.event}/dashboard`, { token: st.organizer.token, baseUrl: noMongo.baseUrl });
    assert.equal(dash.status, 200, JSON.stringify(dash.body));
    assert.equal(dash.body.ratings, null);
    assert.deepEqual(dash.body.recentReviews, []);
    assert.deepEqual(dash.body.sources, { postgres: 'ok', mongo: 'unavailable' });
    expectError(await s.http('GET', '/events', { baseUrl: noMongo.baseUrl }), 503, 'DB_UNAVAILABLE');
    const hold = await s.http('POST', '/bookings', { token: st.ayesha.token, baseUrl: noMongo.baseUrl,
      body: { eventId: st.event, quantity: 1 } });
    assert.equal(hold.status, 201, 'bookings continue while MongoDB is down');

    const noPg = await s.extraApp({ PG_PORT: String(await s.freePort()) });
    expectError(await s.http('GET', `/organizer/events/${st.event}/dashboard`, { token: st.organizer.token, baseUrl: noPg.baseUrl }),
      503, 'DB_UNAVAILABLE');
    expectError(await s.http('POST', '/bookings', { token: st.ayesha.token, baseUrl: noPg.baseUrl,
      body: { eventId: st.event, quantity: 1 } }), 503, 'DB_UNAVAILABLE');
    expectError(await s.http('POST', '/auth/login', { baseUrl: noPg.baseUrl, body: { email: 'a@b.co', password: PASSWORD } }),
      503, 'DB_UNAVAILABLE');
  });
});
