'use strict';

/** Browser test for Under the hood mode, on an app started with DEMO_MODE=true. */
const test = require('node:test');
const assert = require('node:assert');
const { startUi } = require('./browser');

let ui;
let stack;
let base;
let event;
let customer;

const see = (locator) => locator.first().waitFor({ state: 'visible' });

test.before(async () => {
  ui = await startUi();
  stack = ui.stack;
  customer = await stack.user('customer');
  const organizer = await stack.user('organizer');
  event = await stack.event({ title: 'Qawwali Night', organizerId: organizer.userId, seats: 8 });
  const app = await stack.extraApp({ DEMO_MODE: 'true' });
  base = app.baseUrl.replace('/api/v1', '');
}, { timeout: 120000 });

test.after(async () => { if (ui) await ui.stop(); });

test('with DEMO_MODE off there is no panel, no link and no demo data', async () => {
  const p = await ui.signedIn(customer);
  await p.goto('/#/under-the-hood');
  await see(p.getByText('Under the hood mode is off.'));
  assert.strictEqual(await p.getByText('what your actions did').count(), 0);
  assert.strictEqual((await fetch(`${ui.origin}/api/v1/demo/traces?ids=x`)).status, 404);
  await ui.check(p);
});

test('the race shows a timeline, the panel explains the SQL, the live view shows both databases', async () => {
  const p = await ui.signedIn(customer, { base });
  await p.goto('/#/demo');
  await p.getByLabel('Simultaneous requests').fill('6');
  await p.getByRole('button', { name: 'Start the rush' }).click();
  await see(p.getByText('Check passed: no seat was sold twice.'));
  await see(p.getByRole('heading', { name: 'Race timeline' }));
  assert.strictEqual(await p.locator('.race li').count(), 6);
  assert.strictEqual(await p.locator('.race__run--won').count(), 1);

  await p.getByText('Under the hood: what your actions did').click();
  await p.locator('.hood__list summary', { hasText: 'POST /api/v1/bookings' }).first().click();
  await see(p.locator('.hood__list').getByText(/Locks the chosen seat rows/));
  await ui.check(p);

  await p.getByRole('link', { name: 'See both databases for this event' }).click();
  await see(p.getByRole('heading', { name: 'Booking copies (MongoDB booking_snapshots)' }));
  await see(p.getByRole('cell', { name: 'booking.held' }));
  await see(p.getByRole('cell', { name: /INSERT/ }));
  await ui.check(p);
  const body = await p.getByRole('main').innerText();
  assert.ok(!body.includes(customer.email), 'no email addresses on screen');
});

test('on a narrow screen nothing scrolls sideways, and state needs a sign-in', async () => {
  const p = await ui.signedIn(customer, { base, width: 390 });
  await p.goto(`/#/under-the-hood?event=${event.eventId}`);
  await see(p.getByRole('heading', { name: 'Seats taken (PostgreSQL event_seats)' }));
  await ui.check(p);
  assert.strictEqual((await fetch(`${base}/api/v1/demo/events/${event.eventId}/state`)).status, 401);
});
