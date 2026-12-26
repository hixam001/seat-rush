'use strict';

/** Browser tests for every screen of the web frontend. */
const test = require('node:test');
const assert = require('node:assert');
const { startUi } = require('./browser');

let ui;
let stack;
let organizer;
let other;
let customer;
let admin;
let boxOffice;
let main;
let rival;

const see = (locator) => locator.first().waitFor({ state: 'visible' });
const gone = (locator) => locator.first().waitFor({ state: 'detached' });
const heading = (p, name) => see(p.getByRole('heading', { level: 1, name }));

test.before(async () => {
  ui = await startUi();
  stack = ui.stack;
  organizer = await stack.user('organizer');
  other = await stack.user('organizer');
  customer = await stack.user('customer');
  admin = await stack.user('admin');
  boxOffice = await stack.user('box_office');
  main = await stack.event({ title: 'Qawwali Night', organizerId: organizer.userId, seats: 16 });
  rival = await stack.event({ title: 'Cricket Final', organizerId: other.userId, city: 'Karachi', category: 'sports' });
}, { timeout: 120000 });

test.after(async () => { if (ui) await ui.stop(); });

test('register, sign in, profile, sign out, and plain-words errors', async () => {
  const p = await ui.page({ width: 390 });
  await p.goto('/#/register');
  await p.getByRole('button', { name: 'Create account' }).click();
  await see(p.getByText('Enter a valid email address.'));
  await ui.check(p);

  const email = `ui.${stack.tag}@e2e.seatrush.test`;
  const fill = async () => {
    await p.getByLabel('Email').fill(email);
    await p.getByLabel('Full name').fill('Ayesha Khan');
    await p.getByLabel('Password').fill('Passw0rd!x');
    await p.getByLabel('City (optional)').fill('Lahore');
    await p.getByRole('button', { name: 'Create account' }).click();
  };
  await fill();
  await heading(p, 'Sign in');

  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Password').fill('wrong-password');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await see(p.getByText('Email or password is incorrect.'));
  await p.getByLabel('Password').fill('Passw0rd!x');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.getByRole('link', { name: 'Account', exact: true }).click();
  for (const text of ['Ayesha Khan', email, 'customer', 'Lahore']) await see(p.getByRole('main').getByText(text, { exact: true }));
  await ui.check(p);
  await p.getByRole('button', { name: 'Sign out' }).click();
  await heading(p, 'Sign in');

  await p.getByRole('link', { name: 'Create account' }).click();
  await heading(p, 'Create an account');
  await fill();
  await see(p.getByText('An account with this email already exists.'));
});

test('search filters narrow the results and detail shows availability', async () => {
  const p = await ui.page();
  await p.goto('/#/events');
  await see(p.getByText('2 events found'));
  await ui.check(p);
  await p.getByLabel('City').fill('karachi');
  await p.getByRole('button', { name: 'Search' }).click();
  await see(p.getByText('1 event found'));
  await see(p.getByRole('link', { name: 'Cricket Final' }));
  await p.getByLabel('City').fill('Quetta');
  await p.getByRole('button', { name: 'Search' }).click();
  await see(p.getByText('No events found'));
  await p.getByRole('link', { name: 'Change filters' }).click();
  await see(p.getByText('2 events found'));
  await p.getByLabel('Category').fill('music');
  await p.getByLabel('Search', { exact: true }).fill('qawwali');
  await p.getByRole('button', { name: 'Search' }).click();
  await see(p.getByText('1 event found'));
  await p.getByRole('link', { name: 'Qawwali Night' }).click();
  await heading(p, 'Qawwali Night');
  await see(p.getByText('Available seats'));
  await see(p.getByText('No reviews yet'));
  await ui.check(p);
});

test('hold, pay, review, cancel; seventh seat refused', async () => {
  const p = await ui.signedIn(customer, { width: 390 });
  await p.goto(`/#/events/${main.eventId}/book`);
  const boxes = p.getByRole('checkbox');
  await see(boxes);
  for (let i = 0; i < 6; i += 1) await boxes.nth(i).check();
  await boxes.nth(6).click();
  assert.strictEqual(await boxes.nth(6).isChecked(), false);
  await see(p.getByText('You can choose up to 6 seats.'));
  await ui.check(p);
  for (let i = 2; i < 6; i += 1) await boxes.nth(i).uncheck();
  await p.getByRole('button', { name: 'Hold selected seats' }).click();
  await see(p.getByText(/Seats held for \d+:\d\d/));
  await ui.check(p);
  await p.getByRole('button', { name: 'Pay now' }).click();
  await see(p.getByRole('main').getByText('Confirmed', { exact: true }));

  await p.goto(`/#/events/${main.eventId}`);
  await p.getByLabel('Rating').selectOption('5');
  await p.getByLabel('Your review').fill('Great night.');
  await p.getByRole('button', { name: 'Post review' }).click();
  await see(p.getByText('Great night.'));
  await p.getByLabel('Rating').selectOption('4');
  await p.getByLabel('Your review').fill('Again.');
  await p.getByRole('button', { name: 'Post review' }).click();
  await see(p.getByText('You have already reviewed this event.'));
  await ui.check(p);

  await p.getByRole('link', { name: 'My bookings' }).click();
  await p.getByRole('link', { name: /View booking/ }).click();
  await p.getByRole('button', { name: 'Cancel booking' }).click();
  await ui.check(p);
  await p.getByRole('button', { name: 'Yes, cancel it' }).click();
  await see(p.getByRole('main').getByText('Cancelled', { exact: true }));
  await see(p.getByText('refunded (card)'));
});

test('a taken seat is reported in plain words and the list refreshes', async () => {
  const p = await ui.signedIn(customer);
  await p.goto(`/#/events/${main.eventId}/book`);
  const first = p.getByRole('checkbox').first();
  await first.check();
  const seatId = Number(await first.getAttribute('value'));
  const held = await stack.http('POST', '/bookings', { token: admin.token, body: { eventId: main.eventId, seatIds: [seatId] } });
  assert.strictEqual(held.status, 201);
  await p.getByRole('button', { name: 'Hold selected seats' }).click();
  await see(p.getByText('Those seats are no longer available.'));
  await see(p.getByText('0 of 6 seats chosen.'));

  // Box office can look the booking up but not pay or cancel it.
  const staff = await ui.signedIn(boxOffice);
  await staff.goto('/#/bookings');
  await staff.getByLabel('Booking number').fill(String(held.body.bookingId));
  await staff.getByRole('button', { name: 'Find booking' }).click();
  await see(staff.getByText(/Seats held for/));
  assert.strictEqual(await staff.getByRole('button', { name: 'Pay now' }).count(), 0);
  await ui.check(staff);

  // Another customer cannot see it at all.
  const stranger = await ui.signedIn(await stack.user('customer'));
  await stranger.goto(`/#/bookings/${held.body.bookingId}`);
  await see(stranger.getByText('You do not have access to this.'));
  await stranger.goto('/#/bookings');
  await see(stranger.getByText('You have no bookings yet'));
});

test('concurrency demo: 20 requests for 2 seats, exactly one wins', async () => {
  const p = await ui.signedIn(customer);
  await p.getByRole('link', { name: 'Concurrency demo' }).click();
  await heading(p, 'Concurrency demo');
  await p.getByLabel('Event', { exact: true }).selectOption({ label: 'Cricket Final' });
  for (const buyers of ['1', '3']) {
    await p.getByLabel('Demo buyers').fill(buyers);
    await p.getByRole('button', { name: 'Start the rush' }).click();
    await see(p.getByText('Check passed: no seat was sold twice.'));
    const figure = async (name) => p.getByRole('term').filter({ hasText: name }).locator('xpath=..').getByRole('definition').innerText();
    assert.strictEqual(await figure('Succeeded'), '1');
    assert.strictEqual(await figure('Failed'), '19');
    await ui.check(p);
    await p.getByRole('button', { name: 'Release the held seats' }).click();
    await gone(p.getByRole('button', { name: 'Release the held seats' }));
  }
  const map = await stack.http('GET', `/events/${rival.eventId}/seats?status=available`, { token: customer.token });
  assert.strictEqual(map.body.seats.length, 12);
});

test('organizer sees own events and dashboard, including Mongo outage', async () => {
  const p = await ui.signedIn(organizer);
  await p.getByRole('link', { name: 'My events' }).click();
  await see(p.getByRole('link', { name: 'Dashboard for Qawwali Night' }));
  assert.strictEqual(await p.getByText('Cricket Final').count(), 0);
  await ui.check(p);
  await p.getByRole('link', { name: 'Dashboard for Qawwali Night' }).click();
  await heading(p, 'Qawwali Night');
  await see(p.getByText('Great night.'));
  await ui.check(p);
  await p.goto(`/#/organizer/${rival.eventId}`);
  await see(p.getByText('You can only see dashboards for your own events.'));

  const broken = await stack.extraApp({ MONGO_URI: 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=500' });
  const q = await ui.signedIn(organizer, { base: broken.baseUrl.replace('/api/v1', '') });
  await q.goto(`/#/organizer/${main.eventId}`);
  await see(q.getByText('Ratings are unavailable right now'));
  await see(q.getByText('Seats sold'));
});

test('admin sees staff hierarchy and sales, deletes a review; others are refused', async () => {
  const boss = await stack.staff({ firstName: 'Sara', lastName: 'Ali' });
  await stack.staff({ firstName: 'Omar', lastName: 'Khan', managerId: boss.staffId });
  const buy = await stack.http('POST', '/bookings', { token: customer.token, body: { eventId: main.eventId, quantity: 2 } });
  await stack.http('POST', `/bookings/${buy.body.bookingId}/pay`, { token: customer.token, body: { method: 'card' } });
  await stack.refreshDailySales();

  const p = await ui.signedIn(admin);
  await p.getByRole('link', { name: 'Admin' }).click();
  await see(p.getByRole('row').filter({ hasText: 'Omar Khan' }).getByText('Sara Ali'));
  await see(p.getByRole('table', { name: 'Daily sales' }).getByText('PKR 5,000').first());
  await ui.check(p);
  await p.getByLabel('From', { exact: true }).fill('2030-02-02');
  await p.getByLabel('To', { exact: true }).fill('2030-01-01');
  await p.getByRole('button', { name: 'Show sales' }).click();
  await see(p.getByText('The end date must not be before the start date.'));

  await p.goto(`/#/events/${main.eventId}`);
  await p.getByRole('button', { name: 'Delete review' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Delete review' }).click();
  await see(p.getByText('No reviews yet'));

  for (const user of [customer, boxOffice]) {
    const q = await ui.signedIn(user);
    await q.goto('/#/admin');
    await see(q.getByText('Your account does not have permission to see this page.'));
    assert.strictEqual(await q.getByRole('button', { name: 'Delete review' }).count(), 0);
  }
});

test('API paths keep their JSON 404 and the app is served at /', async () => {
  const api = await stack.http('GET', '/no-such-route');
  assert.strictEqual(api.code, 'NOT_FOUND');
  const root = await fetch(`${ui.origin}/`, { headers: { accept: 'text/html' } });
  assert.strictEqual(root.status, 200);
  assert.match(await root.text(), /<title>SeatRush<\/title>/);
});

test('organizer creates an event that goes on sale', async () => {
  const p = await ui.signedIn(organizer);
  await p.goto('/#/organizer');
  await p.getByRole('link', { name: 'Create event' }).click();
  await heading(p, 'Create event');
  await ui.check(p);
  await p.getByLabel('Event name').fill('Button Made Night');
  await p.getByLabel('Date and time').fill('2027-05-01T19:00');
  await p.getByLabel('Seats on sale').fill('5');
  await p.getByRole('button', { name: 'Create event' }).click();
  await heading(p, 'Button Made Night');
  await p.goto('/#/organizer');
  await see(p.getByRole('link', { name: 'Dashboard for Button Made Night' }));
});
