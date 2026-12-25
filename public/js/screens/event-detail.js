import { Link } from '/ui/components/index.mjs';
import { e, money, dateTime, figures, loadInto } from '../ui.js';
import { reviewSection } from './reviews.js';

export async function detail(ctx) {
  const { root, params: [eventId], api, setTitle } = ctx;
  setTitle('Event');
  await loadInto(root, () => api('GET', `/events/${eventId}`), (ev) => {
    setTitle(ev.title);
    const rating = ev.rating && ev.rating.count
      ? `${ev.rating.avg} out of 5 (${ev.rating.count} ${ev.rating.count === 1 ? 'review' : 'reviews'})`
      : 'Not rated yet';
    root.innerHTML = `
      <p>${e(dateTime(ev.startsAt))} · ${e([ev.venue.name, ev.venue.city].filter(Boolean).join(', '))}</p>
      <p>${e(ev.description)}</p>
      ${ev.lineup.length ? `<p>Lineup: ${ev.lineup.map((l) => e(l.name)).join(', ')}</p>` : ''}
      ${figures([
    ['Available seats', ev.availability.available], ['Held', ev.availability.held],
    ['Sold', ev.availability.sold], ['Price from', money(ev.priceFrom)],
  ])}
      <p>Rating: ${e(rating)}</p>
      ${ev.status === 'on_sale'
    ? `<p>${Link({ href: `#/events/${eventId}/book`, label: 'Book seats' })}</p>`
    : '<p><strong>Not on sale.</strong></p>'}
      <section class="reviews" aria-labelledby="reviews-heading"></section>`;
    reviewSection(ctx, root.querySelector('.reviews'), eventId);
  }, {
    message: 'Loading event…',
    describe: (err) => (err.code === 'NOT_FOUND' ? 'This event was not found.' : null),
  });
}
