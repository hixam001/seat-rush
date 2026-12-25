/** Fire many bookings for the same seats at once and show that none sells twice. */
import { Field, Button, Table, ErrorState, LoadingState } from '/ui/components/index.mjs';
import { e, checkForm, busy, figures, loadInto } from '../ui.js';
import { raceTimeline } from '../race-timeline.js';

/** Register and sign in throwaway customers so the requests come from many users. */
async function demoTokens(api, count) {
  const run = crypto.randomUUID().slice(0, 8);
  const tokens = [];
  for (let i = 0; i < count; i += 1) {
    const email = `demo.race.${run}.${i}@seatrush.example`;
    const password = crypto.randomUUID();
    await api('POST', '/auth/register', { body: { email, password, fullName: `Race buyer ${i + 1}` }, token: null });
    const login = await api('POST', '/auth/login', { body: { email, password }, token: null });
    tokens.push(login.token);
  }
  return tokens;
}

export async function demo(ctx) {
  const { root, api, setTitle } = ctx;
  setTitle('Concurrency demo');
  await loadInto(root, () => api('GET', '/events', { query: { limit: 100 } }), (data) => {
    const events = data.items;
    root.innerHTML = `
      <p>Send many bookings for the same seats at the same instant. Exactly one can win each seat.</p>
      <form class="form" novalidate>
        <div class="field"><label class="field__label" for="event">Event</label>
          <select class="field__control" id="event" name="event">${events.map((ev) => `<option value="${e(ev.eventId)}">${e(ev.title)}</option>`).join('')}</select></div>
        ${Field({ id: 'seats', label: 'Seats to fight over', type: 'number', value: '2', hint: 'The first 1 to 6 available seats.' })}
        ${Field({ id: 'requests', label: 'Simultaneous requests', type: 'number', value: '20', hint: '2 to 100.' })}
        ${Field({ id: 'buyers', label: 'Demo buyers', type: 'number', value: '1', hint: '1 uses your account. 2 to 10 creates throwaway accounts.' })}
        ${Button({ label: 'Start the rush', type: 'submit' })}
      </form>
      <div class="outcome"></div>`;

    const form = root.querySelector('form');
    const outcome = root.querySelector('.outcome');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const eventId = Number(form.elements.event.value);
      const count = (id) => Number(form.elements[id].value);
      const within = (id, min, max) => (Number.isInteger(count(id)) && count(id) >= min && count(id) <= max ? '' : `Enter a number from ${min} to ${max}.`);
      if (!checkForm(form, { seats: within('seats', 1, 6), requests: within('requests', 2, 100), buyers: within('buyers', 1, 10) })) return;

      await busy(form.querySelector('button'), async () => {
        outcome.innerHTML = LoadingState({ message: 'Running the rush…' });
        try {
          await run(eventId, count('seats'), count('requests'), count('buyers'));
        } catch (err) {
          outcome.innerHTML = ErrorState({ message: err.message || 'The demo could not run.' });
        }
      });
    });

    async function run(eventId, seatCount, requests, buyers) {
      const free = (await api('GET', `/events/${eventId}/seats`, { query: { limit: 1000 } })).seats;
      if (free.length < seatCount) {
        outcome.innerHTML = ErrorState({ message: 'This event does not have enough available seats. Choose another event.' });
        return;
      }
      const targets = free.slice(0, seatCount).map((s) => s.seatId);
      const tokens = buyers > 1 ? await demoTokens(api, buyers) : [undefined];

      const results = await Promise.all(Array.from({ length: requests }, (_, i) => {
        const token = tokens[i % tokens.length];
        let traceId;
        return api('POST', '/bookings', { body: { eventId, seatIds: targets }, token, onTrace: (id) => { traceId = id; } })
          .then((booking) => ({ booking, token, traceId }), (error) => ({ error, traceId }));
      }));

      const won = results.filter((r) => r.booking);
      const failed = results.filter((r) => r.error);
      const reasons = new Map();
      failed.forEach((r) => reasons.set(r.error.message, (reasons.get(r.error.message) || 0) + 1));

      // Two independent checks: the winners, and the seat map afterwards.
      const sold = won.flatMap((r) => r.booking.seats.map((s) => s.seatId));
      const map = (await api('GET', `/events/${eventId}/seats`, { query: { status: 'all', limit: 1000 } })).seats;
      const taken = map.filter((s) => targets.includes(s.seatId) && s.status !== 'available').length;
      const safe = new Set(sold).size === sold.length && taken === sold.length;

      // Demo mode only: without traces there is no timeline.
      const ids = results.map((r) => r.traceId).filter(Boolean);
      const traces = ids.length ? await api('GET', '/demo/traces', { query: { ids: ids.join(',') } }).catch(() => null) : null;
      const timeline = raceTimeline(results, traces?.items || []);

      outcome.innerHTML = `<section aria-labelledby="result-heading"><h2 id="result-heading">Result</h2>
        ${figures([['Requests', requests], ['Succeeded', won.length], ['Failed', failed.length], ['Seats fought over', targets.length]])}
        <p role="status"><strong class="${safe ? 'status--confirmed' : 'status--cancelled'}">${safe
    ? 'Check passed: no seat was sold twice.'
    : 'Check failed: the winners and the seat map do not agree.'}</strong></p>
        ${reasons.size ? Table({
    id: 'failures',
    caption: 'Why requests failed',
    rowHeaderKey: 'reason',
    columns: [{ key: 'reason', label: 'Reason' }, { key: 'count', label: 'Requests', numeric: true }],
    rows: [...reasons].map(([reason, n]) => ({ reason, count: n })),
  }) : ''}
        ${won.length ? `<div class="actions">${Button({ label: 'Release the held seats', variant: 'secondary', id: 'release' })}</div>` : ''}
      </section>${timeline.html}${ids.length ? `<p><a href="#/under-the-hood?event=${eventId}">See both databases for this event</a></p>` : ''}`;
      timeline.draw(outcome);

      outcome.querySelector('#release')?.addEventListener('click', (event) => busy(event.target, async () => {
        const freed = await Promise.allSettled(won.map((r) => api('POST', `/bookings/${r.booking.bookingId}/cancel`, { token: r.token })));
        const ok = freed.every((f) => f.status === 'fulfilled');
        ctx.toast(ok ? 'Seats released.' : 'Some seats could not be released. Their holds will expire.');
        if (ok) event.target.remove();
      }));
    }
  }, { message: 'Loading events…' });
}
