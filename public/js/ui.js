/** Small helpers shared by the screens. */
import {
  escapeHtml, Button, ErrorState, LoadingState, Link,
} from '/ui/components/index.mjs';

export const e = escapeHtml;

export const money = (n) => (n === null || n === undefined ? '—' : `PKR ${Number(n).toLocaleString('en-PK')}`);

export const dateTime = (iso) => (iso
  ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  : '—');

export const STATUS_WORDS = {
  pending: 'Held', confirmed: 'Confirmed', cancelled: 'Cancelled', expired: 'Expired',
};

export const statusBadge = (status) =>
  `<span class="status--${e(status)}">${e(STATUS_WORDS[status] || status)}</span>`;

export const figures = (pairs) =>
  `<dl class="figures">${pairs.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>`;

/**
 * Show a loading state in `el`, run `load`, then `render` its result. A failure
 * becomes an error state with "Try again".
 */
export async function loadInto(el, load, render, { message = 'Loading…', describe } = {}) {
  el.innerHTML = LoadingState({ message });
  let data;
  try {
    data = await load();
  } catch (err) {
    showError(el, err, { retry: () => loadInto(el, load, render, { message, describe }), describe });
    return;
  }
  render(data);
}

export function showError(el, err, { retry, describe } = {}) {
  if (!err.code) console.error(err); // eslint-disable-line no-console
  const text = (describe && describe(err)) || (err.code ? err.message : 'Something went wrong. Try again.');
  const canRetry = retry && !['FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED'].includes(err.code);
  el.innerHTML = ErrorState({
    message: text,
    action: canRetry ? Button({ label: 'Try again', variant: 'secondary' }) : '',
  });
  if (canRetry) el.querySelector('button').addEventListener('click', retry);
}

/** Tie an error message to a field (or clear it with an empty message). */
export function setFieldError(form, id, message) {
  const control = form.querySelector(`#${id}`);
  const errorId = `${id}-error`;
  form.querySelector(`#${errorId}`)?.remove();
  const described = (control.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== errorId);
  if (message) {
    const span = document.createElement('span');
    span.className = 'field__error';
    span.id = errorId;
    span.textContent = message;
    control.after(span);
    described.push(errorId);
    control.setAttribute('aria-invalid', 'true');
  } else {
    control.removeAttribute('aria-invalid');
  }
  if (described.length) control.setAttribute('aria-describedby', described.join(' '));
  else control.removeAttribute('aria-describedby');
}

/**
 * Apply `{ fieldId: message }` errors to a form and focus the first bad field.
 * Returns true when there are none.
 */
export function checkForm(form, errors) {
  let first = null;
  for (const [id, message] of Object.entries(errors)) {
    setFieldError(form, id, message);
    if (message && !first) first = form.querySelector(`#${id}`);
  }
  first?.focus();
  return !first;
}

/** Disable a button while `work` runs, so a double click cannot send twice. */
export async function busy(button, work) {
  button.disabled = true;
  try {
    return await work();
  } finally {
    button.disabled = false;
  }
}

/** "Previous / Next" links for a paged list; `href(page)` builds the target. */
export function pager({ page, limit, total }, href) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages === 1 && page === 1) return '';
  return `<nav class="actions" aria-label="Pages">${
    page > 1 ? Link({ href: href(page - 1), label: 'Previous page' }) : ''
  }<span>Page ${page} of ${pages}</span>${
    page < pages ? Link({ href: href(page + 1), label: 'Next page' }) : ''
  }</nav>`;
}
