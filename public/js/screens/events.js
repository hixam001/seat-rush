import { Field, Button, Link, EmptyState } from '/ui/components/index.mjs';
import { e, money, dateTime, loadInto, pager, checkForm } from '../ui.js';

const FILTERS = ['q', 'city', 'category', 'nearLat', 'nearLng', 'radiusKm'];

const hashFor = (filters, page) => {
  const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  if (page > 1) params.set('page', page);
  const text = params.toString();
  return `/events${text ? `?${text}` : ''}`;
};

export async function list({ root, query, api, setTitle, navigate }) {
  setTitle('Events');
  const filters = Object.fromEntries(FILTERS.map((k) => [k, query[k] || '']));
  const page = Number(query.page) > 0 ? Math.floor(Number(query.page)) : 1;
  const field = (id, label, extra = {}) => Field({ id, label, value: filters[id], ...extra });

  root.innerHTML = `<form class="search" novalidate aria-label="Search events">
    <div class="grid">
      ${field('q', 'Search', { type: 'search' })}
      ${field('city', 'City')}
      ${field('category', 'Category', { hint: 'For example music or sports.' })}
      ${field('nearLat', 'Latitude')}
      ${field('nearLng', 'Longitude')}
      ${field('radiusKm', 'Radius in km', { hint: 'Up to 500.' })}
    </div>
    <p class="location-note" role="status"></p>
    <div class="actions">
      ${Button({ label: 'Search', type: 'submit' })}
      ${Button({ label: 'Use my location', variant: 'secondary', id: 'locate' })}
      ${Link({ href: '#/events', label: 'Clear filters' })}
    </div>
  </form>
  <div class="results"></div>`;

  const form = root.querySelector('form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const next = Object.fromEntries(FILTERS.map((k) => [k, form.elements[k].value.trim()]));
    const near = [next.nearLat, next.nearLng, next.radiusKm];
    const some = near.some(Boolean);
    const inRange = (v, min, max) => v !== '' && Number(v) >= min && Number(v) <= max;
    if (!checkForm(form, {
      nearLat: !some || inRange(next.nearLat, -90, 90) ? '' : 'Enter a latitude from -90 to 90.',
      nearLng: !some || inRange(next.nearLng, -180, 180) ? '' : 'Enter a longitude from -180 to 180.',
      radiusKm: !some || (inRange(next.radiusKm, 0, 500) && Number(next.radiusKm) > 0) ? '' : 'Enter a radius from 1 to 500.',
    })) return;
    navigate(hashFor(next, 1));
  });

  const note = root.querySelector('.location-note');
  root.querySelector('#locate').addEventListener('click', () => {
    const fallback = () => { note.textContent = 'Your location is not available. Enter latitude and longitude yourself.'; };
    if (!navigator.geolocation) { fallback(); return; }
    note.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      form.elements.nearLat.value = coords.latitude.toFixed(4);
      form.elements.nearLng.value = coords.longitude.toFixed(4);
      form.elements.radiusKm.value ||= '25';
      note.textContent = 'Location filled in. Choose Search.';
    }, fallback, { timeout: 8000 });
  });

  const results = root.querySelector('.results');
  await loadInto(results, () => api('GET', '/events', { query: { ...filters, page } }), (data) => {
    if (data.items.length === 0) {
      results.innerHTML = EmptyState({
        title: 'No events found',
        message: 'Try other filters.',
        action: Link({ href: '#/events', label: 'Change filters' }),
      });
      return;
    }
    results.innerHTML = `<p role="status">${data.total} ${data.total === 1 ? 'event' : 'events'} found</p>
      <ul class="cards grid">${data.items.map((ev) => `<li class="card">
        <h2>${Link({ href: `#/events/${ev.eventId}`, label: ev.title })}</h2>
        <p>${e(dateTime(ev.startsAt))}</p>
        <p>${e([ev.venueName, ev.city].filter(Boolean).join(', '))}</p>
        <p class="muted">${e(ev.category)} · from ${e(money(ev.priceFrom))} · ${ev.ratingAvg ? `rated ${e(ev.ratingAvg)} out of 5` : 'not rated yet'}</p>
      </li>`).join('')}</ul>
      ${pager(data, (p) => `#${hashFor(filters, p)}`)}`;
  }, { message: 'Loading events…' });
}
