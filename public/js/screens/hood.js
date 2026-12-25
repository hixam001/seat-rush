/** Live view: what PostgreSQL and MongoDB hold for one event, refreshed every 1.5 seconds. */
import { Table, ErrorState } from '/ui/components/index.mjs';
import { e, money, figures, loadInto } from '../ui.js';

const POLL_MS = 1500;
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB') : '—');

function section(id, title, why, columns, rows) {
  return `<section><h2>${e(title)}</h2>
    <p class="muted">${e(why)}</p>
    ${rows.length ? Table({ id, caption: title, columns, rows, rowHeaderKey: columns[0].key }) : '<p>Nothing yet.</p>'}
  </section>`;
}

const cols = (...pairs) => pairs.map(([key, label]) => ({ key, label }));

function view({ postgres: pg, mongo }) {
  return [
    figures([['Available', pg.counts.available], ['Held', pg.counts.held], ['Sold', pg.counts.sold], ['Waiting to sync', pg.backlog]]),
    section('live-seats', 'Seats taken (PostgreSQL event_seats)', 'The truth about every seat. Held seats are freed if not paid in time.',
      cols(['seat', 'Seat'], ['status', 'Status'], ['until', 'Held until']),
      pg.seats.map((s) => ({ seat: s.seat, status: s.status, until: time(s.heldUntil) }))),
    section('live-bookings', 'Latest bookings (PostgreSQL bookings)', 'Changed only inside database transactions.',
      cols(['bookingId', 'Booking'], ['status', 'Status'], ['total', 'Total']),
      pg.bookings.map((b) => ({ ...b, total: money(b.total) }))),
    section('live-outbox', 'Messages for MongoDB (PostgreSQL outbox)', 'Written by a trigger with the booking. The worker stamps each one when MongoDB has it.',
      cols(['outboxId', 'Message'], ['eventType', 'Type'], ['bookingId', 'Booking'], ['processed', 'Delivered']),
      pg.outbox.map((o) => ({ ...o, processed: o.processedAt ? time(o.processedAt) : 'waiting' }))),
    mongo
      ? section('live-snapshots', 'Booking copies (MongoDB booking_snapshots)', 'Built from the outbox, so it can lag behind for a moment.',
        cols(['bookingId', 'Booking'], ['status', 'Status'], ['history', 'Timeline']),
        mongo.snapshots.map((s) => ({ bookingId: s.bookingId, status: s.status, history: s.timeline.join(' → ') })))
      : ErrorState({ message: 'MongoDB is unavailable. PostgreSQL keeps working and the outbox keeps the messages.' }),
    section('live-audit', 'History of those bookings (PostgreSQL audit_log)', 'Triggers record every change, whoever makes it.',
      cols(['auditId', 'Entry'], ['table', 'Table'], ['rowPk', 'Row'], ['change', 'Change'], ['at', 'At']),
      pg.audit.map((a) => ({ ...a, change: `${a.operation}: ${a.from || '—'} → ${a.to || '—'}`, at: time(a.changedAt) }))),
  ].join('');
}

export async function live(ctx) {
  const { root, api, setTitle, query, onLeave } = ctx;
  setTitle('Under the hood');
  await loadInto(root, async () => {
    const [config, events] = await Promise.all([api('GET', '/demo/config'), api('GET', '/events', { query: { limit: 100 } })]);
    return { enabled: config.enabled, events: events.items };
  }, ({ enabled, events }) => {
    if (!enabled) {
      root.innerHTML = ErrorState({ message: 'Under the hood mode is off. Start the app with DEMO_MODE=true.' });
      return;
    }
    const asked = Number(query.event);
    const selected = asked || (events.find((ev) => ev.eventId === 12) || events[0])?.eventId;
    const options = events.map((ev) => `<option value="${e(ev.eventId)}"${ev.eventId === selected ? ' selected' : ''}>${e(ev.title)}</option>`);
    if (asked && !events.some((ev) => ev.eventId === asked)) options.unshift(`<option value="${asked}" selected>Event ${asked}</option>`);
    root.innerHTML = `
      <p>Keep this open in a second window while you book and pay. It refreshes by itself.</p>
      <div class="field form"><label class="field__label" for="live-event">Event</label>
        <select class="field__control" id="live-event">${options.join('')}</select></div>
      <div class="live stack"></div>`;
    const select = root.querySelector('select');
    const box = root.querySelector('.live');

    let timer = null;
    let shown = '';
    let run = 0;
    let stopped = false;
    async function poll() {
      clearTimeout(timer);
      run += 1;
      const mine = run;
      let html;
      try {
        html = view(await api('GET', `/demo/events/${select.value}/state`));
      } catch (err) {
        html = ErrorState({ message: err.message || 'The live view could not load.' });
      }
      if (stopped || mine !== run) return;
      if (html !== shown) {
        box.innerHTML = html;
        shown = html;
      }
      timer = setTimeout(poll, POLL_MS);
    }
    onLeave(() => { stopped = true; clearTimeout(timer); });
    select.addEventListener('change', poll);
    poll();
  }, { message: 'Loading…' });
}
