/** My bookings, and one booking with its hold countdown, pay and cancel. */
import {
  Field, Select, Button, Link, Table, Dialog, createDialogController, EmptyState, ErrorState,
} from '/ui/components/index.mjs';
import {
  e, money, dateTime, figures, loadInto, pager, busy, checkForm, statusBadge, STATUS_WORDS,
} from '../ui.js';

export async function list({ root, user, query, api, setTitle, navigate }) {
  setTitle('My bookings');
  const page = Number(query.page) > 0 ? Math.floor(Number(query.page)) : 1;
  const staff = user.role === 'box_office' || user.role === 'admin';
  root.innerHTML = `${staff ? `<form class="form" novalidate aria-label="Find a booking">
      ${Field({ id: 'bookingId', label: 'Booking number', hint: 'Look up any customer booking.' })}
      ${Button({ label: 'Find booking', type: 'submit', variant: 'secondary' })}
    </form>` : ''}<div class="results"></div>`;
  const form = root.querySelector('form');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const id = form.elements.bookingId.value.trim();
    if (checkForm(form, { bookingId: /^[1-9]\d*$/.test(id) ? '' : 'Enter the booking number.' })) navigate(`/bookings/${id}`);
  });

  const results = root.querySelector('.results');
  await loadInto(results, () => api('GET', '/bookings', { query: { page } }), (data) => {
    if (data.items.length === 0) {
      results.innerHTML = EmptyState({ title: 'You have no bookings yet', message: 'Seats you hold or buy appear here.', action: Link({ href: '#/events', label: 'Find events' }) });
      return;
    }
    results.innerHTML = `${Table({
      id: 'my-bookings',
      caption: 'Your bookings',
      rowHeaderKey: 'event',
      columns: [
        { key: 'event', label: 'Event' }, { key: 'status', label: 'Status', html: true },
        { key: 'seats', label: 'Seats', numeric: true }, { key: 'total', label: 'Total', numeric: true },
        { key: 'created', label: 'Booked on' }, { key: 'view', label: 'Details', html: true },
      ],
      rows: data.items.map((b) => ({
        event: b.eventTitle,
        status: statusBadge(b.status),
        seats: b.seatCount,
        total: money(b.totalAmount),
        created: dateTime(b.createdAt),
        view: Link({ href: `#/bookings/${b.bookingId}`, label: `View booking ${b.bookingId}` }),
      })),
    })}${pager(data, (p) => `#/bookings?page=${p}`)}`;
  }, { message: 'Loading bookings…' });
}

export async function detail(ctx) {
  const { root, params: [bookingId], api, setTitle, toast, onLeave } = ctx;
  setTitle(`Booking ${bookingId}`);
  let timer = null;
  onLeave(() => clearInterval(timer));

  await loadInto(root, async () => {
    const booking = await api('GET', `/bookings/${bookingId}`);
    const event = await api('GET', `/events/${booking.eventId}`).catch(() => null);
    // Only the owner may pay or cancel; staff looking up a booking read it.
    let owner = true;
    if (ctx.user.role === 'box_office' || ctx.user.role === 'admin') {
      const mine = await api('GET', '/bookings', { query: { limit: 100 } });
      owner = mine.items.some((b) => b.bookingId === booking.bookingId);
    }
    return { booking, event, owner };
  }, ({ booking, event, owner }) => {
    clearInterval(timer);
    const held = booking.status === 'pending';
    const active = held || booking.status === 'confirmed';
    root.innerHTML = `
      <p>${event ? Link({ href: `#/events/${booking.eventId}`, label: event.title }) : `Event ${e(booking.eventId)}`}</p>
      <p>Status: ${statusBadge(booking.status)}</p>
      ${held ? '<p class="countdown"></p>' : ''}
      <div class="form-alert"></div>
      ${figures([['Total', money(booking.totalAmount)], ['Seats', booking.seats.length],
    ['Payment', booking.payment ? `${booking.payment.status} (${booking.payment.method})` : 'Not paid'],
    ['Booked on', dateTime(booking.createdAt)]])}
      ${booking.seats.length ? Table({
    id: 'booking-seats',
    caption: 'Seats',
    rowHeaderKey: 'seat',
    columns: [{ key: 'seat', label: 'Seat' }, { key: 'section', label: 'Section' }, { key: 'price', label: 'Price', numeric: true }],
    rows: booking.seats.map((s) => ({ seat: `Row ${s.row}, seat ${s.number}`, section: s.section, price: money(s.price) })),
  }) : ''}
      ${held && owner ? `<form class="pay form" novalidate>
        ${Select({ id: 'method', label: 'Payment method', options: [{ value: 'card', label: 'Card' }, { value: 'wallet', label: 'Wallet' }, { value: 'cash', label: 'Cash' }] })}
        <p class="muted">Payment is simulated. No money moves.</p>
        ${Button({ label: 'Pay now', type: 'submit' })}
      </form>` : ''}
      <div class="actions">
        ${active && owner ? Button({ label: 'Cancel booking', variant: 'danger', id: 'cancel' }) : ''}
        ${Link({ href: '#/bookings', label: 'View your bookings' })}
      </div>
      ${Dialog({ id: 'cancel-dialog', title: 'Cancel this booking?', body: '<p>Your seats return to sale and a paid booking is refunded.</p>', confirmLabel: 'Yes, cancel it', cancelLabel: 'Keep booking', danger: true })}`;

    const alert = root.querySelector('.form-alert');
    const reload = () => detail(ctx);
    const fail = (title, err) => { alert.innerHTML = ErrorState({ title, message: err.message }); };

    const countdown = root.querySelector('.countdown');
    if (countdown) {
      const tick = () => {
        const left = Math.max(0, Math.ceil((new Date(booking.expiresAt) - Date.now()) / 1000));
        if (left > 0) {
          countdown.textContent = `Seats held for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
          return;
        }
        clearInterval(timer);
        countdown.textContent = 'Your hold expired.';
        const pay = root.querySelector('.pay button');
        if (pay) pay.disabled = true;
        alert.innerHTML = ErrorState({ title: 'Your hold expired', message: 'The seats are back on sale.', action: Link({ href: `#/events/${booking.eventId}/book`, label: 'Choose seats again' }) });
      };
      timer = setInterval(tick, 1000);
      tick();
    }

    root.querySelector('.pay')?.addEventListener('submit', async (event2) => {
      event2.preventDefault();
      const method = event2.target.elements.method.value;
      await busy(event2.target.querySelector('button'), async () => {
        try {
          await api('POST', `/bookings/${bookingId}/pay`, { body: { method } });
          toast('Payment received. Your booking is confirmed.');
          await reload();
        } catch (err) {
          fail('Payment not completed', err);
        }
      });
    });

    const cancel = root.querySelector('#cancel');
    const dialog = createDialogController(root.querySelector('#cancel-dialog'), {
      onClose: async (result) => {
        if (result !== 'confirm') return;
        try {
          await api('POST', `/bookings/${bookingId}/cancel`);
          toast(`Booking ${STATUS_WORDS.cancelled.toLowerCase()}. A paid booking is refunded.`);
          await reload();
        } catch (err) {
          fail('Booking not cancelled', err);
        }
      },
    });
    cancel?.addEventListener('click', () => dialog.open(cancel));
  }, {
    message: 'Loading booking…',
    describe: (err) => (err.code === 'NOT_FOUND' ? 'This booking was not found.' : null),
  });
}
