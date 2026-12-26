import { Link, Table, EmptyState, ErrorState, Field, Select, Button } from '/ui/components/index.mjs';
import { e, money, dateTime, figures, loadInto, checkForm, busy } from '../ui.js';

export async function events({ root, user, api, setTitle }) {
  setTitle('My events');
  const create = user.role === 'organizer' ? `<p>${Link({ href: '#/organizer/new', label: 'Create event' })}</p>` : '';
  await loadInto(root, () => api('GET', '/organizer/events'), (data) => {
    if (data.items.length === 0) {
      root.innerHTML = create + EmptyState({ title: 'You have no events yet', message: 'Events you organize appear here.' });
      return;
    }
    root.innerHTML = create + Table({
      id: 'organizer-events',
      caption: 'Your events',
      rowHeaderKey: 'title',
      columns: [
        { key: 'title', label: 'Event' }, { key: 'date', label: 'Date' }, { key: 'status', label: 'Status' },
        { key: 'sold', label: 'Sold', numeric: true }, { key: 'held', label: 'Held', numeric: true },
        { key: 'revenue', label: 'Revenue', numeric: true }, { key: 'link', label: 'Dashboard', html: true },
      ],
      rows: data.items.map((ev) => ({
        title: ev.title,
        date: dateTime(ev.startsAt),
        status: ev.status.replace('_', ' '),
        sold: ev.ticketsSold,
        held: ev.seatsHeld,
        revenue: money(ev.revenue),
        link: Link({ href: `#/organizer/${ev.eventId}`, label: `Dashboard for ${ev.title}` }),
      })),
    });
  }, { message: 'Loading your events…' });
}

export async function create({ root, api, setTitle, navigate }) {
  setTitle('Create event');
  await loadInto(root, () => api('GET', '/organizer/venues'), ({ items }) => {
    if (items.length === 0) {
      root.innerHTML = EmptyState({ title: 'No venues to choose from', message: 'A venue needs seats and a map location before it can hold an event.' });
      return;
    }
    const categories = ['music', 'comedy', 'theatre', 'sports', 'conference', 'festival'];
    root.innerHTML = `<form class="form" novalidate>
      <div class="form-alert"></div>
      ${Field({ id: 'title', label: 'Event name', required: true })}
      ${Select({ id: 'category', label: 'Category', options: categories.map((c) => ({ value: c, label: c })) })}
      ${Select({ id: 'venueId', label: 'Venue', options: items.map((v) => ({ value: v.venueId, label: `${v.name}, ${v.city} (${v.seats} seats)` })) })}
      ${Field({ id: 'startsAt', label: 'Date and time', type: 'datetime-local', required: true })}
      ${Field({ id: 'seats', label: 'Seats on sale', type: 'number', value: '10', required: true })}
      ${Field({ id: 'price', label: 'Price per seat (PKR)', type: 'number', value: '1500', required: true })}
      <div class="actions">${Button({ label: 'Create event', type: 'submit' })}${Link({ href: '#/organizer', label: 'Cancel' })}</div>
    </form>`;
    const form = root.querySelector('form');
    const alert = root.querySelector('.form-alert');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      alert.innerHTML = '';
      const value = (id) => form.querySelector(`#${id}`).value.trim();
      const startsAt = new Date(value('startsAt'));
      const seats = Number(value('seats'));
      const price = Number(value('price'));
      if (!checkForm(form, {
        title: value('title') ? '' : 'Enter a name.',
        startsAt: startsAt > new Date() ? '' : 'Choose a future date and time.',
        seats: Number.isInteger(seats) && seats >= 1 ? '' : 'Enter a whole number, 1 or more.',
        price: value('price') && price >= 0 ? '' : 'Enter a price, 0 or more.',
      })) return;
      await busy(form.querySelector('button'), async () => {
        try {
          const made = await api('POST', '/organizer/events', {
            body: {
              title: value('title'), category: value('category'), venueId: Number(value('venueId')),
              startsAt: startsAt.toISOString(), seats, price,
            },
          });
          navigate(`/events/${made.eventId}`, 'Event created.');
        } catch (err) {
          alert.innerHTML = ErrorState({ title: 'The event was not created', message: err.message });
        }
      });
    });
  });
}

export async function dashboard({ root, params: [eventId], api, setTitle }) {
  setTitle('Event dashboard');
  await loadInto(root, () => api('GET', `/organizer/events/${eventId}/dashboard`), (d) => {
    setTitle(d.title);
    const down = d.sources.mongo === 'unavailable';
    const rating = down || !d.ratings ? 'Unavailable' : d.ratings.count ? `${d.ratings.avg} from ${d.ratings.count}` : 'No reviews';
    root.innerHTML = `
      <p>${Link({ href: '#/organizer', label: 'Back to your events' })}</p>
      ${figures([['Revenue', money(d.revenue)], ['Seats sold', d.ticketsSold], ['Seats held', d.seatsHeld],
    ['Seats available', d.seatsAvailable], ['Average rating', rating]])}
      <section aria-labelledby="recent-heading"><h2 id="recent-heading">Recent reviews</h2>
      ${down
    ? ErrorState({ title: 'Ratings are unavailable right now', message: 'Reviews are temporarily unavailable. Sales figures are still correct.' })
    : d.recentReviews.length
      ? `<ul class="cards stack">${d.recentReviews.map((r) => `<li class="card"><h3>${e(r.title || 'Review')}</h3>
          <p class="muted">${e(r.rating)} out of 5 · ${e(r.userName)} · ${e(dateTime(r.createdAt))}</p><p>${e(r.body || '')}</p></li>`).join('')}</ul>`
      : EmptyState({ title: 'No reviews yet', message: 'Reviews from attendees appear here.' })}
      </section>
      <p class="muted">Sales: PostgreSQL ${e(d.sources.postgres)}. Reviews: MongoDB ${e(d.sources.mongo)}.</p>`;
  }, {
    message: 'Loading dashboard…',
    describe: (err) => (err.code === 'FORBIDDEN' ? 'You can only see dashboards for your own events.' : null),
  });
}
