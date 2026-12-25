/** Choose seats: up to six by hand, or best available by quantity. */
import {
  Field, Select, ChoiceGroup, Button, Link, EmptyState, ErrorState,
} from '/ui/components/index.mjs';
import { money, loadInto, checkForm, busy } from '../ui.js';

const MAX_SEATS = 6;

export async function book(ctx) {
  const { root, params: [eventId], api, setTitle, navigate } = ctx;
  setTitle('Choose seats');
  await loadInto(root, () => Promise.all([
    api('GET', `/events/${eventId}`),
    api('GET', `/events/${eventId}/seats`, { query: { limit: 1000 } }),
  ]), ([event, map]) => {
    const back = Link({ href: `#/events/${eventId}`, label: 'Back to the event' });
    if (event.status !== 'on_sale') {
      root.innerHTML = EmptyState({ title: 'Not on sale', message: 'Seats cannot be booked for this event.', action: back });
      return;
    }
    let seats = map.seats;
    const chosen = new Map();
    const sections = () => [...new Set(seats.map((s) => s.section))].sort();

    root.innerHTML = `<p>${back}</p>
      <div class="form-alert"></div>
      <form class="best form" novalidate aria-labelledby="best-heading">
        <h2 id="best-heading">Best available</h2>
        ${Field({ id: 'quantity', label: 'Number of seats', type: 'number', value: '2', hint: `1 to ${MAX_SEATS}.` })}
        ${Button({ label: 'Hold best available', type: 'submit' })}
      </form>
      <section aria-labelledby="pick-heading"><h2 id="pick-heading">Pick your own seats</h2><div class="picker stack"></div></section>`;

    const alert = root.querySelector('.form-alert');
    const picker = root.querySelector('.picker');

    function drawPicker(section) {
      if (seats.length === 0) {
        picker.innerHTML = EmptyState({ title: 'No seats left', message: 'Every seat is held or sold.' });
        return;
      }
      const current = sections().includes(section) ? section : sections()[0];
      const inSection = seats.filter((s) => s.section === current);
      picker.innerHTML = `<div class="form">${Select({ id: 'section', label: 'Section', selected: current, options: sections().map((s) => ({ value: s, label: `Section ${s}` })) })}</div>
        <form class="pick" novalidate>
          ${ChoiceGroup({ id: 'seats', legend: `Available seats in section ${current}`, checked: [...chosen.keys()],
    options: inSection.map((s) => ({ value: s.seatId, label: `Row ${s.row}, seat ${s.number} · ${money(s.price)}` })) })}
          <p class="summary" role="status"></p>
          ${Button({ label: 'Hold selected seats', type: 'submit' })}
        </form>`;
      const group = picker.querySelector('fieldset');
      group.classList.add('seat-list');
      const summary = picker.querySelector('.summary');
      const summarise = (extra = '') => {
        const total = [...chosen.values()].reduce((sum, s) => sum + Number(s.price), 0);
        summary.textContent = `${extra}${chosen.size} of ${MAX_SEATS} seats chosen. Total ${money(total)}.`;
      };
      summarise();
      picker.querySelector('#section').addEventListener('change', (event) => {
        drawPicker(event.target.value);
        picker.querySelector('#section').focus();
      });
      group.addEventListener('change', (event) => {
        const box = event.target;
        const seat = inSection.find((s) => String(s.seatId) === box.value);
        if (!box.checked) chosen.delete(seat.seatId);
        else if (chosen.size >= MAX_SEATS) {
          box.checked = false;
          summarise(`You can choose up to ${MAX_SEATS} seats. `);
          return;
        } else chosen.set(seat.seatId, seat);
        summarise();
      });
      picker.querySelector('form').addEventListener('submit', (event) => {
        event.preventDefault();
        if (chosen.size === 0) {
          summarise('Choose at least one seat. ');
          group.querySelector('input').focus();
          return;
        }
        hold({ seatIds: [...chosen.keys()] }, event.target.querySelector('button'));
      });
    }

    async function hold(choice, button) {
      alert.innerHTML = '';
      await busy(button, async () => {
        try {
          const booking = await api('POST', '/bookings', { body: { eventId, ...choice } });
          navigate(`/bookings/${booking.bookingId}`, 'Seats held. Pay before the hold runs out.');
        } catch (err) {
          alert.innerHTML = ErrorState({ title: 'Seats not held', message: err.message });
          if (err.code !== 'SEAT_UNAVAILABLE') return;
          try {
            ({ seats } = await api('GET', `/events/${eventId}/seats`, { query: { limit: 1000 } }));
          } catch {
            return;
          }
          const still = new Set(seats.map((s) => s.seatId));
          [...chosen.keys()].filter((id) => !still.has(id)).forEach((id) => chosen.delete(id));
          drawPicker(picker.querySelector('#section')?.value);
        }
      });
    }

    const best = root.querySelector('.best');
    best.addEventListener('submit', (event) => {
      event.preventDefault();
      const quantity = Number(best.elements.quantity.value);
      if (!checkForm(best, {
        quantity: Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_SEATS ? '' : `Enter a number from 1 to ${MAX_SEATS}.`,
      })) return;
      hold({ quantity }, best.querySelector('button'));
    });
    drawPicker();
  }, { message: 'Loading seats…' });
}
