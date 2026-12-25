'use strict';

/**
 * Deterministic seed for the `seatrush` MongoDB database.
 *
 * Planned volumes (docs/03_DATA_MODEL.md, "Planned seed volumes"): 150 catalog
 * docs, 20,000 reviews, 500,000 activity logs, 50,000 booking snapshots and
 * 20,000 notifications. `scale` shrinks everything except the catalog (tests
 * use a small scale). All people and venues are fictional, and every pg* id
 * matches db/postgres/seed.sql (see pg-mirror.js).
 */

const mirror = require('./pg-mirror');

const VOLUMES = Object.freeze({ reviews: 20000, activity_logs: 500000, booking_snapshots: 50000, notifications: 20000 });
const DAY = 86400000;
const BATCH = 5000;

/** Small seeded PRNG (mulberry32) so every run produces the same data. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];
const scaled = (n, scale) => Math.max(1, Math.round(n * scale));

const ARTISTS = ['Ustad Rehmat Ali', 'Noor Ensemble', 'The Ravi Collective', 'Sahar Band', 'Qasim & Sons',
  'Mehran Strings', 'Laila Javed', 'Indus Beat', 'Kohsar Trio', 'Saba Rizvi'];
const ATTRIBUTES = {
  music: (e) => ({ ageLimit: e % 2 ? 12 : 0, dressCode: e % 3 ? 'casual' : 'traditional', genre: pickFixed(e, ['sufi', 'pop', 'classical', 'rock']) }),
  comedy: (e) => ({ ageLimit: 16, language: pickFixed(e, ['Urdu', 'English', 'Punjabi']) }),
  theatre: (e) => ({ language: pickFixed(e, ['Urdu', 'English']), durationMinutes: 90 + (e % 4) * 15, intermission: e % 2 === 0 }),
  sports: (e) => ({ league: pickFixed(e, ['City Futsal Cup', 'Inter-Club Squash', 'Street Cricket Open']), teams: ['Falcons', 'Lions'] }),
  conference: (e) => ({ tracks: ['Cloud', 'Data', 'Security'].slice(0, 1 + (e % 3)), certificate: true }),
  festival: (e) => ({ days: 1 + (e % 3), foodStalls: 10 + (e % 20), familyFriendly: true }),
};
function pickFixed(n, arr) { return arr[n % arr.length]; }

/** Demo organizer (pg user 4998) owns event 140, as in db/postgres/seed.sql. */
const DEMO_ORGANIZER_EVENTS = { 140: 4998 };

/** One event_catalog document per PostgreSQL event. */
function catalogDocs(now) {
  return mirror.EVENTS.map((ev) => {
    const e = ev.pgEventId;
    const isQawwali = e === 12;
    const v = ev.venue;
    return {
      pgEventId: e,
      title: ev.title,
      description: isQawwali
        ? 'An evening of classic qawwali under the stars, featuring live harmonium and tabla.'
        : `${ev.title} at ${v.name}, ${v.city}. A ${ev.category} event for the whole city.`,
      category: ev.category,
      pgOrganizerId: DEMO_ORGANIZER_EVENTS[e] || ev.organizerId,
      tags: isQawwali ? ['live', 'qawwali'] : ['live', ev.category, v.city.toLowerCase()],
      city: v.city,
      venue: { pgVenueId: v.pgVenueId, name: v.name, location: { type: 'Point', coordinates: [v.lng, v.lat] } },
      startsAt: ev.startsAt,
      lineup: isQawwali
        ? [{ name: 'Ustad A', slot: '20:00' }]
        : [{ name: ARTISTS[e % 10], slot: '19:00' }, { name: ARTISTS[(e + 3) % 10], slot: '20:30' }],
      attributes: isQawwali ? { ageLimit: 12, dressCode: 'traditional' } : ATTRIBUTES[ev.category](e),
      media: [{ type: 'poster', url: `https://cdn.seatrush.example/events/${e}/poster.jpg` }],
      priceFrom: ev.basePrice,
      rating: { avg: 0, count: 0 },
      status: ev.status,
      updatedAt: now,
    };
  });
}

/** Deterministic shuffle of the confirmed bookings; reviews need a confirmed booking. */
function reviewDocs(bookings, count) {
  const rnd = prng(7);
  const confirmed = bookings.filter((b) => b.status === 'confirmed');
  for (let i = confirmed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [confirmed[i], confirmed[j]] = [confirmed[j], confirmed[i]];
  }
  const seen = new Set();
  const docs = [];
  for (const b of confirmed) {
    if (docs.length >= count) break;
    const key = `${b.pgEventId}:${b.user.pgUserId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rating = pick(rnd, [5, 5, 5, 4, 4, 4, 3, 2, 1]);
    const createdAt = new Date(b.createdAt.getTime() + (1 + Math.floor(rnd() * 20)) * DAY);
    const doc = {
      pgEventId: b.pgEventId,
      pgUserId: b.user.pgUserId,
      userName: b.user.name,
      rating,
      title: pick(rnd, rating >= 4 ? ['Unforgettable', 'Loved it', 'Great night'] : ['It was okay', 'Could be better', 'Disappointing']),
      body: pick(rnd, rating >= 4
        ? ['Great sound and seating.', 'Smooth entry and a brilliant crowd.', 'Worth every rupee.']
        : ['Long queues at the gate.', 'Sound was too loud at the back.', 'Started late.']),
      replies: [],
      helpfulVotes: Math.floor(rnd() * 40),
      createdAt,
    };
    if (rnd() < 0.1) {
      doc.replies.push({ by: 'organizer', text: 'Thank you for the feedback!', at: new Date(createdAt.getTime() + DAY) });
    }
    docs.push(doc);
  }
  return docs;
}

const OUTBOX_TYPE = { pending: 'booking.held', confirmed: 'booking.confirmed', cancelled: 'booking.cancelled', expired: 'booking.expired' };

/** Evenly spaced sample of `count` items from `arr`. */
function sample(arr, count) {
  const step = arr.length / Math.min(count, arr.length);
  return Array.from({ length: Math.min(count, arr.length) }, (_, i) => arr[Math.floor(i * step)]);
}

/** Booking snapshots exactly as the outbox worker would write them (outbox_id = booking_id in the PG seed). */
function snapshotDocs(bookings, count) {
  return sample(bookings, count).map((b) => ({
    ...b,
    timeline: [{ outboxId: b.pgBookingId, type: OUTBOX_TYPE[b.status], at: new Date(b.createdAt.getTime() + 1000) }],
  }));
}

function notificationDocs(bookings, count) {
  const rnd = prng(11);
  const confirmed = bookings.filter((b) => b.status === 'confirmed');
  return sample(confirmed, count).map((b, i) => {
    const reminder = i % 4 === 3;
    return {
      pgUserId: b.user.pgUserId,
      type: reminder ? 'event_reminder' : 'booking_confirmed',
      message: reminder
        ? `Reminder: ${b.event.title} starts soon.`
        : `Booking #${b.pgBookingId} for ${b.event.title} is confirmed.`,
      read: rnd() < 0.6,
      createdAt: new Date(b.createdAt.getTime() + (reminder ? DAY : 180000)),
    };
  });
}

const ACTIVITY_WEIGHTS = [['view_event', 0.5], ['search', 0.7], ['seat_hold', 0.85], ['checkout_start', 0.95], ['booking_confirmed', 1]];
const SEARCH_TERMS = ['qawwali', 'comedy', 'summit', 'festival', 'theatre', 'cricket', 'sufi', 'concert'];
const BROWSABLE = mirror.EVENTS.filter((e) => e.status !== 'draft').map((e) => e.pgEventId);

/** Yields activity logs in batches; all timestamps are inside the 30-day TTL window. */
function* activityBatches(count, now) {
  const rnd = prng(3);
  let batch = [];
  for (let i = 0; i < count; i += 1) {
    const r = rnd();
    const type = ACTIVITY_WEIGHTS.find(([, w]) => r < w)[0];
    const doc = { ts: new Date(now.getTime() - Math.floor(rnd() * 29 * DAY)), sessionId: `s_${(i >> 3).toString(36)}`, type, meta: {} };
    if (type === 'search') {
      doc.meta = { q: pick(rnd, SEARCH_TERMS), city: pick(rnd, mirror.CITIES) };
    } else {
      doc.pgEventId = pick(rnd, BROWSABLE);
    }
    if (type !== 'view_event' && type !== 'search') doc.pgUserId = 27 + Math.floor(rnd() * 4974);
    else if (rnd() < 0.4) doc.pgUserId = 27 + Math.floor(rnd() * 4974);
    batch.push(doc);
    if (batch.length === BATCH) { yield batch; batch = []; }
  }
  if (batch.length) yield batch;
}

async function insertAll(coll, docs) {
  for (let i = 0; i < docs.length; i += BATCH) {
    await coll.insertMany(docs.slice(i, i + BATCH), { ordered: false });
  }
}

/** Recompute event_catalog.rating from the reviews collection (an aggregation the API also uses). */
async function refreshRatings(db) {
  const stats = await db.collection('reviews').aggregate([
    { $group: { _id: '$pgEventId', avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]).toArray();
  if (stats.length === 0) return;
  await db.collection('event_catalog').bulkWrite(stats.map((s) => ({
    updateOne: { filter: { pgEventId: s._id }, update: { $set: { rating: { avg: Math.round(s.avg * 10) / 10, count: s.count } } } },
  })), { ordered: false });
}

/**
 * Insert the seed into empty collections. Returns the inserted counts.
 *
 * @param {import('mongodb').Db} db
 * @param {{scale?: number, now?: Date}} [options]
 */
async function seedSeatrush(db, { scale = 1, now = new Date() } = {}) {
  const bookings = mirror.bookings(now);
  const catalog = catalogDocs(now);
  const reviews = reviewDocs(bookings, scaled(VOLUMES.reviews, scale));
  const snapshots = snapshotDocs(bookings, scaled(VOLUMES.booking_snapshots, scale));
  const notifications = notificationDocs(bookings, scaled(VOLUMES.notifications, scale));

  await insertAll(db.collection('event_catalog'), catalog);
  await insertAll(db.collection('reviews'), reviews);
  await insertAll(db.collection('booking_snapshots'), snapshots);
  await insertAll(db.collection('notifications'), notifications);
  let activity = 0;
  for (const batch of activityBatches(scaled(VOLUMES.activity_logs, scale), now)) {
    await db.collection('activity_logs').insertMany(batch, { ordered: false });
    activity += batch.length;
  }
  await refreshRatings(db);
  return {
    event_catalog: catalog.length,
    reviews: reviews.length,
    activity_logs: activity,
    booking_snapshots: snapshots.length,
    notifications: notifications.length,
  };
}

module.exports = { VOLUMES, seedSeatrush, refreshRatings, prng };
