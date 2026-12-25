import { Link, Table, EmptyState, ErrorState } from '/ui/components/index.mjs';
import { e, money, dateTime, figures, loadInto } from '../ui.js';

export async function events({ root, api, setTitle }) {
  setTitle('My events');
  await loadInto(root, () => api('GET', '/organizer/events'), (data) => {
    if (data.items.length === 0) {
      root.innerHTML = EmptyState({ title: 'You have no events yet', message: 'Events you organize appear here.' });
      return;
    }
    root.innerHTML = Table({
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
