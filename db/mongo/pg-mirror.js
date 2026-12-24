'use strict';

/**
 * Deterministic mirror of db/postgres/seed.sql.
 *
 * PostgreSQL is the source of truth (docs/03_DATA_MODEL.md). The Mongo seed
 * must reference the same pgEventId / pgUserId / pgBookingId values, so this
 * module re-computes the exact formulas used by the PostgreSQL seed instead of
 * querying PostgreSQL (the Mongo setup must run without a PG connection).
 * If db/postgres/seed.sql changes, update this file to match.
 */

const FIRST = 'Ayesha,Bilal,Zainab,Omar,Fatima,Usman,Sana,Hamza,Maryam,Ali,Hira,Saad,Nadia,Kamran,Amina,Danish,Zara,Tariq,Rabia,Faisal'.split(',');
const LAST = 'Khan,Raza,Malik,Siddiqui,Qureshi,Sheikh,Chaudhry,Mirza,Baig,Javed,Hashmi,Iqbal,Ansari,Farooq,Butt,Niazi,Rizvi,Gillani,Awan,Shah'.split(',');
const CITIES = 'Lahore,Karachi,Islamabad,Rawalpindi,Faisalabad,Multan,Peshawar,Quetta'.split(',');
const CATEGORIES = ['music', 'comedy', 'theatre', 'sports', 'conference', 'festival'];
const TITLES = ['Sufi Mehfil', 'Stand-Up Gala', 'Tabla Fusion', 'Tech Summit', 'Drama Premiere',
  'Indie Showcase', 'Mushaira Night', 'Pitch Arena', 'Folk Concert', 'AI Forum'];

const USER_COUNT = 5000;
const EVENT_COUNT = 150;
const SEATS_PER_VENUE = 1000;
const DAY = 86400000;
const HOUR = 3600000;

// [venueId, name, city, address, lat, lng] exactly as in seed.sql.
const VENUES = [
  [1, 'Clifton Amphitheatre', 'Karachi', 'Clifton', 24.81, 67.03],
  [2, 'Margalla Hall', 'Islamabad', 'F-5', 33.73, 73.09],
  [3, 'Gulberg Arena', 'Lahore', 'Gulberg III', 31.52, 74.35],
  [4, 'Korangi Dome', 'Karachi', 'Karsaz', 24.88, 67.09],
  [5, 'Canal Pavilion', 'Lahore', 'Johar Town', 31.47, 74.27],
  [6, 'Potohar Auditorium', 'Rawalpindi', 'Saddar', 33.60, 73.05],
  [7, 'Lyallpur Theatre', 'Faisalabad', 'Canal Rd', 31.42, 73.08],
  [8, 'Bahauddin Stage', 'Multan', 'Bosan Rd', 30.22, 71.49],
  [9, 'Khyber Center', 'Peshawar', 'Hayatabad', 34.00, 71.48],
  [10, 'Chiltan Arts', 'Quetta', 'Zarghoon Rd', 30.20, 67.02],
  [11, 'Walled City Lawn', 'Lahore', 'Fort Rd', 31.59, 74.31],
  [12, 'Zero Point Hub', 'Islamabad', 'H-8', 33.68, 73.05],
].map(([pgVenueId, name, city, address, lat, lng]) => ({ pgVenueId, name, city, address, lat, lng }));

function userName(g) {
  if (g === 1) return 'Hammad Tariq';
  if (g === 2) return 'Bilal Raza';
  if (g === 101) return 'Ayesha Khan';
  return `${FIRST[(g * 7) % 20]} ${LAST[(g * 13) % 20]}`;
}

function userCity(g) {
  if (g === 1 || g === 101) return 'Lahore';
  if (g === 2) return 'Karachi';
  return CITIES[(g * 3) % 8];
}

function eventStatus(e) {
  if (e <= 5) return 'sold_out';
  if ((e >= 6 && e <= 11) || (e >= 13 && e <= 21)) return 'completed';
  if (e === 12 || (e >= 22 && e <= 140)) return 'on_sale';
  if (e <= 145) return 'draft';
  return 'cancelled';
}

function eventStartsAt(e) {
  if (e === 12) return new Date('2027-02-14T19:00:00Z');
  if ((e >= 6 && e <= 11) || (e >= 13 && e <= 21)) {
    return new Date(Date.parse('2026-10-01T18:00:00Z') + e * 3 * DAY);
  }
  return new Date(Date.parse('2027-01-15T18:00:00Z') + e * DAY);
}

/** One PostgreSQL `events` row (only the fields Mongo copies). */
function event(e) {
  return {
    pgEventId: e,
    venue: VENUES[(e === 12 ? 3 : 1 + ((e - 1) % 12)) - 1],
    organizerId: e === 12 ? 2 : 2 + ((e - 1) % 15),
    title: e === 12 ? 'Qawwali Night' : `${TITLES[(e - 1) % 10]} #${e}`,
    category: e === 12 ? 'music' : CATEGORIES[(e - 1) % 6],
    startsAt: eventStartsAt(e),
    status: eventStatus(e),
    basePrice: e === 12 ? 2500 : 1500 + (e % 8) * 500,
  };
}

const EVENTS = Array.from({ length: EVENT_COUNT }, (_, i) => event(i + 1));

/** Seat at 0-based position `i` of a venue (seat ids are assigned in this order). */
function seat(venueId, i, basePrice) {
  const si = Math.floor(i / 200) + 1;
  const ri = Math.floor((i % 200) / 20) + 1;
  const sn = (i % 20) + 1;
  const tier = si === 1 && ri <= 4 ? 'vip' : si <= 2 ? 'premium' : 'standard';
  const factor = tier === 'vip' ? 2.5 : tier === 'premium' ? 1.6 : 1;
  return {
    seatId: (venueId - 1) * SEATS_PER_VENUE + i + 1,
    label: `${String.fromCharCode(64 + si)}-${String.fromCharCode(64 + ri)}-${sn}`,
    price: Math.round(basePrice * factor * 100) / 100,
  };
}

function activeSlotCount(e) {
  if (e <= 5) return 500;
  if (e === 12) return 294;
  if (e <= 16) return 301;
  if (e <= 21) return 300;
  if (e <= 65) return 309;
  return 308;
}

/**
 * Every PostgreSQL booking in booking_id order (50,000 rows), mirroring
 * tmp_plan in seed.sql. Pending bookings are timestamped relative to `now`.
 */
function bookings(now = new Date()) {
  const plan = [];
  for (let e = 1; e <= 140; e += 1) {
    for (let k = 1; k <= activeSlotCount(e); k += 1) {
      const pending = (e === 12 && k > 290) || (e >= 22 && k > 300);
      plan.push({ e, k, grp: 1, status: pending ? 'pending' : 'confirmed' });
    }
  }
  EVENTS.filter((ev) => ev.status === 'on_sale').forEach((ev, idx) => {
    for (let k = 1; k <= 50; k += 1) {
      plan.push({ e: ev.pgEventId, k, grp: 2, status: idx * 50 + k <= 3500 ? 'cancelled' : 'expired' });
    }
  });
  return plan.map(({ e, k, grp, status }, idx) => {
    const ev = EVENTS[e - 1];
    const userId = e === 12 && k === 1 && grp === 1 ? 101 : 27 + ((e * 31 + k * 17 + grp * 13) % 4974);
    const seats = [seat(ev.venue.pgVenueId, 2 * k - 2, ev.basePrice), seat(ev.venue.pgVenueId, 2 * k - 1, ev.basePrice)];
    const createdAt = status === 'pending'
      ? new Date(now.getTime() - 2 * 60000)
      : new Date(Date.parse('2026-10-01T08:00:00Z') + ((e * 11 + k) % 80) * DAY + (k % 12) * HOUR);
    return {
      pgBookingId: idx + 1,
      pgEventId: e,
      user: { pgUserId: userId, name: userName(userId) },
      event: { title: ev.title, startsAt: ev.startsAt },
      seats,
      total: seats[0].price + seats[1].price,
      status,
      createdAt,
    };
  });
}

module.exports = {
  VENUES, EVENTS, CITIES, CATEGORIES, USER_COUNT, EVENT_COUNT,
  userName, userCity, bookings,
};
