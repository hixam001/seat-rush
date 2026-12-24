'use strict';

/**
 * npm run demo:dry-run
 *
 * Rehearses the whole demo (docs/05_APP_FLOW.md, docs/01_SRD.md acceptance
 * check) against real PostgreSQL + MongoDB with the real app in-process:
 *   register -> login -> search -> event detail -> seat map -> book 2 seats ->
 *   pay -> outbox worker syncs the snapshot -> review -> organizer dashboard,
 * plus the 200-vs-50 race with SQL verification, a cancel, and the
 * 401 / 403 / 400 guards. Every step prints ok/FAIL; exit code 1 on any failure.
 * Uses fixture rows and a throwaway MongoDB database that are removed afterwards.
 */

const { startStack } = require('./stack');
const { normalizeCity } = require('../src/repositories/events');
const { processBatch } = require('../src/workers/outbox-core');

const steps = [];
function step(name, ok, detail = '') {
  steps.push({ name, ok: Boolean(ok) });
  process.stdout.write(`  [${ok ? 'ok' : 'FAIL'}] ${name}${detail ? ` (${detail})` : ''}\n`);
  return Boolean(ok);
}

async function drain(s) {
  let n = 0;
  for (;;) {
    const { processed } = await processBatch({ pool: s.pool, db: s.mongoDb, batchSize: 500 });
    n += processed;
    if (processed === 0) return n;
  }
}

async function journey(s) {
  const org = await s.user('organizer');
  const ev = await s.event({ seats: 60, organizerId: org.userId, title: `Dry Run Concert ${s.tag}` });
  await s.mongoDb.collection('event_catalog').insertOne({
    pgEventId: ev.eventId, title: `Dry Run Concert ${s.tag}`, category: 'music', city: normalizeCity('Lahore'),
    venue: { pgVenueId: ev.venueId, name: 'Dry Run Hall', location: { type: 'Point', coordinates: [74.35, 31.52] } },
    startsAt: new Date(Date.now() + 30 * 864e5), status: 'on_sale', priceFrom: 1000, updatedAt: new Date(),
  });

  const email = `${s.tag}.demo@it.seatrush.test`;
  s.trackEmail(email);
  const reg = await s.http('POST', '/auth/register', { body: { email, password: 'Passw0rd!x', fullName: 'Demo Customer', city: 'Lahore' } });
  step('register customer', reg.status === 201, `HTTP ${reg.status}`);
  const login = await s.http('POST', '/auth/login', { body: { email, password: 'Passw0rd!x' } });
  if (!step('login', login.status === 200 && login.body.token, `HTTP ${login.status}`)) return;
  const token = login.body.token;

  const search = await s.http('GET', '/events?city=Lahore&category=music&limit=50');
  step('search events (MongoDB catalog)', search.status === 200
    && search.body.items.some((i) => i.eventId === ev.eventId), `HTTP ${search.status}`);
  const detail = await s.http('GET', `/events/${ev.eventId}`);
  step('event detail', detail.status === 200, `HTTP ${detail.status}`);
  const seats = await s.http('GET', `/events/${ev.eventId}/seats?status=available`, { token });
  step('seat map', seats.status === 200 && seats.body.seats.length === 60, `${seats.body && seats.body.seats && seats.body.seats.length} seats`);

  const book = await s.http('POST', '/bookings', { token, body: { eventId: ev.eventId, seatIds: ev.seatIds.slice(0, 2) } });
  if (!step('book 2 seats', book.status === 201 && book.body.status === 'pending', `HTTP ${book.status}`)) return;
  const id = book.body.bookingId;
  const pay = await s.http('POST', `/bookings/${id}/pay`, { token, body: { method: 'card' } });
  step('pay -> confirmed', pay.status === 200 && pay.body.status === 'confirmed', `HTTP ${pay.status}`);
  const again = await s.http('POST', `/bookings/${id}/pay`, { token, body: { method: 'card' } });
  step('second payment rejected (409)', again.status === 409, again.code);

  const drained = await drain(s);
  const snap = await s.mongoDb.collection('booking_snapshots').findOne({ pgBookingId: id });
  step('outbox worker synced snapshot to MongoDB', snap && snap.status === 'confirmed', `${drained} rows drained`);

  const review = await s.http('POST', `/reviews/${id}`, { token, body: { rating: 5, body: 'Great show, smooth booking.' } });
  step('post review', review.status === 201, `HTTP ${review.status}`);
  const dash = await s.http('GET', `/organizer/events/${ev.eventId}/dashboard`, { token: org.token });
  step('organizer dashboard (PostgreSQL + MongoDB)', dash.status === 200 && dash.body.ticketsSold === 2
    && dash.body.ratings && dash.body.ratings.count === 1, dash.body && JSON.stringify(dash.body.ratings));

  const other = await s.user();
  step('401 when signed out', (await s.http('POST', '/bookings', { body: { eventId: ev.eventId, quantity: 1 } })).status === 401);
  step("403 on another customer's booking", (await s.http('POST', `/bookings/${id}/cancel`, { token: other.token })).status === 403);
  const otherOrg = await s.user('organizer');
  step("403 on another organizer's dashboard",
    (await s.http('GET', `/organizer/events/${ev.eventId}/dashboard`, { token: otherOrg.token })).status === 403);
  step('400 on 7 seats', (await s.http('POST', '/bookings', { token, body: { eventId: ev.eventId, quantity: 7 } })).status === 400);

  const hold = await s.http('POST', '/bookings', { token: other.token, body: { eventId: ev.eventId, seatIds: [ev.seatIds[2]] } });
  const cancel = hold.status === 201
    ? await s.http('POST', `/bookings/${hold.body.bookingId}/cancel`, { token: other.token }) : hold;
  const { rows: [seat] } = await s.pool.query(
    'SELECT status FROM event_seats WHERE event_id = $1 AND seat_id = $2', [ev.eventId, ev.seatIds[2]]);
  step('hold then cancel releases the seat', cancel.status === 200 && seat.status === 'available',
    `HTTP ${cancel.status}, seat ${seat.status}`);
}

async function race(s) {
  const ev = await s.event({ seats: 50 });
  const users = [];
  for (let i = 0; i < 200; i += 1) users.push(await s.user());
  const res = await Promise.all(users.map((u) => s.http('POST', '/bookings', { token: u.token, body: { eventId: ev.eventId, quantity: 1 } })));
  const won = res.filter((r) => r.status === 201).length;
  const lost = res.filter((r) => r.status === 409).length;
  const { rows: [v] } = await s.pool.query(
    `SELECT (SELECT COUNT(*)::int FROM booking_items WHERE event_id = $1 AND is_active) AS active,
            (SELECT COUNT(*)::int FROM (SELECT 1 FROM booking_items WHERE event_id = $1 AND is_active
              GROUP BY seat_id HAVING COUNT(*) > 1) d) AS dup`, [ev.eventId]);
  step('race: 200 clients vs 50 seats', won === 50 && lost === 150, `201=${won} 409=${lost}`);
  step('race: SQL verification', v.active === 50 && v.dup === 0, `active=${v.active} duplicates=${v.dup}`);
}

async function main() {
  process.stdout.write('SeatRush demo dry run\n');
  const s = await startStack();
  try {
    await journey(s);
    await race(s);
  } finally {
    await s.close();
  }
  const failed = steps.filter((x) => !x.ok).length;
  process.stdout.write(`${steps.length - failed}/${steps.length} steps ok\n`);
  return failed === 0 && steps.length > 0;
}

if (require.main === module) {
  main().then((ok) => { process.exitCode = ok ? 0 : 1; }).catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main };
