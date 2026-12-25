import {
  Field, TextArea, Select, Button, Link, Dialog, createDialogController, EmptyState, ErrorState,
} from '/ui/components/index.mjs';
import { e, dateTime, loadInto, checkForm, busy } from '../ui.js';

const reviewError = (err) => (err.code === 'FORBIDDEN'
  ? 'You can review an event after you have a confirmed booking for it.'
  : err.message);

/** Review list and form, embedded in the event detail screen. */
export function reviewSection(ctx, container, eventId) {
  const { user, api, toast } = ctx;
  const isAdmin = user?.role === 'admin';
  let page = 1;

  container.innerHTML = `<h2 id="reviews-heading">Reviews</h2>
    <div class="review-list"></div>
    <h2>Write a review</h2>
    ${user ? `<form class="form" novalidate>
      <div class="form-alert"></div>
      ${Select({ id: 'rating', label: 'Rating', options: [{ value: '', label: 'Choose a rating' },
    ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} out of 5` }))] })}
      ${Field({ id: 'title', label: 'Title (optional)' })}
      ${TextArea({ id: 'body', label: 'Your review', required: true, maxLength: 5000 })}
      ${Button({ label: 'Post review', type: 'submit' })}
    </form>` : `<p>${Link({ href: `#/sign-in?next=/events/${eventId}`, label: 'Sign in to write a review' })}</p>`}
    ${isAdmin ? Dialog({ id: 'delete-review', title: 'Delete this review?', body: '<p>This cannot be undone.</p>', confirmLabel: 'Delete review', cancelLabel: 'Keep review', danger: true }) : ''}`;

  const listEl = container.querySelector('.review-list');
  let pending = null;
  const dialog = isAdmin ? createDialogController(container.querySelector('dialog'), {
    onClose: async (result) => {
      if (result !== 'confirm' || !pending) return;
      try {
        await api('DELETE', `/reviews/${pending}`);
        toast('Review deleted.');
        load();
      } catch (err) {
        toast(err.message);
      }
    },
  }) : null;

  function load() {
    return loadInto(listEl, () => api('GET', '/reviews', { query: { eventId, page, limit: 10 } }), (data) => {
      if (data.total === 0) {
        listEl.innerHTML = EmptyState({ title: 'No reviews yet', message: 'Reviews from attendees appear here.' });
        return;
      }
      const pages = Math.ceil(data.total / data.limit);
      listEl.innerHTML = `<ul class="cards stack">${data.items.map((r) => `<li class="card">
        <h3>${e(r.title || 'Review')}</h3>
        <p class="muted">${e(r.rating)} out of 5 · ${e(r.userName)} · ${e(dateTime(r.createdAt))}</p>
        <p>${e(r.body || '')}</p>
        ${isAdmin ? Button({ label: 'Delete review', variant: 'danger', value: r.reviewId, name: 'delete' }) : ''}
      </li>`).join('')}</ul>
      ${pages > 1 ? `<div class="actions">${Button({ label: 'Newer reviews', variant: 'secondary', id: 'newer', disabled: page <= 1 })}
        <span>Page ${page} of ${pages}</span>${Button({ label: 'Older reviews', variant: 'secondary', id: 'older', disabled: page >= pages })}</div>` : ''}`;
      listEl.querySelectorAll('button[name="delete"]').forEach((button) => button.addEventListener('click', () => {
        pending = button.value;
        dialog.open(button);
      }));
      listEl.querySelector('#newer')?.addEventListener('click', () => { page -= 1; load(); });
      listEl.querySelector('#older')?.addEventListener('click', () => { page += 1; load(); });
    }, { message: 'Loading reviews…' });
  }

  const form = container.querySelector('form');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const alert = form.querySelector('.form-alert');
    alert.innerHTML = '';
    const rating = Number(form.elements.rating.value);
    const title = form.elements.title.value.trim();
    const body = form.elements.body.value.trim();
    if (!checkForm(form, {
      rating: rating ? '' : 'Choose a rating.',
      title: title.length <= 150 ? '' : 'Use up to 150 characters.',
      body: body ? '' : 'Write your review.',
    })) return;
    await busy(form.querySelector('button'), async () => {
      try {
        await api('POST', `/events/${eventId}/reviews`, { body: { rating, body, ...(title ? { title } : {}) } });
        form.reset();
        toast('Review posted.');
        page = 1;
        await load();
      } catch (err) {
        alert.innerHTML = ErrorState({ title: 'Review not posted', message: reviewError(err) });
      }
    });
  });

  load();
}
