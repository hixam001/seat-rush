'use strict';

/**
 * In-memory stand-in for the PostgreSQL booking functions. It mimics the
 * relevant semantics: a booking call takes row locks (serialised through a
 * mutex held until COMMIT/ROLLBACK), raises 'CODE: detail' errors like
 * db/postgres/functions.sql, and stages writes that only become visible on
 * COMMIT, so a ROLLBACK leaves no held seats or bookings behind. Every
 * committed booking status change appends an outbox row (like the trigger).
 */

function pgErr(code, message) {
  return Object.assign(new Error(message), { code });
}

function createFakeDb({ seats = 10, sold = [], eventStatus = 'on_sale', delayMs = 2, now = '2027-01-10T12:04:10Z' } = {}) {
  const state = {
    events: new Map([[12, eventStatus]]),
    seats: new Map(),
    bookings: new Map(),
    outbox: [],
    nextId: 70001,
    nextPaymentId: 88001,
    payments: [],
    now: new Date(now), // clock used by confirm_booking (holds expire at 12:10)
    sql: [],
    failNext: [], // queue of errors thrown by the next booking function call
    openTx: 0,
  };
  for (let i = 1; i <= seats; i += 1) {
    state.seats.set(5500 + i, {
      seat_id: 5500 + i, section: 'A', row_label: 'C', seat_number: i, tier: 'premium', price: '4000.00',
      status: sold.includes(5500 + i) ? 'sold' : 'available',
    });
  }
  let lock = Promise.resolve();
  const sleep = () => new Promise((r) => setTimeout(r, delayMs));

  function makeClient() {
    let staged = null; // { seats: Map, bookings: Map, outbox: [] }
    let unlock = null;
    const view = (k) => (staged && staged[k]) || state[k];

    async function acquire() {
      if (unlock) return;
      const prev = lock;
      let release;
      lock = new Promise((r) => { release = r; });
      await prev;
      unlock = release;
    }
    function end(commit) {
      if (staged && commit) {
        state.seats = staged.seats; state.bookings = staged.bookings; state.outbox.push(...staged.outbox);
        if (staged.payments) state.payments = staged.payments;
      }
      staged = null;
      state.openTx -= 1;
      if (unlock) { unlock(); unlock = null; }
    }
    function stage() {
      if (!staged) {
        staged = {
          seats: new Map([...state.seats].map(([k, v]) => [k, { ...v }])),
          bookings: new Map([...state.bookings].map(([k, v]) => [k, { ...v, items: [...v.items] }])),
          outbox: [],
        };
      }
    }
    function hold(userId, eventId, ids, hold) {
      stage();
      const id = state.nextId++;
      for (const s of ids) staged.seats.get(s).status = 'held';
      const total = ids.reduce((t, s) => t + Number(staged.seats.get(s).price), 0);
      const now = new Date('2027-01-10T12:00:00Z');
      staged.bookings.set(id, {
        booking_id: String(id), user_id: userId, event_id: eventId, status: 'pending', total_amount: total.toFixed(2),
        created_at: now, expires_at: new Date(now.getTime() + hold * 60000), confirmed_at: null, items: ids,
      });
      staged.outbox.push({ aggregate_id: id, event_type: 'booking.held' });
      return id;
    }
    function checkBookable(eventId) {
      const st = state.events.get(eventId);
      if (!st) throw pgErr('P0002', `NOT_FOUND: Event ${eventId}`);
      if (st !== 'on_sale') throw pgErr('P0001', `EVENT_NOT_ON_SALE: ${st}`);
    }

    return {
      async query(sql, p = []) {
        state.sql.push({ sql: sql.trim(), params: p });
        if (sql === 'BEGIN') { state.openTx += 1; return { rows: [] }; }
        if (sql === 'COMMIT') { end(true); return { rows: [] }; }
        if (sql === 'ROLLBACK') { end(false); return { rows: [] }; }
        if (/book_seats|book_best_available|cancel_booking|confirm_booking/.test(sql)) {
          await acquire();
          await sleep();
          if (state.failNext.length) throw state.failNext.shift();
        }
        if (sql.includes('book_seats')) {
          const [uid, eid, ids, holdMin] = p;
          checkBookable(eid);
          const seatsNow = view('seats');
          if (ids.some((s) => !seatsNow.has(s))) throw pgErr('22023', 'VALIDATION_ERROR: Unknown seat');
          if (ids.some((s) => seatsNow.get(s).status !== 'available')) throw pgErr('P0001', 'SEAT_UNAVAILABLE: Seat unavailable');
          return { rows: [{ booking_id: String(hold(uid, eid, ids, holdMin)) }] };
        }
        if (sql.includes('book_best_available')) {
          const [uid, eid, qty, holdMin] = p;
          checkBookable(eid);
          const free = [...view('seats').values()].filter((s) => s.status === 'available').slice(0, qty);
          if (free.length < qty) throw pgErr('P0001', 'SEAT_UNAVAILABLE: Insufficient seats');
          return { rows: [{ booking_id: String(hold(uid, eid, free.map((s) => s.seat_id), holdMin)) }] };
        }
        if (sql.includes('cancel_booking')) {
          const [bid, uid] = p;
          const b = view('bookings').get(bid);
          if (!b) throw pgErr('P0002', `NOT_FOUND: Booking ${bid}`);
          if (b.user_id !== uid) throw pgErr('42501', 'FORBIDDEN: Not owner');
          if (!['pending', 'confirmed'].includes(b.status)) throw pgErr('P0001', `INVALID_STATE: ${b.status}`);
          stage();
          const sb = staged.bookings.get(bid);
          for (const s of sb.items) staged.seats.get(s).status = 'available';
          sb.status = 'cancelled';
          staged.outbox.push({ aggregate_id: bid, event_type: 'booking.cancelled' });
          return { rows: [{ cancel_booking: bid }] };
        }
        if (sql.includes('confirm_booking')) {
          const [bid, uid, method] = p;
          if (!['card', 'wallet', 'cash'].includes(method)) throw pgErr('22023', 'VALIDATION_ERROR: Invalid method');
          const b = view('bookings').get(bid);
          if (!b) throw pgErr('P0002', `NOT_FOUND: Booking ${bid}`);
          if (b.user_id !== uid) throw pgErr('42501', 'FORBIDDEN: Not owner');
          if (b.status === 'expired' || (b.status === 'pending' && state.now > b.expires_at)) {
            throw pgErr('P0001', 'HOLD_EXPIRED: Hold expired');
          }
          if (b.status !== 'pending') throw pgErr('P0001', `INVALID_STATE: ${b.status}`);
          stage();
          const sb = staged.bookings.get(bid);
          for (const s of sb.items) staged.seats.get(s).status = 'sold';
          const pid = state.nextPaymentId++;
          staged.payments = [...(staged.payments || state.payments),
            { payment_id: pid, booking_id: bid, amount: sb.total_amount, method, status: 'succeeded' }];
          sb.status = 'confirmed';
          sb.confirmed_at = state.now;
          staged.outbox.push({ aggregate_id: bid, event_type: 'booking.confirmed' });
          return { rows: [{ payment_id: String(pid) }] };
        }
        if (sql.startsWith('\n  SELECT booking_id')) {
          const b = view('bookings').get(Number(p[0]));
          return { rows: b ? [b] : [] };
        }
        if (sql.includes('FROM payments')) {
          const list = (staged && staged.payments) || state.payments;
          const ps = list.filter((x) => x.booking_id === Number(p[0]));
          return { rows: ps.slice(-1).map((x) => ({ ...x, created_at: new Date(state.now) })) };
        }
        if (sql.includes('FROM booking_items')) {
          const b = view('bookings').get(Number(p[0]));
          return { rows: b.items.map((s) => view('seats').get(s)) };
        }
        if (sql.startsWith('SELECT status FROM events')) {
          const st = state.events.get(p[0]);
          return { rows: st ? [{ status: st }] : [] };
        }
        if (sql.includes('FROM event_seats')) {
          const [, section, status, limit] = p;
          const rows = [...state.seats.values()]
            .filter((s) => (section === null || s.section === section) && (status === 'all' || s.status === status));
          return { rows: rows.slice(0, limit) };
        }
        if (sql.includes('release_expired_holds')) return { rows: [{ n: 2 }] };
        throw new Error(`fake pg: unexpected SQL ${sql}`);
      },
      release() {},
    };
  }

  const pool = {
    async connect() { return makeClient(); },
    async query(sql, p) { return makeClient().query(sql, p); },
  };
  return { pool, state, pgErr };
}

module.exports = { createFakeDb, pgErr };
